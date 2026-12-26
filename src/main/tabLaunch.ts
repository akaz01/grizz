// 탭의 셸을 어떤 폴더·명령·셸로 띄울지 정한다. (Electron 없이 시험할 수 있게 ipc.ts에서 떼어 냄)
// 화면이 보낸 경로·명령은 믿지 않고, 저장된 탭 정보와 메인이 가진 승인본만 쓴다.
import type { Result, ShellKind } from '../shared/ipc'
import type { TerminalTab, WorkspaceState } from '../shared/workspace'
import type { WorkerModel } from '../shared/workerModels'
import type { ClaudeSession } from './chat/claudeFiles'
import { agyRoleOf, findTabLaunch, isClaudeOrchestrator, isCodexOrchestrator, isPlainAgent } from './workspace/workspaceModel'
import { codexTabEnv, type CodexLaunch } from './orchestration/codexOrchestratorGuard'
import { t, type TextKey } from '../shared/i18n'
import { hostPath } from './hostPath'
import { ORCHESTRATOR_NOT_READY } from './orchestration/notReady'

export interface Launch {
  cwd: string
  command: string | undefined
  shell: ShellKind
  /** false면 명령(AI)이 끝날 때 셸도 끝난다. (일꾼·보조 터미널 탭) */
  stayOpen: boolean
  /** 셸에 더 넘길 환경 변수 (Codex 지휘자: hook이 믿을 프로젝트 폴더, cmd 현재 폴더 검색 끄기 등) */
  env?: Record<string, string>
}

export interface TabLaunchInput {
  state: WorkspaceState
  tabId: string
  /** 설정의 기본 터미널 */
  shell: ShellKind
  /** 격리 일꾼의 별도 작업 폴더들이 모이는 곳 (탭의 시작 폴더는 이 안이어야 한다) */
  worktreesRoot: string | null
  /** false면 지휘자·일꾼을 아예 띄우지 않는다 (명령 확인 장치가 아직 없는 맥) */
  isOrchestratorReady?: boolean
  /** 자동 테스트에서만: 지휘자·일꾼 탭을 실제 AI 대신 빈 셸로 띄운다 */
  fakeAgents: boolean
  /**
   * `--settings`로 줄 파일 (띄우기 직전에 앱이 다시 쓴 것): Claude 지휘자의 hook 설정, agy 지휘자·일꾼의 권한 설정.
   * 실패(쉬운 말 오류)거나 null이면: 명령 확인 없이 그 탭을 띄우지 않는다.
   */
  settingsFile: Result<string> | null
  /**
   * Codex 지휘자 탭의 hook 명령과 프로젝트 실제 경로 (띄우기 직전에 앱이 실행 파일을 다시 쓰고 .codex 검사·자체 확인을 한 것).
   * 실패(쉬운 말 오류)거나 없으면: 셸 명령을 막는 hook 없이 Codex 지휘자를 띄우지 않는다.
   */
  codexOrchestrator?: Result<CodexLaunch> | null
  /** 보조 터미널 탭: 사용자가 확인한 명령·폴더·셸을 한 번만 꺼낸다 */
  takeHelperLaunch(tabId: string): Result<{ cwd: string; command: string; shell: ShellKind }>
  /** 일꾼 탭: 그 탭이 맡은 작업의 모델 배정 (지휘 담당이 확인한 것. 없으면 사용자 기본 모델) */
  workerModelOf?(tab: TerminalTab): WorkerModel | null
  /** 보통 Claude 탭: 이어 갈(또는 새로 시작할) 대화. 없으면 번호 없이 새 대화로 띄운다 */
  claudeSession?: ClaudeSession | null
  /** 보통 Codex 탭: 이어 갈 대화의 번호. 없으면 새 대화로 띄운다 */
  codexSessionId?: string | null
  /** 보통 agy 탭: 이어 갈 대화의 번호. 없으면 새 대화로 띄운다 */
  agySessionId?: string | null
}

const NO_CODEX_HOOK: TextKey = 'Codex Orchestrator의 명령 확인 장치를 준비하지 못해 띄우지 않았어요. 설정에서 지휘하는 AI를 Claude로 바꿔 주세요.'
const NO_HOOK_SETTINGS: TextKey = 'Orchestrator의 명령 확인 설정을 준비하지 못해 터미널로 띄우지 않았어요. 채팅으로 보기에서 Orchestrator를 써 주세요.'
const NO_AGY_SETTINGS: TextKey = 'Gemini(agy)의 명령 확인 설정을 준비하지 못해 띄우지 않았어요. 앱을 다시 켜 주세요.'
/** Windows가 명령을 지금 폴더에서 먼저 찾지 않게 한다: 프로젝트에 든 가짜 mterm이 묻지 않고 실행되지 않게 */
const AGY_ENV: Readonly<Record<string, string>> = { NoDefaultCurrentDirectoryInExePath: '1' }

function isInsideFolder(root: string | null, path: string): boolean {
  if (!root) return false
  const relative = hostPath.relative(root, path)
  return relative !== '' && relative.split(/[\\/]/)[0] !== '..' && !hostPath.isAbsolute(relative)
}

export function resolveTabLaunch(input: TabLaunchInput): Result<Launch> {
  const { state, tabId, shell } = input
  const settings = input.settingsFile
  const tab = state.tabs.find((candidate) => candidate.id === tabId)
  const workerModel = tab?.role === 'worker' && !tab.isAdopted ? (input.workerModelOf?.(tab) ?? null) : null
  const codex = input.codexOrchestrator
  const found = findTabLaunch(state, tabId, shell, settings?.ok ? settings.data : undefined, workerModel, codex?.ok ? codex.data.hookCommand : undefined)
  if (!found.ok) return found
  // 보조 터미널은 확인받은 명령을 확인받은 폴더·셸에서 한 번만 실행하고, 명령이 끝나면 셸도 끝난다.
  // (저장된 탭 정보의 폴더·명령은 쓰지 않는다. 자동 테스트에서도 진짜 명령을 돌린다)
  if (tab?.role === 'helper') {
    const approved = input.takeHelperLaunch(tabId)
    if (!approved.ok) return approved
    return { ok: true, data: { cwd: approved.data.cwd, command: approved.data.command, shell: approved.data.shell, stayOpen: false } }
  }
  // 사용자가 맡긴 탭은 다시 켜도 보통 탭처럼 띄운다. (일꾼 첫 지시·자동 종료 없이)
  const role = tab?.isAdopted ? undefined : tab?.role
  // 시작 폴더(격리 일꾼)는 앱이 만든 별도 작업 폴더 안이어야 한다. (저장 파일을 고쳐 엉뚱한 곳에서 띄우지 못하게)
  if (tab?.workdir && !isInsideFolder(input.worktreesRoot, tab.workdir)) {
    return { ok: false, error: t('이 일꾼 탭의 작업 폴더가 올바르지 않아요. 탭을 닫아 주세요.') }
  }
  // 자동 테스트에서만: 지휘자·일꾼 탭을 실제 AI 대신 빈 셸로 띄운다. (구독 사용량을 쓰지 않게)
  if (input.fakeAgents && role) return { ok: true, data: { ...found.data, command: undefined, shell, stayOpen: true } }
  if (role && input.isOrchestratorReady === false) return { ok: false, error: t(ORCHESTRATOR_NOT_READY) }
  // Claude 지휘자의 셸 명령은 늘 사용자가 확인한다: hook 설정이 없거나 이 컴퓨터에서 제대로 돌지 않으면 띄우지 않는다.
  if (tab && isClaudeOrchestrator(tab) && !settings?.ok) {
    return { ok: false, error: settings?.ok === false ? settings.error : t(NO_HOOK_SETTINGS) }
  }
  // agy 지휘자·일꾼도 권한 설정 파일이 없으면 띄우지 않는다. (사용자의 느슨한 설정으로 돌 수 있다)
  const agyRole = tab ? agyRoleOf(tab) : null
  if (agyRole) {
    if (!settings?.ok) return { ok: false, error: settings?.ok === false ? settings.error : t(NO_AGY_SETTINGS) }
    return { ok: true, data: { ...found.data, shell, stayOpen: agyRole === 'orchestrator', env: { ...AGY_ENV } } }
  }
  // Codex 지휘자도 셸 명령을 막는 hook이 준비되지 않았으면(.codex 설정이 있는 프로젝트 포함) 띄우지 않는다.
  if (tab && isCodexOrchestrator(tab)) {
    if (!codex?.ok) return { ok: false, error: codex?.ok === false ? codex.error : t(NO_CODEX_HOOK) }
    return { ok: true, data: { ...found.data, shell, stayOpen: true, env: codexTabEnv(codex.data.root) } }
  }
  if (tab && isPlainAgent(tab, 'claude') && input.claudeSession) {
    const { id, isTalked } = input.claudeSession
    const command = `${found.data.command} ${isTalked ? '--resume' : '--session-id'} ${id}`
    return { ok: true, data: { ...found.data, command, shell, stayOpen: true } }
  }
  if (tab && isPlainAgent(tab, 'codex') && input.codexSessionId) {
    return { ok: true, data: { ...found.data, command: `${found.data.command} resume ${input.codexSessionId}`, shell, stayOpen: true } }
  }
  if (tab && isPlainAgent(tab, 'agy') && input.agySessionId) {
    return { ok: true, data: { ...found.data, command: `${found.data.command} --conversation ${input.agySessionId}`, shell, stayOpen: true } }
  }
  // 일꾼 탭은 AI가 끝나면 셸도 끝나게 해서, 지휘자가 "일꾼이 끝났다"는 것을 알 수 있게 한다.
  return { ok: true, data: { ...found.data, shell, stayOpen: role !== 'worker' } }
}
