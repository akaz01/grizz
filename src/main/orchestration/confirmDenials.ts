// 확인 막대의 거절 기록: 지휘마다 사용자가 [거절]했거나 답하지 않은 때와 종류별 연속 거절 수를 기억한다.
// 거절 뒤에 질문 종류를 바꿔 가며(터미널 명령 ↔ 일꾼 한도) 다시 묻지 못하게, 막는 시간은 종류와 상관없이 함께 센다.
import type { Result } from '../../shared/ipc'
import type { ApprovalOutcome } from './approvalQueue'

/** 확인 질문의 종류: 보조 터미널 명령(term-open·term-restart), 일꾼 한도 늘리기(worker-limit) */
export type ConfirmKind = 'terminal' | 'limit'

/** 거절·시간 초과 뒤 그 지휘의 모든 새 확인 요청을 막는 시간 */
export const DENIAL_COOLDOWN_MS = 60_000
/** 같은 종류를 연속으로 이만큼 거절하면 더 세게 막는다. (대화로 사용자에게 먼저 묻게) */
export const DENIAL_STREAK = 3
/** 터미널 명령을 연속 3번 거절하면 막는 시간 (일꾼 한도는 그 지휘가 끝날 때까지 막는다) */
export const TERMINAL_STREAK_COOLDOWN_MS = 120_000

export interface DenialRecord {
  /** 마지막으로 거절했거나 답이 없던 때 (종류 상관없이) */
  lastAt: number
  /** 종류마다 사용자가 [거절]을 누른 연속 횟수 (그 종류에서 [실행·허용]을 누르면 0. 시간 초과는 세지 않는다) */
  streaks: Readonly<Record<ConfirmKind, number>>
}

const NO_STREAKS: Readonly<Record<ConfirmKind, number>> = { terminal: 0, limit: 0 }

const refuse = (error: string): Result<null> => ({ ok: false, error })

/**
 * 새 확인 요청을 해도 되는지.
 * - 일꾼 한도를 연속 3번 거절했으면 그 지휘가 끝날 때까지 worker-limit을 막는다.
 * - 터미널 명령을 연속 3번 거절했으면 120초 동안 term-open·term-restart를 막는다.
 * - 어떤 종류든 거절·시간 초과 뒤 60초는 모든 새 요청을 막는다. (글자·숫자·종류를 바꿔도)
 */
export function checkConfirm(record: DenialRecord | undefined, kind: ConfirmKind, now: number): Result<null> {
  if (!record) return { ok: true, data: null }
  const elapsed = now - record.lastAt
  const streak = record.streaks[kind]
  if (kind === 'limit' && streak >= DENIAL_STREAK) {
    return refuse(
      `the user declined raising the worker limit ${streak} times in a row in this run. Do not run worker-limit again in this run; ask the user in the conversation what they want`
    )
  }
  if (kind === 'terminal' && streak >= DENIAL_STREAK && elapsed < TERMINAL_STREAK_COOLDOWN_MS) {
    const seconds = Math.ceil((TERMINAL_STREAK_COOLDOWN_MS - elapsed) / 1000)
    return refuse(
      `the user declined ${streak} terminal commands in a row. Stop asking with term-open and term-restart: ask the user in the conversation what they want. They stay blocked for ${seconds} more seconds`
    )
  }
  if (elapsed < DENIAL_COOLDOWN_MS) {
    return refuse(
      'a Grizz question (a terminal command or the worker limit) was declined or not answered less than a minute ago; every new term-open, term-restart and worker-limit is refused for 1 minute. Do not ask again with a reworded or different request; ask the user what they want'
    )
  }
  return { ok: true, data: null }
}

/**
 * 답을 기록한다. [거절]이면 막는 시간을 새로 세고 그 종류의 연속 횟수를 늘린다. 시간 초과면 막는 시간만 다시 센다.
 * [실행·허용]이면 그 종류의 연속 횟수만 0으로 (다른 거절로 막는 시간은 그대로). 남길 것이 없으면 undefined.
 * 보낼 수 없었거나(창 없음) 지휘가 끝나 거둔 것은 사용자의 답이 아니므로 그대로 둔다.
 */
export function noteConfirm(
  record: DenialRecord | undefined,
  kind: ConfirmKind,
  outcome: ApprovalOutcome,
  now: number
): DenialRecord | undefined {
  const streaks = record?.streaks ?? NO_STREAKS
  if (outcome === 'declined') return { lastAt: now, streaks: { ...streaks, [kind]: streaks[kind] + 1 } }
  if (outcome === 'timeout') return { lastAt: now, streaks }
  if (outcome !== 'approved' || !record) return record
  const next = { ...streaks, [kind]: 0 }
  const isQuiet = next.terminal === 0 && next.limit === 0 && now - record.lastAt >= DENIAL_COOLDOWN_MS
  return isQuiet ? undefined : { lastAt: record.lastAt, streaks: next }
}

/** 지휘마다 거절 기록을 들고 있는 곳 (보조 터미널과 일꾼 한도가 함께 쓴다) */
export class ConfirmDenials {
  private readonly records = new Map<string, DenialRecord>()

  constructor(private readonly now: () => number) {}

  check(runId: string, kind: ConfirmKind): Result<null> {
    return checkConfirm(this.records.get(runId), kind, this.now())
  }

  note(runId: string, kind: ConfirmKind, outcome: ApprovalOutcome): void {
    const next = noteConfirm(this.records.get(runId), kind, outcome, this.now())
    if (next) this.records.set(runId, next)
    else this.records.delete(runId)
  }

  /** 지휘가 끝났을 때 그 지휘의 기록을 지운다. */
  endRun(runId: string): void {
    this.records.delete(runId)
  }
}
