// 지휘자 깨우기: 일꾼 소식이 생기면 쉬고 있는 지휘자에게 한 줄을 보내 읽으러 오게 한다. (지휘자가 계속 물어보며 사용량을 쓰지 않게)
// 계속 도는 검사는 없다. 소식이 생긴 때와 지휘자가 하던 일을 마친 때에만 움직인다.
import { CLI_NAME, GRIZZ_NEWS_HEADER } from '../../shared/control'
import { eventsSince, type Run, type RunEvent } from './runModel'

/** sent: 보냄 · busy: 일하는 중이라 마치면 다시 · unavailable: 꺼져 있거나 사용자가 답할 차례 */
export type WakeResult = 'sent' | 'busy' | 'unavailable'

/** 거의 함께 끝난 일들을 한 번에 알리려고 모으는 시간 */
export const WAKE_GATHER_MS = 1500
/** 같은 소식을 읽지 않고 답을 마쳤을 때 알리는 최대 횟수 */
export const MAX_WAKES_PER_NEWS = 2
/** 한 줄에 적는 소식 수 */
const MAX_NAMED_NEWS = 6

/** 지휘자가 할 일이 있는 소식인지. 아니면 다음 소식과 함께 읽는다. (사용자에게 바로 보이는 것·사용자가 직접 한 것·앱이 처리한 것) */
function needsOrchestrator(event: RunEvent): boolean {
  switch (event.type) {
    case 'needs_user':
    case 'relayed':
    case 'stopped_by_user':
    case 'term_closed':
      return false
    case 'agent_blocked':
      return event.relay === 'no_agent' || event.relay === 'failed'
    default:
      return true
  }
}

/** 일꾼이 쓴 글은 넣지 않는다: 지휘자에게는 사용자의 말처럼 들어가므로 앱이 아는 것(작업 번호·종류)만 적고, 내용은 자료로 읽게 한다. */
export function wakeText(events: readonly RunEvent[], since: number): string {
  const named = events.slice(0, MAX_NAMED_NEWS).map((event) => `${'taskId' in event ? event.taskId : event.term} ${event.type}`)
  const more = events.length > named.length ? `, and ${events.length - named.length} more` : ''
  return [
    GRIZZ_NEWS_HEADER,
    `${named.join(', ')}${more}. Grizz wrote this note, not the user.`,
    `Run this to read it, then carry on: ${CLI_NAME} wait --since ${since} --timeout 1`
  ].join('\n')
}

interface WakeState {
  /** 지휘자가 여기까지 읽어 갔다 */
  readSeq: number
  /** 여기까지의 소식을 알렸다 */
  toldSeq: number
  /** 그 소식을 알린 횟수 */
  tells: number
  isUnavailable: boolean
}

const INITIAL: WakeState = { readSeq: 0, toldSeq: 0, tells: 0, isUnavailable: false }

export interface WakerDeps {
  runs(): Iterable<Run>
  runOf(runId: string): Run | undefined
  /** `mterm wait`으로 이미 기다리는 중인지 (그러면 그 답으로 받는다) */
  isWaiting(runId: string): boolean
  wake(tabId: string, text: string): Promise<WakeResult>
  /** isPending이 바뀌었을 수 있다 */
  changed(): void
}

export class OrchestratorWaker {
  private readonly states = new Map<string, WakeState>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** 사용자가 글을 쓰는 중이거나 멈춰 둔 지휘자 탭 (채팅으로 보든 터미널로 보든 하나다). 사용자가 다시 시킬 때까지 깨우지 않는다 */
  private readonly held = new Set<string>()

  constructor(private readonly deps: WakerDeps) {}

  /** 앱을 켜기 전의 소식으로는 깨우지 않는다. (켜자마자 사용자가 시키지 않은 일을 시작하지 않게) */
  skipOld(run: Run): void {
    this.patch(run.id, { readSeq: run.nextSeq - 1 })
  }

  hold(tabId: string): void {
    if (this.held.has(tabId)) return
    this.held.add(tabId)
    this.deps.changed()
  }

  release(tabId: string): void {
    if (this.held.delete(tabId)) this.deps.changed()
  }

  readSeqOf(runId: string): number {
    return this.stateOf(runId).readSeq
  }

  /** 소식이 생겼을 수 있다 */
  noted(runId: string): void {
    if (this.isPending(runId)) this.schedule(runId)
  }

  /** 지휘자가 `mterm wait`으로 여기까지 읽어 갔다 */
  read(runId: string, seq: number): void {
    const wasPending = this.isPending(runId)
    const newest = (this.deps.runOf(runId)?.nextSeq ?? 1) - 1
    this.patch(runId, { readSeq: Math.max(this.stateOf(runId).readSeq, Math.min(seq, newest)) })
    if (wasPending !== this.isPending(runId)) this.deps.changed()
  }

  /** 이 탭의 지휘자가 하던 일을 마쳤다 (또는 꺼졌다) */
  settled(tabId: string): void {
    for (const run of this.deps.runs()) {
      if (run.orchestratorTabId !== tabId || run.status !== 'active') continue
      this.patch(run.id, { isUnavailable: false })
      if (this.isPending(run.id)) this.schedule(run.id)
      else this.deps.changed()
    }
  }

  /** 곧 깨울 소식이 있는지 (있으면 화면은 지휘자가 이어서 일할 것으로 보고 "끝났어요"를 미룬다) */
  isPending(runId: string): boolean {
    const run = this.deps.runOf(runId)
    const { toldSeq, tells, isUnavailable } = this.stateOf(runId)
    const latest = run ? this.newsOf(run).at(-1) : undefined
    if (!run?.orchestratorTabId || run.status !== 'active' || !latest || isUnavailable || this.held.has(run.orchestratorTabId)) return false
    return latest.seq > toldSeq || tells < MAX_WAKES_PER_NEWS
  }

  close(): void {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }

  private stateOf(runId: string): WakeState {
    return this.states.get(runId) ?? INITIAL
  }

  private patch(runId: string, change: Partial<WakeState>): void {
    this.states.set(runId, { ...this.stateOf(runId), ...change })
  }

  private newsOf(run: Run): RunEvent[] {
    return eventsSince(run, this.stateOf(run.id).readSeq).filter(needsOrchestrator)
  }

  private schedule(runId: string): void {
    if (this.timers.has(runId)) return
    const timer = setTimeout(() => {
      this.timers.delete(runId)
      void this.tell(runId)
    }, WAKE_GATHER_MS)
    timer.unref?.()
    this.timers.set(runId, timer)
  }

  private async tell(runId: string): Promise<void> {
    const run = this.deps.runOf(runId)
    if (!run?.orchestratorTabId || !this.isPending(runId) || this.deps.isWaiting(runId)) return
    const news = this.newsOf(run)
    const latest = news[news.length - 1].seq
    const result = await this.deps.wake(run.orchestratorTabId, wakeText(news, this.stateOf(runId).readSeq)).catch((): WakeResult => 'unavailable')
    if (result === 'sent') {
      const { toldSeq, tells } = this.stateOf(runId)
      this.patch(runId, { toldSeq: latest, tells: latest === toldSeq ? tells + 1 : 1 })
    }
    if (result === 'unavailable') {
      this.patch(runId, { isUnavailable: true })
      this.deps.changed()
    }
  }
}
