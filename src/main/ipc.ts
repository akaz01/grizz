// 화면에서 오는 터미널 요청을 받아 PtyManager에 넘기고, 출력은 그 화면으로 돌려보낸다.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, ipcMain, shell } from 'electron'
import * as nodePty from 'node-pty'
import { GLOBAL_SHELL_ID, IPC, type PtyCreated, type Result, type ShellKind } from '../shared/ipc'
import { fromMainFrame, type IpcEvent } from './ipcGuards'
import { isExternalUrl, isPtyId, isTerminalSize, parseCreateRequest } from './ipcValidation'
import { cliProcesses, cliRunOf, consoleProcesses, trackTerminal } from './pty/consoleProcesses'
import { PtyManager } from './pty/ptyManager'
import { PtyOwnership } from './pty/ptyOwnership'
import { isDirectory, type ShellEnvironment } from './pty/shell'
import { CONTROL_ENV_MAILBOX, CONTROL_ENV_PIPE, CONTROL_ENV_TAB, CONTROL_ENV_TOKEN } from '../shared/control'
import type { TerminalTab, WorkspaceState } from '../shared/workspace'
import type { WorkerModel } from '../shared/workerModels'
import type { ControlGrant } from './control/controlTokens'
import type { ControlMailboxes } from './control/controlMailbox'
import type { ControlTokens } from './control/controlTokens'
import type { SettingsStore } from './settings/settingsStore'
import type { WorkspaceStore } from './workspace/workspaceStore'
import { resolveTabLaunch, type Launch } from './tabLaunch'
import type { CodexLaunch } from './orchestration/codexOrchestratorGuard'
import type { AgyRole } from './orchestration/agySettings'
import { AgentSessions, type AgentLaunch } from './chat/agentSessions'
import { agyRoleOf, autoAcceptOf, isClaudeOrchestrator, isClaudeWorker, isCodexOrchestrator } from './workspace/workspaceModel'
import type { HookRole } from './orchestration/orchestratorHook'
import type { AutoAcceptMode } from '../shared/autoAccept'
import type { TermExit, TermExitReason } from './orchestration/runModel'
import { IS_MAC, IS_ORCHESTRATOR_READY } from '../shared/platform'
import { SHELL_KINDS } from '../shared/settings'
import { t } from '../shared/i18n'
import { ORCHESTRATOR_NOT_READY } from './orchestration/notReady'

const notReady = (): Result<never> => ({ ok: false, error: t(ORCHESTRATOR_NOT_READY) })

const FAKE_AGENTS_FOR_TESTS =
  !app.isPackaged && process.env.MULTITERM_E2E === '1' && process.env.MULTITERM_E2E_FAKE_AGENTS === '1'

// 한 번에 붙여 넣을 수 있는 최대 글자 수 (실수로 거대한 내용을 보내는 것 방지)
const MAX_WRITE_CHARS = 1_000_000

/** 상시 PowerShell 창은 Windows의 보통 PowerShell처럼 C:\Windows\System32에서, 맥은 터미널 앱처럼 홈 폴더에서 시작한다. */
function globalShellDirectory(): string {
  if (IS_MAC) return homedir()
  return join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
}

export interface PtyIpc {
  manager: PtyManager
  /** 탭이 닫히거나 프로젝트가 지워졌을 때 그 탭의 셸을 끝낸다. */
  killTab(tabId: string): void
  /** 상시 PowerShell 탭의 셸이 돌고 있는지 */
  isGlobalShellRunning(): boolean
  /** 셸이 돌고 있는 프로젝트 탭 번호들 (mterm status용) */
  runningTabIds(): ReadonlySet<string>
  /** 지휘자의 글을 그 탭에 넣어도 되는지 (사용자가 직접 켠 AI가 아직 도는지) */
  checkHandover(tabId: string): Promise<Result<null>>
  /** 지휘자에게서 돌려받은 탭에 AI가 아직 도는지 한 번 본다. */
  recheckAgent(tabId: string): Promise<void>
  /** 탭에 줄 `mterm` 통로 정보 (지휘 채팅도 같은 방식으로 받는다) */
  controlLaunch(tabId: string, projectPath: string): { token: string | null; env?: Record<string, string>; prependPath?: string }
  revokeToken(token: string): void
  /** 탭의 셸을 끝내고 실제로 끝날 때까지 기다린다. */
  killTabAndWait(tabId: string): Promise<void>
}

/** 탭 안의 `mterm` 명령이 멀티텀에 접속할 통로 정보 */
export interface PtyControl {
  tokens: ControlTokens
  pipePath: string
  /** mterm.cmd·mterm이 있는 폴더 */
  binDir: string
  /** 통로가 막힌 곳(Codex 보안 상자)을 위한 프로젝트별 우편함 */
  mailboxes: ControlMailboxes
  /** 탭에 줄 토큰의 역할 (지휘·작업이 실제로 있는지 확인한 뒤 정한다) */
  grantFor(tab: TerminalTab): ControlGrant
}

export function registerPtyIpc(
  store: WorkspaceStore,
  settings: SettingsStore,
  shellEnv: ShellEnvironment,
  control: PtyControl | null,
  /**
   * 탭의 셸이 끝났을 때 (지휘: 일꾼·보조 터미널이 끝남). 까닭(reason)과 종료 코드(스스로 끝났을 때만).
   * 메인이 스스로 끈 셸(탭 닫기·지휘자의 term-close·term-restart)은 알리지 않는다.
   */
  onTabExit: (tabId: string, exit: TermExit) => void = () => {},
  /** 격리 일꾼의 별도 작업 폴더들이 모이는 곳 (탭의 시작 폴더는 이 안이어야 한다) */
  worktreesRoot: string | null = null,
  /** 탭의 셸을 켜기 직전 (같은 탭의 지휘 채팅을 끄고 끝날 때까지 기다린다: 같은 대화를 쓰는 Claude가 둘 돌지 않게) */
  beforeLaunch: (tabId: string) => Promise<void> | void = () => {},
  /** 셸을 만드는 사이에 같은 탭의 채팅이 켜졌는지 (그러면 방금 만든 셸을 끈다) */
  isTakenByChat: (tabId: string) => boolean = () => false,
  /** 보조 터미널 탭: 사용자가 확인한 명령·폴더·셸을 한 번만 꺼낸다. (없거나 오래됐으면 거절: 확인 없이 다시 실행하지 않는다) */
  takeHelperLaunch: (tabId: string) => Result<{ cwd: string; command: string; shell: ShellKind }> = () => ({
    ok: false,
    error: t('확인받은 명령이 없어요.')
  }),
  /**
   * Claude 지휘자·일꾼 탭을 띄우기 직전에 부른다: 셸 명령 확인 hook 설정 파일을 다시 쓰고 자체 확인한 결과.
   * (없거나 실패면 지휘자 탭은 띄우지 않고, 일꾼 탭은 hook 없이 띄운다)
   */
  prepareClaudeHook: (role: HookRole, mode: AutoAcceptMode) => Promise<Result<string>> = async () => ({ ok: false, error: t('명령 확인 설정이 없어요.') }),
  /** 일꾼 탭: 그 탭이 맡은 작업의 모델 배정 (지휘 담당이 확인한 것. 없으면 사용자 기본 모델) */
  workerModelOf: (tab: TerminalTab) => WorkerModel | null = () => null,
  /**
   * Codex 지휘자 탭을 띄우기 직전에 부른다: hook 실행 파일을 다시 쓰고 자체 확인·프로젝트 .codex 검사를 한 결과(hook 명령).
   * (없거나 실패면 Codex 지휘자 탭을 띄우지 않는다)
   */
  prepareCodexOrchestrator: (projectPath: string) => Promise<Result<CodexLaunch>> = async () => ({ ok: false, error: t('명령 확인 장치가 없어요.') }),
  /** 부른 뒤로 사용자가 그 탭의 채팅으로 돌아왔는지 알려 주는 함수를 준다 */
  watchChatReturn: (tabId: string) => () => boolean = () => () => false,
  /** 터미널에서 직접 켠 AI를 알아보거나 대화 번호가 바뀌었을 때 (화면에 알린다) */
  onTabsChanged: (state: WorkspaceState) => void = () => {},
  /** agy 지휘자·일꾼 탭을 띄우기 직전에 부른다: 그 폴더를 확인하고 역할의 권한 설정 파일을 다시 쓴 결과 (없거나 실패면 띄우지 않는다) */
  prepareAgy: (role: AgyRole, folder: string, mode: AutoAcceptMode) => Promise<Result<string>> = async () => ({ ok: false, error: t('명령 확인 설정이 없어요.') })
): PtyIpc {
  // 탭 하나에는 셸 하나만 돈다.
  const ptyOfTab = new Map<string, string>()
  const tabOfPty = new Map<string, string>()
  // 셸마다 준 mterm 통로 토큰 (셸이 끝나면 버린다)
  const tokenOfPty = new Map<string, string>()
  const agentSessions = new AgentSessions(store, {
    processes: {
      consolePids: async (tabId) => {
        const pid = manager.pidOf(ptyOfTab.get(tabId) ?? '')
        return pid === undefined ? null : consoleProcesses(pid)
      },
      cliPids: cliProcesses,
      cliRunOf
    },
    onChange: onTabsChanged
  })

  function forget(ptyId: string): void {
    const tabId = tabOfPty.get(ptyId)
    tabOfPty.delete(ptyId)
    if (tabId && ptyOfTab.get(tabId) === ptyId) ptyOfTab.delete(tabId)
    const token = tokenOfPty.get(ptyId)
    tokenOfPty.delete(ptyId)
    if (token) control?.tokens.revoke(token)
  }

  /** 프로젝트 탭의 셸에만 mterm 통로를 열어 준다. (PowerShell 탭은 프로젝트가 없어 주지 않는다) */
  function controlLaunch(
    tabId: string,
    projectPath: string
  ): { token: string | null; env?: Record<string, string>; prependPath?: string } {
    if (!control || tabId === GLOBAL_SHELL_ID) return { token: null }
    // 지휘자·일꾼 탭이면 그 역할의 명령까지, 보통 탭이면 읽기 전용 명령만 쓸 수 있다.
    const tab = store.get().tabs.find((candidate) => candidate.id === tabId)
    // 보조 터미널에는 통로·토큰·우편함을 아예 주지 않는다. (그 안에서 실행된 명령이 mterm을 쓰지 못하게)
    if (tab?.role === 'helper') return { token: null }
    // 사용자가 맡긴 탭은 보통 탭 토큰으로 준다. (맡긴 동안만 일꾼 역할로 다시 정해진다: ControlTokens.setResolver)
    const token = control.tokens.issue(tab && !tab.isAdopted ? control.grantFor(tab) : { tabId, role: 'tab' })
    return {
      token,
      env: {
        [CONTROL_ENV_PIPE]: control.pipePath,
        [CONTROL_ENV_TOKEN]: token,
        [CONTROL_ENV_TAB]: tabId,
        [CONTROL_ENV_MAILBOX]: control.mailboxes.watchProject(projectPath)
      },
      prependPath: control.binDir
    }
  }

  function killPty(ptyId: string): void {
    manager.kill(ptyId)
    ownership.release(ptyId)
    forget(ptyId)
  }

  /**
   * 화면 쪽 사정으로 셸을 끌 때(새로 고침·화면이 꺼짐·화면이 직접 끔): 보조 터미널·일꾼이면 지휘 담당에 "끝남"을 알린다.
   * (그 셸의 끝남 알림은 기록을 지운 뒤에 오므로 따로 알려야 지휘자가 기다리지 않는다)
   */
  function stopFromScreen(ptyId: string, stop: (id: string) => void): void {
    const tabId = tabOfPty.get(ptyId)
    stop(ptyId)
    if (tabId) reportGone(tabId, 'screen-closed')
  }

  /** 탭의 셸을 끝내고 실제로 끝날 때까지 기다린다. (같은 대화의 Claude를 채팅으로 이어서 켜기 전) */
  async function killTabAndWait(tabId: string): Promise<void> {
    const ptyId = ptyOfTab.get(tabId)
    if (!ptyId) return
    ownership.release(ptyId)
    forget(ptyId)
    await manager.killAndWait(ptyId)
  }

  const manager: PtyManager = new PtyManager({
    // 시험용(개발 중에만): MULTITERM_CONPTY_DLL=1 이면 node-pty에 들어 있는 최신 ConPTY를 쓴다.
    spawn: (file, args, options) =>
      nodePty.spawn(file, args, {
        ...options,
        useConptyDll: !app.isPackaged && process.env.MULTITERM_CONPTY_DLL === '1'
      }),
    shellEnv,
    isDirectory,
    ...(IS_MAC ? { trackTerminal } : {}),
    onData: (id, data) => sendTo(id, IPC.ptyData, { id, data }),
    onExit: (id, exitCode) => {
      sendTo(id, IPC.ptyExit, { id, exitCode })
      ownership.release(id)
      const tabId = tabOfPty.get(id)
      forget(id)
      if (!tabId) return
      onTabExit(tabId, { exitCode, reason: 'exited' })
      agentSessions.shellExited(tabId)
    }
  })
  const ownership = new PtyOwnership((id) =>
    stopFromScreen(id, (ptyId) => {
      manager.kill(ptyId)
      forget(ptyId)
    })
  )

  function sendTo(id: string, channel: string, payload: unknown): void {
    const target = ownership.owner(id)
    if (target && !target.isDestroyed()) target.send(channel, payload)
  }

  /** 요청한 화면이 그 셸의 주인인지 확인한다. */
  const ownedBy = (event: IpcEvent, id: unknown): id is string =>
    fromMainFrame(event) && isPtyId(id) && ownership.owner(id) === event.sender

  /** 탭이면 저장된 프로젝트 폴더·명령으로, 상시 창이면 System32의 PowerShell(맥은 홈 폴더의 zsh)로 띄운다. */
  function resolveLaunch(
    tabId: string,
    settingsFile: Result<string> | null,
    codexOrchestrator: Result<CodexLaunch> | null = null,
    agent: AgentLaunch = {}
  ): Result<Launch> {
    if (tabId === GLOBAL_SHELL_ID) {
      return { ok: true, data: { cwd: globalShellDirectory(), command: undefined, shell: SHELL_KINDS[0], stayOpen: true } }
    }
    // 설정의 기본 터미널 위에서 실행한다. (AI 탭도 이 셸 안에서 실행됨. 보조 터미널은 확인할 때 정한 셸)
    return resolveTabLaunch({
      state: store.get(),
      tabId,
      shell: settings.get().defaultShell,
      worktreesRoot,
      fakeAgents: FAKE_AGENTS_FOR_TESTS,
      isOrchestratorReady: IS_ORCHESTRATOR_READY,
      settingsFile,
      codexOrchestrator,
      takeHelperLaunch,
      workerModelOf,
      ...agent
    })
  }

  /** Claude 지휘자·일꾼의 hook 설정, agy 지휘자·일꾼의 권한 설정을 띄우기 직전에 다시 쓴다. (다른 탭은 null) */
  async function settingsFileFor(tabId: string): Promise<Result<string> | null> {
    const tab = store.get().tabs.find((candidate) => candidate.id === tabId)
    const mode = autoAcceptOf(store.get(), tabId)
    if (tab && !IS_ORCHESTRATOR_READY && (isClaudeOrchestrator(tab) || isClaudeWorker(tab))) return notReady()
    if (tab && isClaudeOrchestrator(tab)) return prepareClaudeHook('orchestrator', mode)
    if (tab && isClaudeWorker(tab)) return prepareClaudeHook('worker', 'ask')
    const agyRole = tab ? agyRoleOf(tab) : null
    if (agyRole && !IS_ORCHESTRATOR_READY) return notReady()
    const folder = tab?.workdir ?? store.get().projects.find(({ id }) => id === tab?.projectId)?.path
    return agyRole && folder ? prepareAgy(agyRole, folder, mode) : null
  }

  /** Codex 지휘자 탭이면 띄우기 직전에 hook을 준비하고 확인한다. (다른 탭은 null) */
  async function codexGuardFor(tabId: string): Promise<Result<CodexLaunch> | null> {
    const state = store.get()
    const tab = state.tabs.find((candidate) => candidate.id === tabId)
    const project = tab && state.projects.find((candidate) => candidate.id === tab.projectId)
    if (!tab || !project || !isCodexOrchestrator(tab)) return null
    return IS_ORCHESTRATOR_READY ? prepareCodexOrchestrator(project.path) : notReady()
  }

  /**
   * 보조 터미널·일꾼 탭의 셸이 스스로 끝난 것이 아니라 띄우지 못했거나 화면 때문에 꺼졌다고 지휘 담당에 알린다.
   * (알리지 않으면 작업판에 계속 "일하는 중"으로 남아 지휘자가 끝없이 기다린다)
   */
  function reportGone(tabId: string, reason: TermExitReason, error?: string): void {
    const role = store.get().tabs.find((tab) => tab.id === tabId)?.role
    if (role === 'helper') onTabExit(tabId, { exitCode: null, reason })
    if (role === 'worker') onTabExit(tabId, { exitCode: null, reason, ...(error ? { error } : {}) })
  }

  ipcMain.handle(IPC.ptyCreate, async (event, input: unknown): Promise<Result<PtyCreated>> => {
    if (!fromMainFrame(event)) return { ok: false, error: t('허용되지 않은 요청이에요.') }
    const parsed = parseCreateRequest(input)
    if (!parsed.ok) return parsed
    const { tabId, cols, rows } = parsed.data
    // 화면 번호는 기다리기 전에 읽는다. (기다리는 사이에 화면이 새로 고쳐지면 아래에서 셸을 끈다)
    // (Claude 지휘자 탭은 띄우기 전에 hook 자체 확인을 기다릴 수 있다)
    const generation = ownership.generationOf(event.sender)
    const isBackInChat = watchChatReturn(tabId)
    // 보조 터미널을 다시 켜려다 거절되면(앞의 셸은 이미 꺼졌다) 기록도 "끝남"으로 바꾼다.
    const launch = resolveLaunch(tabId, await settingsFileFor(tabId), await codexGuardFor(tabId), await agentSessions.launchFor(tabId))
    if (!launch.ok) {
      reportGone(tabId, 'restart-refused', launch.error)
      return launch
    }
    // 준비하는 사이에 채팅으로 돌아갔으면 셸을 만들지 않는다. (여기서 멈추지 않으면 아래에서 보고 있는 채팅을 끈다)
    if (isBackInChat()) return { ok: false, error: t('채팅으로 돌아가서 터미널을 켜지 않았어요.') }
    if (tabId !== GLOBAL_SHELL_ID) await beforeLaunch(tabId)

    // 같은 탭에 이미 셸이 있으면(다시 시작) 먼저 끝낸다.
    const previous = ptyOfTab.get(tabId)
    if (previous) killPty(previous)

    const { token, ...controlEnv } = controlLaunch(tabId, launch.data.cwd)
    const env = launch.data.env || controlEnv.env ? { ...launch.data.env, ...controlEnv.env } : undefined
    const result = await manager.create({ ...launch.data, ...controlEnv, env, cols, rows })
    if (!result.ok) {
      if (token) control?.tokens.revoke(token)
      reportGone(tabId, 'not-started', result.error)
      return result
    }

    // 만드는 사이에 화면이 새로 고침·닫혔거나 탭이 닫혔으면 바로 끝낸다.
    const tabGone = tabId !== GLOBAL_SHELL_ID && !store.get().tabs.some((tab) => tab.id === tabId)
    // 만드는 사이에 사용자가 채팅으로 돌아갔으면 이 셸은 끈다. (같은 대화의 Claude가 둘 돌지 않게)
    const isTaken = tabId !== GLOBAL_SHELL_ID && (isTakenByChat(tabId) || isBackInChat())
    if (event.sender.isDestroyed() || ownership.generationOf(event.sender) !== generation || tabGone || isTaken) {
      manager.kill(result.data.id)
      if (token) control?.tokens.revoke(token)
      reportGone(tabId, 'screen-closed')
      return { ok: false, error: t('화면이 바뀌어서 터미널을 닫았어요.') }
    }
    // 같은 탭에 만들기 요청이 겹쳐 그사이 다른 셸이 생겼으면, 그 셸을 끝내고 새 셸로 바꾼다. (탭당 셸 하나)
    const raced = ptyOfTab.get(tabId)
    if (raced) killPty(raced)
    ownership.track(event.sender, result.data.id)
    ptyOfTab.set(tabId, result.data.id)
    tabOfPty.set(result.data.id, tabId)
    if (token) tokenOfPty.set(result.data.id, token)
    return result
  })

  ipcMain.on(IPC.ptyWrite, (event, id: unknown, data: unknown) => {
    if (!ownedBy(event, id)) return
    if (typeof data !== 'string' || data.length > MAX_WRITE_CHARS) return
    const tabId = tabOfPty.get(id)
    if (tabId) agentSessions.onInput(tabId, data)
    manager.write(id, data)
  })

  ipcMain.on(IPC.ptyResize, (event, id: unknown, cols: unknown, rows: unknown) => {
    if (!ownedBy(event, id) || !isTerminalSize(cols, rows)) return
    manager.resize(id, cols as number, rows as number)
  })

  ipcMain.on(IPC.ptyKill, (event, id: unknown) => {
    if (ownedBy(event, id)) stopFromScreen(id, killPty)
  })

  ipcMain.on(IPC.ptyAck, (event, id: unknown, chars: unknown) => {
    if (!ownedBy(event, id) || typeof chars !== 'number' || !Number.isFinite(chars) || chars < 0) return
    manager.ack(id, chars)
  })

  ipcMain.on(IPC.openExternal, (event, url: unknown) => {
    if (!fromMainFrame(event) || !isExternalUrl(url)) return
    void shell.openExternal(url)
  })

  return {
    manager,
    killTab: (tabId) => {
      const ptyId = ptyOfTab.get(tabId)
      if (ptyId) killPty(ptyId)
    },
    isGlobalShellRunning: () => ptyOfTab.has(GLOBAL_SHELL_ID),
    runningTabIds: () => new Set([...ptyOfTab.keys()].filter((id) => id !== GLOBAL_SHELL_ID)),
    checkHandover: (tabId) => agentSessions.checkHandover(tabId),
    recheckAgent: (tabId) => agentSessions.recheck(tabId),
    controlLaunch,
    revokeToken: (token) => control?.tokens.revoke(token),
    killTabAndWait
  }
}
