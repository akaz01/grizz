// 지휘 탭마다 Claude 채팅을 하나씩 켜고, 오간 사건을 기억해 화면에 보낸다.
import { spawn as spawnProcess, execFile } from 'node:child_process'
import type { ChatDecision, ChatEvent, ChatEventMessage, ChatHistory, ChatModel, ChatResult } from '../../shared/chat'
import type { Result } from '../../shared/ipc'
import type { Project, TerminalTab, WorkspaceState } from '../../shared/workspace'
import { autoAcceptOf, setChatSession } from '../workspace/workspaceModel'
import { claudeChatArgs, isAutoAllowedShellCall, ORCHESTRATOR_SESSION_MODES } from './chatProtocol'
import { ClaudeChat, looksLikeMissingSession, type AcceptVerdict, type ChatChild, type ToolCall } from './claudeChat'
import { acceptsTool, shellCommandOf } from '../orchestration/acceptRules'
import { placesAfter } from '../orchestration/insideCommand'
import type { Places } from '../orchestration/projectPlace'
import { grepShowsSecrets, showsSecrets } from '../orchestration/secretView'
import type { ScriptGuard } from '../orchestration/scriptGuard'
import type { WakeResult } from '../orchestration/orchestratorWaker'
import { t } from '../../shared/i18n'

/** 기억해 두는 사건 수 (화면을 다시 열 때 보여 줄 만큼) */
const MAX_LOG_EVENTS = 1500
/** 한 번에 보낼 수 있는 글 길이 */
export const MAX_CHAT_TEXT = 100_000

/** Claude를 실행할 파일 (시험에서는 가짜 Claude) */
export interface ClaudeLaunch {
  file: string
  prefixArgs: string[]
  env?: Record<string, string>
}

/** 탭의 `mterm` 통로 정보 (터미널 탭과 같은 방식) */
export interface ChatControlLaunch {
  token: string | null
  env?: Record<string, string>
  prependPath?: string
}

export interface ChatHubDeps {
  store: {
    get(): WorkspaceState
    update(change: (state: WorkspaceState) => Result<WorkspaceState>): Result<WorkspaceState>
  }
  findClaude(): ClaudeLaunch | null
  controlFor(tab: TerminalTab, cwd: string): ChatControlLaunch
  revokeToken(token: string): void
  buildEnv(extra: Record<string, string> | undefined, prependPath?: string): Record<string, string>
  /** Claude 기본 지시에 덧붙일 지휘자 사용법 */
  systemPrompt(tab: TerminalTab): string | undefined
  /** 같은 탭의 터미널(같은 대화를 쓰는 Claude)을 먼저 끄고, 실제로 끝날 때까지 기다린다. */
  beforeStart(tabId: string): Promise<void> | void
  broadcast(message: ChatEventMessage): void
  spawnChild?(file: string, args: string[], options: { cwd: string; env: Record<string, string> }): ChatChild
  loadTranscript?(sessionId: string): ChatEvent[]
  /** 자동 수락에서, 대화를 시작한 뒤 바뀐 스크립트를 실행하는지 본다 (없으면 보지 않는다) */
  scripts?: Pick<ScriptGuard, 'check' | 'follow' | 'allow'>
  /** 지휘자가 하던 답을 마쳤거나 꺼졌다 */
  onSettled?(tabId: string): void
  /** 사용자가 멈췄거나 오류로 끝났다(true) · 사용자가 다시 말했다(false) */
  onHeld?(tabId: string, isHeld: boolean): void
}

interface Entry {
  chat: ClaudeChat | null
  log: ChatEvent[]
  token: string | null
  model: ChatModel
  /** 지난 대화를 이어서 켰는지 (기록이 없어 실패하면 새 대화로 다시 켠다) */
  isResuming: boolean
  hasRetriedFresh: boolean
  /** 마지막으로 끝난 차례가 오류였는지 */
  hasFailed: boolean
  /** 켜는 중 (지난 Claude가 끝나기를 기다리는 중 포함) */
  starting: Promise<ChatResult> | null
  /** 끌 때마다 올린다. 기다리던 켜기는 이 번호가 바뀌었으면 켜지 않는다. (껐는데 뒤늦게 켜지지 않게) */
  generation: number
  /** 지금 켜는 중인 것이 몇 번 때 시작한 것인지 */
  startingGeneration: number
  /** 셸이 있을 수 있는 폴더들. 앞 명령에서 옮긴 곳에 남는다. 밖으로 갔을 수 있으면 null */
  places: Places
  /** 끝나기를 기다리는 셸 명령의 번호와, 성공하면 셸이 있을 곳들 */
  moves: Map<string, Places>
}

type ShellCall = NonNullable<ReturnType<typeof shellCommandOf>>

/** 두 경우 가운데 어느 쪽인지 모를 때. 하나라도 모르면 모른다 */
const eitherPlace = (one: Places, other: Places): Places => (one && other ? [...new Set([...one, ...other])] : null)

/** 그 도구가 성공한 뒤 셸이 있을 수 있는 곳들 */
function placesOnceDone({ toolName, input }: ToolCall, places: Places, projectPath: string): Places {
  const call = shellCommandOf(toolName, input)
  return call ? placesAfter(call.command, call.shell, places, projectPath) : places
}

/** 지금 셸이 있을 수 있는 곳들. 답을 기다리는 명령이 셸을 밖으로 옮길 수 있으면 모르는 것으로 본다 */
function placesNow(entry: Entry, projectPath: string): Places {
  const isLeaving = entry.chat?.waitingRequests.some((call) => placesOnceDone(call, entry.places, projectPath) === null)
  return isLeaving ? null : entry.places
}

/**
 * 도구를 허락했다. 아직 끝나지 않았고 실패할 수도 있으므로, 옮기기 전과 뒤의 폴더를 모두 셸이 있을 수 있는 곳으로 본다.
 * 성공했다는 결과가 와야 옮긴 곳만 남긴다. 뒤에서 도는 명령과 하위 작업의 셸은 이 셸을 옮기지 않으므로 좁히지 않는다.
 */
function noteAllowed(entry: Entry, call: ToolCall, projectPath: string): void {
  if (!shellCommandOf(call.toolName, call.input)) return
  const after = placesOnceDone(call, entry.places, projectPath)
  entry.places = eitherPlace(entry.places, after)
  const isApart = call.isInner || (call.input as { run_in_background?: unknown }).run_in_background === true
  if (!call.toolUseId || isApart) return
  // 같은 번호가 다시 오면 어느 것의 결과인지 알 수 없다
  const before = entry.moves.get(call.toolUseId)
  entry.moves.set(call.toolUseId, before === undefined ? after : eitherPlace(before, after))
}

/** 셸 명령이 끝났다. 결과의 글은 믿지 않고 성공했는지만 본다 (글은 명령이 지어낼 수 있다) */
function noteFinished(entry: Entry, toolUseId: string, isError: boolean): void {
  const after = entry.moves.get(toolUseId)
  if (after === undefined) return
  entry.moves.delete(toolUseId)
  if (!isError) entry.places = [...entry.moves.values()].reduce(eitherPlace, after)
}

const ok: ChatResult = { ok: true }
const cancelled = (): ChatResult => ({ ok: false, error: t('켜기 전에 꺼서 켜지 않았어요.') })

/** 창 없이 실행하고, 끌 때는 Claude가 띄운 셸까지 함께 끈다. */
export function spawnChatChild(file: string, args: string[], options: { cwd: string; env: Record<string, string> }): ChatChild {
  const child = spawnProcess(file, args, { cwd: options.cwd, env: options.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  return {
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    on: (event: 'exit' | 'error', listener: (value: never) => void) => child.on(event, listener as (...args: unknown[]) => void),
    kill: () => {
      if (process.platform === 'win32' && child.pid) {
        execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, (error) => {
          if (error) child.kill()
        })
      } else {
        child.kill()
      }
    }
  }
}

export class ChatHub {
  private readonly entries = new Map<string, Entry>()
  /** 탭마다 화면이 채팅을 연 횟수 */
  private readonly openings = new Map<string, number>()

  constructor(private readonly deps: ChatHubDeps) {}

  /** 지휘 탭(Claude)과 그 프로젝트. 화면이 보낸 번호는 믿지 않고 저장된 탭으로 확인한다. */
  private orchestratorTab(tabId: string): Result<{ tab: TerminalTab; project: Project }> {
    const state = this.deps.store.get()
    const tab = state.tabs.find((candidate) => candidate.id === tabId)
    const project = tab && state.projects.find((candidate) => candidate.id === tab.projectId)
    if (!tab || !project || tab.role !== 'orchestrator' || tab.kind !== 'claude') {
      return { ok: false, error: t('지휘 탭을 찾을 수 없어요.') }
    }
    return { ok: true, data: { tab, project } }
  }

  history(tabId: string): ChatHistory {
    const entry = this.entries.get(tabId)
    return { status: entry?.chat?.currentStatus ?? 'off', events: entry ? [...entry.log] : [] }
  }

  start(tabId: string, model: ChatModel): Promise<ChatResult> {
    const found = this.orchestratorTab(tabId)
    if (!found.ok) return Promise.resolve(found)
    this.openings.set(tabId, (this.openings.get(tabId) ?? 0) + 1)
    const entry = this.entryOf(tabId, model)
    if (entry.chat?.isRunning) return Promise.resolve(ok)
    // 켜는 중에 또 누르면 같은 결과를 기다린다. (둘 켜지지 않게) 그사이 껐다면 새로 켠다.
    if (entry.starting && entry.startingGeneration === entry.generation) return entry.starting
    const generation = entry.generation
    const starting: Promise<ChatResult> = this.startAfterExit(tabId, entry, model, generation).finally(() => {
      if (entry.starting === starting) entry.starting = null
    })
    entry.starting = starting
    entry.startingGeneration = generation
    return starting
  }

  /**
   * 끄는 중이던 지난 Claude와 같은 탭의 터미널이 실제로 끝난 뒤에 켠다. (같은 대화의 Claude가 잠깐이라도 둘 돌지 않게)
   * 기다리는 사이에 사용자가 껐거나 탭을 닫았으면 켜지 않는다.
   */
  private async startAfterExit(tabId: string, entry: Entry, model: ChatModel, generation: number): Promise<ChatResult> {
    const isCancelled = (): boolean => this.entries.get(tabId) !== entry || entry.generation !== generation
    await entry.chat?.whenExited()
    if (isCancelled()) return cancelled()
    await this.deps.beforeStart(tabId)
    const found = this.orchestratorTab(tabId)
    if (!found.ok) return found
    if (isCancelled()) return cancelled()
    entry.model = model
    const { tab } = found.data
    // 앱을 다시 켠 뒤 처음 열면 지난 대화를 먼저 보여 준다.
    if (entry.log.length === 0 && tab.chatSessionId) {
      const previous = this.deps.loadTranscript?.(tab.chatSessionId) ?? []
      for (const event of previous) this.record(tabId, event)
      if (previous.length > 0) this.record(tabId, { type: 'notice', text: t('지난 대화를 이어서 해요.') })
    }
    return this.launch(tabId, entry, found.data.tab, found.data.project.path)
  }

  /** 물을 때마다 지금 고른 값을 본다. (대화 중에 바꾸면 다음 요청부터 바로 적용된다) */
  private verdict({ id, runId }: TerminalTab, entry: Entry, toolName: string, input: unknown, projectPath: string, isInner = false): AcceptVerdict | Promise<AcceptVerdict> {
    const mode = autoAcceptOf(this.deps.store.get(), id)
    // 하위 작업의 셸은 프로젝트 폴더에서 시작했을 수도, 이 셸이 있는 곳에서 시작했을 수도 있다
    const places = isInner ? eitherPlace(placesNow(entry, projectPath), [projectPath]) : placesNow(entry, projectPath)
    const isAccepted = acceptsTool(mode, toolName, input, projectPath, places)
    if (isAccepted && mode === 'auto' && toolName === 'Grep') {
      return grepShowsSecrets(input as Record<string, unknown>, places, projectPath).then((isShown) => ({ isAccepted: !isShown }))
    }
    const { scripts } = this.deps
    const shell = shellCommandOf(toolName, input)
    if (isAccepted && mode === 'auto' && shell) {
      return showsSecrets(shell.command, shell.shell, places, projectPath).then((isShown) => (isShown ? this.askAbout(runId, shell, projectPath) : this.scriptVerdict(runId, shell, projectPath)))
    }
    if (scripts && runId && shell) void scripts.follow(runId, { ...shell, projectPath })
    return { isAccepted }
  }

  /** 묻게 된 명령도 폴더를 옮길 수 있으니 따라가 둔다 */
  private askAbout(runId: string | undefined, shell: ShellCall, projectPath: string): AcceptVerdict {
    if (this.deps.scripts && runId) void this.deps.scripts.follow(runId, { ...shell, projectPath })
    return { isAccepted: false }
  }

  /** 자동 수락: 대화를 시작한 뒤 바뀐 스크립트를 실행하면 까닭과 함께 묻는다 */
  private async scriptVerdict(runId: string | undefined, shell: ShellCall, projectPath: string): Promise<AcceptVerdict> {
    const { scripts } = this.deps
    if (!scripts || !runId) return { isAccepted: true }
    const concern = await scripts.check(runId, { ...shell, projectPath })
    return concern ? { isAccepted: false, concern: { reason: concern.reason, allowForChat: () => void scripts.allow(runId, concern.keys) } } : { isAccepted: true }
  }

  private entryOf(tabId: string, model: ChatModel): Entry {
    let entry = this.entries.get(tabId)
    if (!entry) {
      entry = { chat: null, log: [], token: null, model, isResuming: false, hasRetriedFresh: false, hasFailed: false, starting: null, generation: 0, startingGeneration: 0, places: null, moves: new Map() }
      this.entries.set(tabId, entry)
    }
    return entry
  }

  private launch(tabId: string, entry: Entry, tab: TerminalTab, cwd: string): ChatResult {
    const claude = this.deps.findClaude()
    if (!claude) {
      const message = t('Claude Code를 찾지 못했어요. 설치했는지 확인하거나, 위쪽의 [터미널로 보기]를 써 주세요.')
      this.record(tabId, { type: 'status', status: 'error', message })
      return { ok: false, error: message }
    }
    this.release(entry)
    const control = this.deps.controlFor(tab, cwd)
    entry.token = control.token
    entry.isResuming = !!tab.chatSessionId
    // 새로 켠 Claude의 셸은 늘 프로젝트 폴더에서 시작한다
    entry.places = [cwd]
    entry.moves.clear()
    const args = [
      ...claude.prefixArgs,
      // 지휘자의 셸 명령은 늘 앱에 묻게 하고(사용자가 미리 허용한 규칙보다 우선), mterm 명령만 앱이 바로 허락한다.
      ...claudeChatArgs({
        model: entry.model,
        resumeSessionId: tab.chatSessionId,
        systemPrompt: this.deps.systemPrompt(tab),
        askBeforeShell: true
      })
    ]
    const env = this.deps.buildEnv({ ...claude.env, ...control.env }, control.prependPath)
    const spawnChild = this.deps.spawnChild ?? spawnChatChild
    const chat: ClaudeChat = new ClaudeChat({
      spawn: () => spawnChild(claude.file, args, { cwd, env }),
      onEvent: (event) => this.handle(tabId, chat, event),
      autoAllow: isAutoAllowedShellCall,
      autoAccept: (toolName, input, call) => this.verdict(tab, entry, toolName, input, cwd, call.isInner),
      onAllowed: (call) => {
        if (entry.chat === chat) noteAllowed(entry, call, cwd)
      },
      allowedSessionModes: ORCHESTRATOR_SESSION_MODES
    })
    entry.chat = chat
    const started = chat.start()
    if (!started.ok) this.release(entry)
    return started
  }

  private handle(tabId: string, chat: ClaudeChat, event: ChatEvent): void {
    const entry = this.entries.get(tabId)
    if (!entry || entry.chat !== chat) return
    this.record(tabId, event)
    if (event.type === 'turn-end') entry.hasFailed = event.isError
    if (event.type === 'tool-result') noteFinished(entry, event.toolUseId, event.isError)
    // 이어서 보낸 말이 있으면 앞 차례가 오류로 끝나도 멈춤이 아니다. 더 할 차례가 없을 때 마지막 차례로 정한다.
    if (event.type === 'status' && event.status === 'idle' && entry.hasFailed) this.deps.onHeld?.(tabId, true)
    if (event.type === 'status' && event.status !== 'busy' && event.status !== 'starting') this.deps.onSettled?.(tabId)
    if (event.type === 'ready') {
      this.deps.store.update((state) => setChatSession(state, tabId, event.sessionId))
      return
    }
    if (event.type !== 'status' || (event.status !== 'exited' && event.status !== 'error')) return
    this.release(entry)
    // 지난 대화 기록이 없어 이어 가지 못했으면, 대화 번호를 지우고 새 대화로 한 번만 다시 켠다.
    if (event.status === 'error' && entry.isResuming && !chat.isReady && !entry.hasRetriedFresh && looksLikeMissingSession(event.message)) {
      entry.hasRetriedFresh = true
      this.deps.store.update((state) => setChatSession(state, tabId, null))
      this.record(tabId, { type: 'notice', text: t('지난 대화를 찾지 못해 새 대화로 시작해요.') })
      const found = this.orchestratorTab(tabId)
      if (found.ok) this.launch(tabId, entry, found.data.tab, found.data.project.path)
    }
  }

  private release(entry: Entry): void {
    if (entry.token) this.deps.revokeToken(entry.token)
    entry.token = null
  }

  private record(tabId: string, event: ChatEvent): void {
    const entry = this.entries.get(tabId)
    if (entry && event.type !== 'delta') {
      entry.log.push(event)
      if (entry.log.length > MAX_LOG_EVENTS) entry.log.splice(0, entry.log.length - MAX_LOG_EVENTS)
    }
    this.deps.broadcast({ tabId, event })
  }

  send(tabId: string, text: string): ChatResult {
    if (!this.orchestratorTab(tabId).ok) return { ok: false, error: t('지휘 탭을 찾을 수 없어요.') }
    if (!text.trim()) return { ok: false, error: t('보낼 글이 없어요.') }
    if (text.length > MAX_CHAT_TEXT) return { ok: false, error: t('글이 너무 길어요. 파일로 나눠 주세요.') }
    const chat = this.entries.get(tabId)?.chat
    if (!chat?.isRunning) return { ok: false, error: t('지휘자가 꺼져 있어요. 다시 켜 주세요.') }
    this.deps.onHeld?.(tabId, false)
    return chat.send(text)
  }

  /** 확인 막대의 질문을 자동으로 수락했다고 대화에 한 줄 남긴다. (터미널로 보고 있으면 남길 대화가 없다) */
  noteAutoAccepted(tabId: string, summary: string): void {
    if (this.isRunning(tabId)) this.record(tabId, { type: 'auto-accepted', summary })
  }

  /** 일꾼 소식이 있다고 쉬고 있는 지휘자를 깨운다. (꺼져 있으면 켜지 않는다) */
  wake(tabId: string, text: string): WakeResult {
    const chat = this.entries.get(tabId)?.chat
    if (!chat?.isRunning) return 'unavailable'
    if (chat.currentStatus !== 'idle') return 'busy'
    return chat.wake(text).ok ? 'sent' : 'unavailable'
  }

  decide(tabId: string, requestId: string, decision: ChatDecision): void {
    this.entries.get(tabId)?.chat?.decide(requestId, decision)
  }

  async setModel(tabId: string, model: ChatModel): Promise<ChatResult> {
    const entry = this.entries.get(tabId)
    if (!entry) return { ok: false, error: t('지휘자가 꺼져 있어요.') }
    entry.model = model
    // 꺼져 있으면 다음에 켤 때 이 모델로 켠다.
    if (!entry.chat?.isRunning) return ok
    return entry.chat.setModel(model)
  }

  interrupt(tabId: string): void {
    const chat = this.entries.get(tabId)?.chat
    if (!chat) return
    this.deps.onHeld?.(tabId, true)
    chat.interrupt()
  }

  /** 끈다. (대화 기록은 남겨 두어 다시 켜면 이어진다) mterm 통로 열쇠는 바로 거둔다. */
  stop(tabId: string): void {
    const entry = this.entries.get(tabId)
    if (!entry) return
    entry.generation++
    if (!entry.chat) return
    entry.chat.stop()
    this.release(entry)
  }

  /** 끄고 실제로 끝날 때까지 기다린다. (같은 탭의 터미널을 켜기 직전) */
  async stopAndWait(tabId: string): Promise<void> {
    const chat = this.entries.get(tabId)?.chat
    this.stop(tabId)
    await chat?.whenExited()
  }

  /** 탭이 닫혔을 때: 끄고 기록도 버린다. */
  forget(tabId: string): void {
    const entry = this.entries.get(tabId)
    if (!entry) return
    entry.generation++
    entry.chat?.stop()
    this.release(entry)
    this.entries.delete(tabId)
    this.openings.delete(tabId)
  }

  /**
   * 지금부터 사용자가 채팅으로 돌아왔는지 알려 주는 함수. (터미널을 켤 준비를 하는 사이에 돌아왔으면 채팅을 끄지 않게)
   * 채팅이 계속 켜져 있었어도 다시 열었으면 돌아온 것이다.
   */
  watchReturn(tabId: string): () => boolean {
    const before = this.openings.get(tabId)
    return () => this.openings.get(tabId) !== before
  }

  isRunning(tabId: string): boolean {
    return this.entries.get(tabId)?.chat?.isRunning ?? false
  }

  stopAll(): void {
    for (const entry of this.entries.values()) {
      entry.generation++
      entry.chat?.stop()
    }
  }
}
