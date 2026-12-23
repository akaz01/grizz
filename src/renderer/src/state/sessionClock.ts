// 탭 상태가 언제 바뀌었는지 기억한다. (왼쪽 패널의 "4분째"·"2분 전" 표시용, 앱을 다시 켜면 처음부터)
import { useSyncExternalStore } from 'react'
import type { TabState } from './tabState'

const clock = new Map<string, { state: TabState; since: number }>()

/**
 * 탭의 지금 상태를 알리고, 그 상태가 된 시각을 돌려받는다. (같은 상태가 이어지면 처음 본 시각을 유지)
 * 같은 상태로 여러 번 불러도 결과가 같아서, 화면을 그리는 중에 불러도 된다. (두 번 그려도 시각이 바뀌지 않는다)
 */
export function noteState(tabId: string, state: TabState, now: number = Date.now()): number {
  const known = clock.get(tabId)
  if (known && known.state === state) return known.since
  clock.set(tabId, { state, since: now })
  return now
}

export function sinceOf(tabId: string): number | null {
  return clock.get(tabId)?.since ?? null
}

/** 닫힌 탭의 기록을 지운다. */
export function forgetClosed(openTabIds: ReadonlySet<string>): void {
  for (const id of clock.keys()) if (!openTabIds.has(id)) clock.delete(id)
}

// 지난 시간 글자("4분")를 고칠 공용 시계. 시간 글자가 화면에 하나라도 있을 때만 돈다.
const TICK_MS = 30_000
let tick = 0
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null

function subscribeTick(listener: () => void): () => void {
  listeners.add(listener)
  timer ??= setInterval(() => {
    tick += 1
    for (const notify of listeners) notify()
  }, TICK_MS)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer) {
      clearInterval(timer)
      timer = null
    }
  }
}

/** 공용 시계를 따라 다시 그린다. (이 훅을 쓰는 작은 부품만 다시 그려진다) */
export function useTick(): number {
  return useSyncExternalStore(subscribeTick, () => tick)
}
