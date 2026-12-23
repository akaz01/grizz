// 일꾼 탭 지켜보기 규칙: 화면이 알려 준 상태(일하는 중·멈춤·허락 기다림)로
// 지휘자에게 알릴 일(사람이 필요함, 오래 멈춤)을 정한다. 순수 함수라 앱 없이 시험할 수 있다.

/** 화면이 알려 주는 탭 상태 */
export interface TabSignal {
  /** 셸이 돌고 있는지 */
  isRunning: boolean
  /** 출력이 계속 나오는 중인지 */
  activity: 'busy' | 'quiet'
  /** 화면 마지막 줄에 허락·선택을 묻는 문구가 있는지 */
  isAwaitingApproval: boolean
  /** held: 사용자가 글을 쓰는 중이거나 멈춰 두었다 · sent: 사용자가 새로 시켰다 (지휘자 깨우기에만 쓴다) */
  userTurn?: 'held' | 'sent' | null
}

export interface WatchState {
  signal: TabSignal
  /** 조용해진 때 (일하는 중이면 null) */
  quietSince: number | null
  /** 이번 멈춤에 대해 이미 "오래 멈춤"을 알렸는지 */
  hasReportedStall: boolean
  /** 이번 멈춤에 화면을 이미 한 번 읽어 봤는지 (한도·로그인 문제인지) */
  hasLooked: boolean
}

export type WatchEvent = 'needs_user' | 'stalled'

/** 보고 없이 이만큼 조용하면 "오래 멈춤"으로 지휘자에게 알린다. */
export const STALL_AFTER_MS = 60_000
/** 이만큼 조용하면 왜 멈췄는지 화면을 한 번 읽어 본다. ("오래 멈춤"보다 먼저) */
export const LOOK_AFTER_MS = 20_000

export function initialWatch(signal: TabSignal, now: number): WatchState {
  return { signal, quietSince: signal.activity === 'quiet' ? now : null, hasReportedStall: false, hasLooked: false }
}

/** 새 상태를 받았을 때. 허락을 기다리기 시작하면 needs_user를 알린다. */
export function onSignal(
  previous: WatchState | undefined,
  signal: TabSignal,
  now: number
): { state: WatchState; event: WatchEvent | null } {
  if (!previous) {
    return { state: initialWatch(signal, now), event: signal.isAwaitingApproval ? 'needs_user' : null }
  }
  const becameQuiet = previous.signal.activity === 'busy' && signal.activity === 'quiet'
  const isBusy = signal.activity === 'busy'
  const state: WatchState = {
    signal,
    quietSince: isBusy ? null : becameQuiet || previous.quietSince === null ? now : previous.quietSince,
    // 다시 일하기 시작하면 다음 멈춤 때 또 알릴 수 있다.
    hasReportedStall: isBusy ? false : previous.hasReportedStall,
    hasLooked: isBusy ? false : previous.hasLooked
  }
  const startedWaiting = signal.isAwaitingApproval && !previous.signal.isAwaitingApproval
  return { state, event: startedWaiting ? 'needs_user' : null }
}

/** 주기적으로 확인: 허락을 기다리는 게 아닌데 오래 조용하면 한 번만 stalled를 알린다. */
export function checkStall(state: WatchState, now: number): { state: WatchState; event: WatchEvent | null } {
  const { signal, quietSince, hasReportedStall } = state
  if (!signal.isRunning || signal.activity !== 'quiet' || signal.isAwaitingApproval || hasReportedStall) {
    return { state, event: null }
  }
  if (quietSince === null || now - quietSince < STALL_AFTER_MS) return { state, event: null }
  return { state: { ...state, hasReportedStall: true }, event: 'stalled' }
}

/** 주기적으로 확인: 멈출 때마다 한 번만, 화면을 읽어 볼 때가 됐는지. (한도에 걸리면 고르기 메뉴가 뜨기도 하므로 허락을 기다릴 때도 본다) */
export function checkLook(state: WatchState, now: number): { state: WatchState; isDue: boolean } {
  const { signal, quietSince, hasLooked } = state
  const isDue = signal.isRunning && !hasLooked && quietSince !== null && now - quietSince >= LOOK_AFTER_MS
  return isDue ? { state: { ...state, hasLooked: true }, isDue } : { state, isDue }
}

/** 지휘자가 일꾼에게 글을 보내도 되는지: 셸이 돌고, 조용하고, 허락을 기다리지 않을 때만. */
export function canSendTo(state: WatchState | undefined): { ok: true } | { ok: false; error: string } {
  if (!state || !state.signal.isRunning) return { ok: false, error: 'the worker is not running' }
  if (state.signal.isAwaitingApproval) {
    return { ok: false, error: 'the worker is waiting for the user to approve something; only the user can answer that' }
  }
  if (state.signal.activity !== 'quiet') return { ok: false, error: 'the worker is busy; wait until it is idle' }
  return { ok: true }
}
