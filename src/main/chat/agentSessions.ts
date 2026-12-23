// 보통 AI 탭(Claude·Codex·agy)이 지금 어느 대화를 하고 있는지 알아 두었다가, 다음에 켤 때 이어 가게 한다.
// 대화는 AI 안에서도 바뀐다(Claude /clear·/resume, Codex /new). 그래서 탭에서 Enter를 누를 때마다 지금 번호를 확인한다.
// 터미널에서 사용자가 직접 켠 AI도 같은 때에 알아본다. (TabAgentFinder)
// 한계: Codex·agy 안에서 /resume으로 옛 대화를 고른 것은 새 기록이 생기지 않아 알지 못한다. (다음에는 고르기 전의 대화가 열린다)
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import type { Result } from '../../shared/ipc'
import type { TabKind, TerminalTab, WorkspaceState } from '../../shared/workspace'
import { codexHomeDir } from '../orchestration/codexModels'
import { canDetectAgent, isPlainAgent, setAgentSession, setDetectedAgent } from '../workspace/workspaceModel'
import type { WorkspaceStore } from '../workspace/workspaceStore'
import { isRunning, liveClaudeSessions, pickClaudeSession, type ClaudeSession } from './claudeFiles'
import { agyHomeDir, agySessionsBornSince, hasAgySession } from './agySessions'
import { codexFreedom, codexSessionsBornSince, folderKey, hasCodexSession, type CodexFreedom, type CodexSession } from './codexSessions'
import { TabAgentFinder, type AgentLook, type ProcessView } from './tabAgentFinder'

/** Enter를 누른 뒤 번호를 확인하는 때 (실측: Claude 1초, Codex 0.2초. AI가 늦게 뜰 때를 위해 한 번 더 본다) */
const CHECK_DELAYS_MS: readonly number[] = [4_000, 21_000]
/** Codex 기록은 보통 말을 보내자마자 생긴다. */
const BIRTH_AFTER_ENTER_MS = 3_000
/** Codex가 아직 뜨는 중이거나 PC가 느리면 이만큼 늦을 수 있다. 더 늦은 기록은 이 Enter 때문이 아니라고 본다. */
const LATE_BIRTH_MS = 20_000
/** 파일 시각과 앱 시각의 어긋남 */
const CLOCK_SLACK_MS = 300
const ENTER_MEMORY_MS = 60_000
/** 지휘자·일꾼 agy는 켜자마자 첫 말을 받아 대화를 만든다. 이 사이에 생긴 agy 대화는 그 탭의 것일 수 있다 */
const ROLE_TALK_MS = 60_000
/** 탭을 켠 뒤 이만큼은 셸이나 AI가 아직 뜨는 중일 수 있다 */
const STARTUP_MS = 20_000
/** Ctrl+C·Ctrl+D: AI를 끌 때 누른다 */
const QUIT_KEYS: readonly string[] = ['\x03', '\x04']

/** 탭을 켤 때 이어 갈 대화 (이어 갈 것이 없는 탭은 빈 값) */
export interface AgentLaunch {
  claudeSession?: ClaudeSession
  codexSessionId?: string
  agySessionId?: string
}

export interface AgentSessionsOptions {
  home?: string
  codexHome?: string
  agyHome?: string
  checkDelaysMs?: readonly number[]
  /** 그 번호의 프로그램이 켜져 있는지 (시험에서 바꿔 끼운다) */
  isAlive?: (pid: number) => boolean
  /** 터미널에서 도는 프로그램 보기. 없으면 직접 켠 AI를 알아보지 않는다 */
  processes?: Omit<ProcessView, 'isAlive'>
  /** 탭 정보가 바뀌었을 때 (화면에 알린다) */
  onChange?: (state: WorkspaceState) => void
}

const refuse = (error: string): Result<null> => ({ ok: false, error })

export class AgentSessions {
  private readonly home: string
  private readonly codexHome: string
  private readonly agyHome: string
  private readonly checkDelaysMs: readonly number[]
  private readonly isAlive?: (pid: number) => boolean
  private readonly finder: TabAgentFinder | null
  private readonly onChange: (state: WorkspaceState) => void
  private readonly launchedAt = new Map<string, number>()
  /** 탭마다 최근에 Enter를 누른 때 */
  private readonly enters = new Map<string, readonly number[]>()
  /** 탭에서 도는 Claude의 프로그램 번호 */
  private readonly claudePids = new Map<string, number>()
  /** 탭마다 이미 끝낸 Codex·agy의 대화들 (다시 켠 것의 대화로 여기지 않게) */
  private readonly finished = new Map<string, ReadonlySet<string>>()
  /** 셸까지 스스로 끝난 탭: 다시 켜면 보통 터미널로 연다 */
  private readonly ended = new Set<string>()
  private readonly timers = new Map<string, readonly ReturnType<typeof setTimeout>[]>()

  constructor(
    private readonly store: Pick<WorkspaceStore, 'get' | 'update'>,
    options: AgentSessionsOptions = {}
  ) {
    this.home = options.home ?? homedir()
    this.codexHome = options.codexHome ?? codexHomeDir()
    this.agyHome = options.agyHome ?? agyHomeDir()
    this.checkDelaysMs = options.checkDelaysMs ?? CHECK_DELAYS_MS
    this.isAlive = options.isAlive
    this.onChange = options.onChange ?? (() => {})
    this.finder = options.processes ? new TabAgentFinder({ ...options.processes, isAlive: options.isAlive ?? isRunning }, this.home) : null
  }

  /** 탭을 켜기 직전: 이어 갈 대화를 고른다. */
  async launchFor(tabId: string): Promise<AgentLaunch> {
    this.forget(tabId)
    this.launchedAt.set(tabId, Date.now())
    const tab = this.tabOf(tabId)
    if (!tab) return {}
    if (this.ended.delete(tabId) && tab.isDetected) return this.backToShell(tabId)
    if (isPlainAgent(tab, 'claude')) {
      const claudeSession = pickClaudeSession(tab.agentSessionId, randomUUID(), this.home)
      if (tab.isDetected && (tab.isElsewhere || !claudeSession.isTalked)) return this.backToShell(tabId)
      return this.save(tabId, claudeSession.id) ? { claudeSession } : {}
    }
    const saved = isPlainAgent(tab) ? tab.agentSessionId : undefined
    if (saved && tab.kind === 'codex' && (await hasCodexSession(saved, this.codexHome))) return { codexSessionId: saved }
    if (saved && tab.kind === 'agy' && (await hasAgySession(saved, this.agyHome))) return { agySessionId: saved }
    return tab.isDetected ? this.backToShell(tabId) : {}
  }

  /** 직접 켰던 AI에 이어 갈 대화가 없으면 보통 터미널로 연다. */
  private backToShell(tabId: string): AgentLaunch {
    this.change((state) => setDetectedAgent(state, tabId, null))
    return {}
  }

  /** 탭에 친 글: Enter가 있으면 잠시 뒤 지금 도는 AI와 대화의 번호를 확인한다. */
  onInput(tabId: string, data: string): void {
    const isEnter = data.includes('\r')
    if (!isEnter && !QUIT_KEYS.some((key) => data.includes(key))) return
    const tab = this.tabOf(tabId)
    if (isEnter) this.rememberEnter(tabId)
    else if (!tab?.isDetected) return
    const isFindable = this.finder !== null && tab !== undefined && canDetectAgent(tab)
    if (!tab || !(isFindable || isPlainAgent(tab))) return
    // /clear 하면 번호가 바뀌므로, 바뀌기 전에 어느 프로그램이 이 탭의 Claude인지 알아 둔다.
    if (tab.kind === 'claude' && !isFindable) void this.findClaudePid(tabId, tab.agentSessionId)
    this.stopTimers(tabId)
    const lastDelay = this.checkDelaysMs.at(-1)
    const timers = this.checkDelaysMs.map((delay) => setTimeout(() => void this.check(tabId, delay === lastDelay), delay))
    timers.forEach((timer) => timer.unref())
    this.timers.set(tabId, timers)
  }

  private rememberEnter(tabId: string): void {
    const now = Date.now()
    this.enters.set(tabId, [...(this.enters.get(tabId) ?? []).filter((time) => now - time < ENTER_MEMORY_MS), now])
  }

  /**
   * 셸이 스스로 끝난 탭: 직접 켰던 AI도 끝났으니 보통 터미널로 되돌린다.
   * 바로 저장하지는 않는다: PC를 끄는 중에 Windows가 셸을 먼저 끝낸 것이면, 다음에 하던 대화를 이어 가야 한다.
   */
  shellExited(tabId: string): void {
    this.forget(tabId)
    if (!this.tabOf(tabId)?.isDetected) return
    this.ended.add(tabId)
    const timer = setTimeout(() => {
      this.timers.delete(tabId)
      this.ended.delete(tabId)
      this.change((state) => setDetectedAgent(state, tabId, null))
    }, this.checkDelaysMs[0])
    timer.unref()
    this.timers.set(tabId, [timer])
  }

  /** 지휘자에게서 돌려받은 탭: 맡긴 동안 AI가 끝났을 수 있어 한 번 본다. */
  async recheck(tabId: string): Promise<void> {
    if (this.tabOf(tabId)?.isDetected) await this.check(tabId, true)
  }

  /**
   * 지휘자의 글을 그 탭에 넣어도 되는지 바로 전에 다시 본다.
   * 직접 켠 AI가 그사이 끝났으면 글이 셸의 명령으로 실행되고, 묻지 않는 모드의 Codex면 허락 없이 고치게 된다.
   */
  async checkHandover(tabId: string): Promise<Result<null>> {
    const before = this.tabOf(tabId)
    if (!before) return refuse('unknown tab')
    // 기록을 먼저 읽고, 무엇이 도는지는 맨 나중에 본다. (글을 넣기까지의 틈이 짧게)
    const freedom = await this.freedomOf(before)
    if (this.finder && canDetectAgent(before)) {
      const pidBefore = this.finder.pidOf(tabId)
      const look = await this.finder.look(tabId, true)
      if (!look) return refuse('could not check what runs in that tab; try again')
      this.apply(tabId, look, pidBefore !== undefined || !this.isStartingUp(tabId), pidBefore)
      if (look.agent?.kind !== this.tabOf(tabId)?.kind) {
        return refuse('the AI the user started is not running in that tab now (text typed into a shell would run as a command)')
      }
    }
    // 앱이 AI로 연 탭도 그 AI를 끄고 다른 AI를 켰을 수 있다. (탭 종류는 그대로 두고 막기만 한다)
    if (this.finder && !canDetectAgent(before)) {
      const look = await this.finder.look(tabId, true)
      if (!look) return refuse('could not check what runs in that tab; try again')
      if (look.agent && look.agent.kind !== before.kind) return refuse('a different AI is running in that tab now; use mterm worker-start')
    }
    const tab = this.tabOf(tabId)
    if (!tab) return refuse('unknown tab')
    // agy는 묻지 않는 모드인지 확인할 방법이 없다.
    if (tab.kind === 'agy') return refuse('agy tabs cannot be handed a task; use mterm worker-start')
    const isSameTalk = tab.kind === before.kind && tab.agentSessionId === before.agentSessionId
    const latest = isSameTalk ? freedom : await this.freedomOf(tab)
    if (latest === 'free') {
      return refuse('that Codex runs without asking the user first (approval never or full access); ask the user to switch it back to asking')
    }
    if (latest === 'unknown' && tab.isDetected) {
      return refuse('could not confirm that this Codex asks before it edits or runs commands; ask the user to send it a first message and try again, or if they already did, to start a new Codex in the project folder')
    }
    return { ok: true, data: null }
  }

  /** 그 탭의 AI가 고치기 전에 사람에게 묻는지 (Codex만 기록으로 안다. 다른 AI는 화면으로 확인한다) */
  private async freedomOf(tab: TerminalTab): Promise<CodexFreedom> {
    if (tab.kind !== 'codex') return 'asks'
    return tab.agentSessionId ? codexFreedom(tab.agentSessionId, this.codexHome) : 'unknown'
  }

  private isStartingUp(tabId: string): boolean {
    return Date.now() - (this.launchedAt.get(tabId) ?? 0) < STARTUP_MS
  }

  private stopTimers(tabId: string): void {
    this.timers.get(tabId)?.forEach((timer) => clearTimeout(timer))
    this.timers.delete(tabId)
  }

  private forget(tabId: string): void {
    this.stopTimers(tabId)
    this.enters.delete(tabId)
    this.claudePids.delete(tabId)
    this.finished.delete(tabId)
    this.finder?.forget(tabId)
  }

  private tabOf(tabId: string): TerminalTab | undefined {
    return this.store.get().tabs.find((tab) => tab.id === tabId)
  }

  private save(tabId: string, sessionId: string): boolean {
    return this.change((state) => setAgentSession(state, tabId, sessionId))
  }

  /** 바뀐 것이 있을 때만 저장하고 화면에 알린다. */
  private change(update: (state: WorkspaceState) => Result<WorkspaceState>): boolean {
    const before = this.store.get()
    const next = update(before)
    if (!next.ok || next.data === before) return next.ok
    const saved = this.store.update(update)
    if (saved.ok) this.onChange(saved.data)
    return saved.ok
  }

  private async findClaudePid(tabId: string, sessionId: string | undefined): Promise<void> {
    if (!sessionId || this.claudePids.has(tabId)) return
    const live = await liveClaudeSessions(this.home, this.isAlive)
    const owner = [...live].filter(([, id]) => id === sessionId).at(-1)
    if (owner) this.claudePids.set(tabId, owner[0])
  }

  private async check(tabId: string, isLast: boolean): Promise<void> {
    const tab = this.tabOf(tabId)
    if (!tab) return this.forget(tabId)
    if (this.finder && canDetectAgent(tab)) return this.detect(tabId, this.finder, isLast)
    const current = tab.kind === 'claude' ? await this.currentClaude(tabId) : await this.newTalk(tab)
    if (current) this.save(tabId, current)
  }

  private async detect(tabId: string, finder: TabAgentFinder, isLast: boolean): Promise<void> {
    const pidBefore = finder.pidOf(tabId)
    const timers = this.timers.get(tabId)
    const look = await finder.look(tabId)
    // 셸만 있으면 한 번 더 볼 것도 없다. (탭을 막 켰으면 아직 뜨는 중일 수 있다)
    const isSettled = isLast || (look?.isIdle === true && !this.isStartingUp(tabId))
    // 보는 사이에 Enter를 또 눌러 새로 정한 확인은 지우지 않는다.
    if (isSettled && this.timers.get(tabId) === timers) this.stopTimers(tabId)
    if (!look) return
    this.apply(tabId, look, isSettled || pidBefore !== undefined, pidBefore)
    const tab = this.tabOf(tabId)
    if (!tab || !look.agent || look.agent.kind === 'claude' || tab.kind !== look.agent.kind) return
    const sessionId = await this.newTalk(tab)
    // 기록을 읽는 사이에 다른 것으로 바뀌었으면 버린다.
    if (sessionId && finder.pidOf(tabId) === look.agent.pid) this.save(tabId, sessionId)
  }

  /** 본 대로 탭에 적는다. isFinal이 아니면 AI가 아직 뜨는 중일 수 있어, 안 보여도 되돌리지 않는다. */
  private apply(tabId: string, { agent }: AgentLook, isFinal: boolean, pidBefore?: number): void {
    const tab = this.tabOf(tabId) // 보는 사이에 바뀌었을 수 있으니 지금 것을 읽는다.
    if (!tab || (!agent && !isFinal)) return
    const isCli = tab.kind === 'codex' || tab.kind === 'agy'
    if (isCli && tab.agentSessionId && (agent?.kind !== tab.kind || (pidBefore !== undefined && pidBefore !== agent.pid))) {
      this.finished.set(tabId, new Set([...(this.finished.get(tabId) ?? []), tab.agentSessionId]))
    }
    if (!agent) {
      this.change((state) => setDetectedAgent(state, tabId, null))
      return
    }
    if (agent.kind === 'claude') {
      const project = this.store.get().projects.find(({ id }) => id === tab.projectId)
      const isElsewhere = !!project && agent.cwd !== null && folderKey(agent.cwd) !== folderKey(project.path)
      this.change((state) => setDetectedAgent(state, tabId, { kind: 'claude', sessionId: agent.sessionId, isElsewhere }))
      return
    }
    // 껐다가 다시 켰으면 앞의 대화가 아니다.
    const isSameRun = tab.kind === agent.kind && (pidBefore === undefined || pidBefore === agent.pid)
    this.change((state) => setDetectedAgent(state, tabId, { kind: agent.kind, sessionId: (isSameRun ? tab.agentSessionId : undefined) ?? agent.sessionId }))
  }

  private async currentClaude(tabId: string): Promise<string | null> {
    const pid = this.claudePids.get(tabId)
    return pid === undefined ? null : ((await liveClaudeSessions(this.home, this.isAlive)).get(pid) ?? null)
  }

  /** 그 폴더에서 이때부터 시작한 그 탭과 같은 AI의 대화들 */
  private async bornSince(tab: TerminalTab, cwd: string, bornAfter: number, startedAfter: number): Promise<readonly CodexSession[]> {
    if (tab.kind === 'agy') return agySessionsBornSince({ cwd, bornAfter }, this.agyHome)
    return codexSessionsBornSince({ cwd, bornAfter, startedAfter }, this.codexHome)
  }

  /** 지휘자·일꾼 agy가 막 만든 대화일 수 있는지 (agy 기록은 누가 연 대화인지 알려 주지 않는다) */
  private isMaybeRoleTalk(tab: TerminalTab, neighbors: readonly TerminalTab[], bornAt: number): boolean {
    if (tab.kind !== 'agy') return false
    return neighbors.some(({ id, kind, role, isAdopted }) => {
      const age = bornAt - (this.launchedAt.get(id) ?? Number.NEGATIVE_INFINITY)
      return kind === 'agy' && !!role && !isAdopted && age >= -CLOCK_SLACK_MS && age <= ROLE_TALK_MS
    })
  }

  /** 이 탭에서 Enter를 누르자마자 생긴 Codex·agy 대화. 다른 탭의 것일 수도 있으면 null (엉뚱한 대화를 이어 가지 않게) */
  private async newTalk(tab: TerminalTab): Promise<string | null> {
    const project = this.store.get().projects.find((candidate) => candidate.id === tab.projectId)
    const enters = this.enters.get(tab.id) ?? []
    if (!project || enters.length === 0) return null
    const born = await this.bornSince(tab, project.path, Math.min(...enters) - CLOCK_SLACK_MS, this.launchedAt.get(tab.id) ?? enters[0])
    const neighbors = this.store.get().tabs.filter(({ projectId }) => projectId === tab.projectId)
    const mine = born.filter(({ id, bornAt }) => {
      const isKnown = neighbors.some(({ id: tabId, agentSessionId }) => tabId !== tab.id && agentSessionId === id)
      const owners = this.likelyOwners(neighbors, bornAt, tab.kind)
      return !isKnown && !this.isMaybeRoleTalk(tab, neighbors, bornAt) && !this.finished.get(tab.id)?.has(id) && owners.length === 1 && owners[0].id === tab.id
    })
    return mine.at(-1)?.id ?? null
  }

  /**
   * 그때 생긴 Codex·agy 기록의 주인일 수 있는 탭들.
   * 바로 전에 Enter를 누른 탭, 그리고 조금 전에 눌렀는데 아직 대화를 모르는 Codex·agy 탭이나
   * 무엇이 도는지 아직 다 살피지 않은 터미널(AI가 늦게 뜨는 중일 수 있다).
   * 그런 탭이 없으면 조금 전에 누른 탭을 모두 본다.
   */
  private likelyOwners(tabs: readonly TerminalTab[], bornAt: number, kind: TabKind): readonly TerminalTab[] {
    const late = tabs.filter(({ id }) => this.pressedWithin(id, bornAt, LATE_BIRTH_MS))
    const likely = late.filter(
      (tab) =>
        this.pressedWithin(tab.id, bornAt, BIRTH_AFTER_ENTER_MS) ||
        (isPlainAgent(tab) && tab.kind === kind && !tab.agentSessionId) ||
        (tab.kind === 'shell' && this.timers.has(tab.id))
    )
    return likely.length > 0 ? likely : late
  }

  private pressedWithin(tabId: string, time: number, windowMs: number): boolean {
    return (this.enters.get(tabId) ?? []).some((enter) => time >= enter - CLOCK_SLACK_MS && time <= enter + windowMs)
  }
}
