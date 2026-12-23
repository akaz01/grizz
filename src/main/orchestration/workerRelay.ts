// AI 이어달리기: 앱이 띄운 일꾼이 멈추면 그 화면 끝을 한 번 읽고, 사용량 한도 때문이면 다른 AI가 같은 폴더에서 이어받게 한다.
// 지휘마다 처음 한 번만 사용자에게 묻는다. 로그인이 풀린 것은 이어받지 않고 사용자에게 알리기만 한다.
// (새 타이머를 두지 않는다: 오래 멈춘 일꾼을 보는 기존 확인에서 부른다)
import type { Result, WorkspaceNotice } from '../../shared/ipc'
import { AGENT_LABEL, type AgentKind } from '../../shared/settings'
import { t } from '../../shared/i18n'
import type { ApprovalOutcome } from './approvalQueue'
import type { TaskModel } from './modelPlan'
import { noteBlocked, relayAgent } from './relayRules'
import type { AgentBlock, Run, Task } from './runModel'
import { BLOCK_PEEK_LINES, blockOf, type BlockKind } from './workerBlock'

/** 한도에 걸린 AI에게 이 시간 동안은 이어받기를 맡기지 않는다 (둘이 서로 주고받기만 하지 않게) */
export const LIMIT_MEMORY_MS = 60 * 60 * 1000

/** 이어받기 전에 사용자에게 보여 주는 내용 */
export interface RelayApprovalRequest {
  taskId: string
  taskTitle: string
  from: AgentKind
  to: AgentKind
}

/** 멈춘 일꾼 하나 */
export interface RelayTarget {
  runId: string
  taskId: string
  tabId: string
}

export interface WorkerRelayDeps {
  runOf(runId: string): Run | undefined
  /** 지휘자가 읽어 간 마지막 소식 번호 */
  readSeqOf(runId: string): number
  /** 바뀐 작업판을 저장하고 지휘자에게 알린다 */
  update(run: Run): void
  /** 멈춘 까닭을 알았으니 "오래 멈춤"을 따로 알리지 않는다 */
  explainStall(tabId: string): void
  /** 그 탭을 다음 확인 때 처음 멈춘 것처럼 다시 본다 */
  lookAgain(tabId: string): void
  peek(tabId: string, lines: number): Promise<Result<string[]>>
  ask(request: RelayApprovalRequest, runId: string): Promise<ApprovalOutcome>
  /** 이어받을 AI를 고르는 순서 (사용자의 설정) */
  preferred(): AgentKind[]
  isInstalled(agent: AgentKind): boolean
  modelFor(agent: AgentKind, task: Task): Promise<Result<TaskModel>>
  /** 앞 일꾼 탭을 닫고 그 자리에 새 AI의 일꾼 탭을 연다 */
  swap(target: RelayTarget, to: AgentKind, model: TaskModel, notice: WorkspaceNotice): Result<null>
  /** 화면에 한 줄로 알린다 */
  tell(notice: WorkspaceNotice): void
  now(): number
}

export class WorkerRelay {
  /** 살펴보는 중인 탭 (같은 탭을 겹쳐 처리하지 않게) */
  private readonly busyTabs = new Set<string>()
  /** AI마다 한도에 걸린 것을 본 때 (한도는 계정 것이라 모든 지휘가 함께 쓴다) */
  private readonly limitedAt = new Map<AgentKind, number>()
  /** 지휘마다 화면에 떠 있는 질문 (여러 작업이 함께 걸려도 하나만) */
  private readonly asking = new Map<string, Promise<ApprovalOutcome>>()
  /** 탭마다 마지막으로 알린 까닭 (화면이 다시 그려질 때마다 같은 것을 또 알리지 않게) */
  private readonly told = new Map<string, string>()
  /** 사용자가 [기다리기]를 고른 작업 (`지휘/작업`) */
  private readonly waiting = new Set<string>()

  constructor(private readonly deps: WorkerRelayDeps) {}

  /** 멈춘 일꾼의 화면을 한 번 보고, 막힌 까닭이 보이면 처리한다 */
  async look(target: RelayTarget): Promise<void> {
    if (this.busyTabs.has(target.tabId)) return this.deps.explainStall(target.tabId)
    this.busyTabs.add(target.tabId)
    try {
      const block = await this.readBlock(target)
      if (block === 'unreadable') return
      if (!block) {
        this.told.delete(target.tabId)
        return
      }
      this.deps.explainStall(target.tabId)
      if (block === 'login') this.tellLogin(target)
      else await this.handleLimit(target)
    } finally {
      this.busyTabs.delete(target.tabId)
    }
  }

  endRun(runId: string): void {
    for (const key of [...this.waiting]) if (key.startsWith(`${runId}/`)) this.waiting.delete(key)
  }

  /** 탭이 없어졌다 */
  forget(tabId: string): void {
    this.told.delete(tabId)
  }

  /** 지금도 그 탭이 그 작업을 맡고 있으면 그 작업 (사용자가 맡긴 탭은 건드리지 않는다) */
  private taskOf({ runId, taskId, tabId }: RelayTarget): Task | null {
    const run = this.deps.runOf(runId)
    if (run?.status !== 'active') return null
    return run.tasks.find((task) => task.id === taskId && task.status === 'running' && task.workerTabId === tabId && !task.isAdopted) ?? null
  }

  /**
   * 그 탭의 마지막 소식이 막혔다는 글인지. 조용한지는 보지 않는다:
   * 질문 줄이 뜨고 닫힐 때 터미널 크기가 바뀌어 화면이 다시 그려지면 잠깐 바쁜 것처럼 보인다.
   */
  private async readBlock(target: RelayTarget): Promise<BlockKind | 'unreadable' | null> {
    if (!this.taskOf(target)) return null
    const screen = await this.deps.peek(target.tabId, BLOCK_PEEK_LINES)
    const task = this.taskOf(target)
    if (!task) return null
    return screen.ok ? blockOf(task.agent, screen.data) : 'unreadable'
  }

  /** 지휘자에게 알린다. 이미 알린 것이면 false */
  private note(target: RelayTarget, block: Omit<AgentBlock, 'agent'>): boolean {
    const run = this.deps.runOf(target.runId)
    const task = this.taskOf(target)
    const key = `${block.why}/${block.relay}`
    if (!run || !task || this.told.get(target.tabId) === key) return false
    this.told.set(target.tabId, key)
    const next = noteBlocked(run, task.id, { agent: task.agent, ...block }, this.deps.readSeqOf(run.id))
    if (next !== run) this.deps.update(next)
    return true
  }

  private tellLogin(target: RelayTarget): void {
    const task = this.taskOf(target)
    if (!task || !this.note(target, { why: 'login', relay: 'none' })) return
    this.deps.tell({ tone: 'warn', text: t('{0} {1} · {2}의 로그인이 풀려서 멈췄어요. 그 일꾼 탭에서 다시 로그인해 주세요.', task.id, task.title, AGENT_LABEL[task.agent]) })
  }

  private nextAgent(target: RelayTarget): AgentKind | null {
    const run = this.deps.runOf(target.runId)
    const task = this.taskOf(target)
    if (!run || !task) return null
    const isLimited = (agent: AgentKind): boolean => this.deps.now() - (this.limitedAt.get(agent) ?? -Infinity) < LIMIT_MEMORY_MS
    return relayAgent(run, task, { preferred: this.deps.preferred(), isLimited, isInstalled: (agent) => this.deps.isInstalled(agent) })
  }

  private async handleLimit(target: RelayTarget): Promise<void> {
    const task = this.taskOf(target)
    if (!task) return
    this.limitedAt.set(task.agent, this.deps.now())
    if (!this.nextAgent(target)) return void this.note(target, { why: 'limit', relay: 'no_agent' })
    const answer = await this.allow(target)
    if (answer === 'yes') await this.relay(target)
    else if (answer === 'wait') this.note(target, { why: 'limit', relay: 'user_waits' })
    else if (answer === 'unasked') this.note(target, { why: 'limit', relay: 'failed' })
    // 지휘자 탭이 닫혀 질문이 거두어졌다: 지휘를 다시 열면 처음부터 다시 본다
    else if (answer === 'cancelled') {
      this.told.delete(target.tabId)
      this.deps.lookAgain(target.tabId)
    }
  }

  /** 이 지휘에서 이어받아도 되는지. 답이 없으면(2분) 다른 질문에 자리를 내준 뒤, 아직 막혀 있는 동안 다시 묻는다 */
  private async allow(target: RelayTarget): Promise<'yes' | 'wait' | 'unasked' | 'cancelled' | 'moved_on'> {
    const key = `${target.runId}/${target.taskId}`
    for (;;) {
      if (this.deps.runOf(target.runId)?.relayApproved) return 'yes'
      if (this.waiting.has(key)) return 'wait'
      const task = this.taskOf(target)
      const to = this.nextAgent(target)
      if (!task || !to) return 'unasked'
      const shared = this.asking.get(target.runId)
      if (!shared) this.note(target, { why: 'limit', relay: 'asking_user' })
      const outcome = await (shared ?? this.ask(target.runId, { taskId: task.id, taskTitle: task.title, from: task.agent, to }))
      if (outcome === 'declined') {
        this.waiting.add(key)
        return 'wait'
      }
      if (outcome === 'cancelled') return 'cancelled'
      if (outcome === 'unavailable') return 'unasked'
      // 기다리는 사이에 한도가 풀려 다시 일하면 그만 묻는다
      if (outcome === 'timeout' && (await this.readBlock(target)) !== 'limit') return 'moved_on'
    }
  }

  private ask(runId: string, request: RelayApprovalRequest): Promise<ApprovalOutcome> {
    const asked = this.deps
      .ask(request, runId)
      .catch((): ApprovalOutcome => 'unavailable')
      .then((outcome) => {
        this.asking.delete(runId)
        const run = this.deps.runOf(runId)
        if (outcome === 'approved' && run && run.status !== 'finished') this.deps.update({ ...run, relayApproved: true })
        return outcome
      })
    this.asking.set(runId, asked)
    return asked
  }

  private async relay(target: RelayTarget): Promise<void> {
    const task = this.taskOf(target)
    const to = this.nextAgent(target)
    if (!task) return
    if (!to) return void this.note(target, { why: 'limit', relay: 'no_agent' })
    const model = await this.deps.modelFor(to, task)
    // 묻고 모델을 정하는 사이에 멈춰지거나 다시 일했을 수 있으니, 닫기 바로 전에 화면을 한 번 더 본다.
    const block = await this.readBlock(target)
    if (block === 'unreadable') return void this.note(target, { why: 'limit', relay: 'failed' })
    if (block !== 'limit') return
    const text = t('{0} {1} · {2}가 이어받았어요 ({3} 사용량 한도).', task.id, task.title, AGENT_LABEL[to], AGENT_LABEL[task.agent])
    const swapped = model.ok ? this.deps.swap(target, to, model.data, { tone: 'info', text }) : model
    if (!swapped.ok) this.note(target, { why: 'limit', relay: 'failed' })
  }
}
