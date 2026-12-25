// 확인 질문(일꾼 허용·탭 맡기기·명령 실행·일꾼 수 늘리기)을 앱 전체에서 한 줄로 세운다. (모든 지휘·프로젝트 공통)
// 화면에는 한 번에 하나만 보낸다: 막대가 바뀌는 순간의 클릭이 다음 질문에 답하지 않게.
// 답 시간은 질문을 실제로 화면에 보낸 때부터 센다. 줄에서 너무 오래 기다린 질문은 "시간 초과"로 끝낸다.
import type { ApprovalPrompt, ApprovalReply, CommandApprovalPrompt, LimitApprovalPrompt, RelayApprovalPrompt, WorkerApprovalPrompt } from '../../shared/ipc'

/** 화면에 띄울 질문 (번호는 줄이 붙인다) */
export type ApprovalRequest =
  | Omit<WorkerApprovalPrompt, 'requestId'>
  | Omit<CommandApprovalPrompt, 'requestId'>
  | Omit<LimitApprovalPrompt, 'requestId'>
  | Omit<RelayApprovalPrompt, 'requestId'>

/**
 * 질문의 끝: 사용자가 [허용·실행](approved)·[거절](declined)을 눌렀거나,
 * 답이 없었거나(timeout), 화면에 보낼 수 없었거나(unavailable), 지휘가 끝나 거뒀다(cancelled).
 * 사용자가 실제로 누른 것은 approved·declined 뿐이다.
 */
export type ApprovalOutcome = 'approved' | 'declined' | 'timeout' | 'unavailable' | 'cancelled'
/** approved-always: 까닭이 있는 명령에 "이 대화 동안 허용"을 눌렀다 */
export type ApprovalAnswer = ApprovalOutcome | 'approved-always'

export interface ApprovalQueueDeps {
  /** 화면에 보낸다. 창이 없어 보내지 못하면 false */
  show(prompt: ApprovalPrompt): boolean
  /** 화면에 보낸 질문을 거둔다 (시간 초과·취소) */
  withdraw(requestId: string): void
  newId(): string
  /** 화면에 보낸 뒤 답을 기다리는 시간 */
  answerTimeoutMs: number
  /** 줄에서 화면에 오르기를 기다리는 최대 시간 */
  queueTimeoutMs: number
}

interface Entry {
  prompt: ApprovalPrompt
  /** 같은 지휘의 질문끼리 묶는 이름 (지휘가 끝나면 함께 거둔다) */
  group: string | undefined
  resolve(outcome: ApprovalAnswer): void
  queueTimer: ReturnType<typeof setTimeout>
}

export class ApprovalQueue {
  private waiting: readonly Entry[] = []
  private current: { entry: Entry; timer: ReturnType<typeof setTimeout> } | null = null

  constructor(private readonly deps: ApprovalQueueDeps) {}

  ask(request: ApprovalRequest, group?: string): Promise<ApprovalAnswer> {
    return new Promise((resolve) => {
      const prompt = { ...request, requestId: this.deps.newId() } as ApprovalPrompt
      const entry: Entry = {
        prompt,
        group,
        resolve,
        queueTimer: setTimeout(() => this.dropWaiting((candidate) => candidate === entry, 'timeout'), this.deps.queueTimeoutMs)
      }
      this.waiting = [...this.waiting, entry]
      this.showNext()
    })
  }

  /** 사용자의 답. 지금 화면에 있는 질문에만 받는다. */
  answer(requestId: string, reply: ApprovalReply): void {
    const prompt = this.current?.entry.prompt
    if (prompt?.requestId !== requestId) return
    const isAlways = reply === 'always' && prompt.kind === 'command' && prompt.concern !== undefined
    this.finishCurrent(isAlways ? 'approved-always' : reply ? 'approved' : 'declined', false)
  }

  /** 그 지휘의 질문을 모두 거둔다. (줄에서 기다리던 것도, 화면에 있는 것도) */
  cancelGroup(group: string): void {
    this.dropWaiting((entry) => entry.group === group, 'cancelled')
    if (this.current?.entry.group === group) this.finishCurrent('cancelled', true)
  }

  /** 지금 화면에 있어야 하는 질문 (화면을 새로 고친 뒤 다시 보여 주려고) */
  currentPrompt(): ApprovalPrompt | null {
    return this.current?.entry.prompt ?? null
  }

  private dropWaiting(matches: (entry: Entry) => boolean, outcome: ApprovalOutcome): void {
    const dropped = this.waiting.filter(matches)
    if (dropped.length === 0) return
    this.waiting = this.waiting.filter((entry) => !matches(entry))
    for (const entry of dropped) {
      clearTimeout(entry.queueTimer)
      entry.resolve(outcome)
    }
  }

  private finishCurrent(outcome: ApprovalAnswer, shouldWithdraw: boolean): void {
    const shown = this.current
    if (!shown) return
    clearTimeout(shown.timer)
    this.current = null
    if (shouldWithdraw) this.tryWithdraw(shown.entry.prompt.requestId)
    shown.entry.resolve(outcome)
    this.showNext()
  }

  /** 화면에 보낸다. 보내다 오류가 나도 그 질문만 "보낼 수 없음"으로 끝내고 다음 질문으로 간다. */
  private tryShow(prompt: ApprovalPrompt): boolean {
    try {
      return this.deps.show(prompt)
    } catch {
      return false
    }
  }

  private tryWithdraw(requestId: string): void {
    try {
      this.deps.withdraw(requestId)
    } catch {
      // 화면이 이미 사라졌으면 거둘 것도 없다.
    }
  }

  private showNext(): void {
    while (!this.current && this.waiting.length > 0) {
      const [entry, ...rest] = this.waiting
      this.waiting = rest
      clearTimeout(entry.queueTimer)
      if (!this.tryShow(entry.prompt)) {
        entry.resolve('unavailable')
        continue
      }
      // 답 시간은 화면에 보낸 지금부터 센다. 시간이 다 되면 화면의 질문도 거둔다.
      const timer = setTimeout(() => this.finishCurrent('timeout', true), this.deps.answerTimeoutMs)
      this.current = { entry, timer }
    }
  }
}
