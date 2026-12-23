// 탭 하나의 상태를 사람이 읽는 말 하나로 줄인다. (왼쪽 패널 · 격자 칸 머리가 함께 쓴다)
// 터미널 탭은 세션 상태로, 채팅으로 보는 지휘자는 채팅 상태로 계산한다. (둘 다 같은 모양의 표시를 준다)
import type { Attention } from '../terminal/attention'
import type { TextKey } from '../../../shared/i18n'

/** 상태 계산에 필요한 것만 (터미널 세션 표시와 채팅 표시가 같은 모양) */
export interface StateSignal {
  status: 'idle' | 'starting' | 'running' | 'exited' | 'error'
  activity: 'busy' | 'quiet'
  attention: Attention
}

/** ask: 허락 필요 · busy: 작업 중 · done: 안 보는 사이 끝남 · ready: 켜져서 기다림 · off: 아직 안 켬 · stopped: 꺼짐 */
export type TabState = 'ask' | 'busy' | 'done' | 'ready' | 'off' | 'stopped'

export function tabStateOf({ status, activity, attention }: StateSignal): TabState {
  if (status === 'idle') return 'off'
  if (status === 'exited' || status === 'error') return 'stopped'
  if (attention === 'approval') return 'ask'
  if (status === 'starting' || activity === 'busy') return 'busy'
  if (attention === 'done') return 'done'
  return 'ready'
}

export const TAB_STATE_LABEL: Record<TabState, TextKey> = {
  ask: '허락 필요',
  busy: '작업 중',
  done: '끝남',
  ready: '대기',
  off: '꺼짐',
  stopped: '멈춤'
}

/** 왼쪽 패널 한 줄 상태줄의 세 숫자 */
export interface StateCounts {
  busy: number
  ask: number
  done: number
}

export function countStates(states: readonly TabState[]): StateCounts {
  const counts: StateCounts = { busy: 0, ask: 0, done: 0 }
  for (const state of states) {
    if (state === 'busy' || state === 'ask' || state === 'done') counts[state]++
  }
  return counts
}

/** 프로젝트 한 줄에 보일 요약: 가장 급한 것 하나 (허락 필요 > 작업 중 > 끝남 > 쉬는 중) */
export function projectStateOf(states: readonly TabState[]): 'ask' | 'busy' | 'done' | 'rest' | 'empty' {
  if (states.length === 0) return 'empty'
  if (states.includes('ask')) return 'ask'
  if (states.includes('busy')) return 'busy'
  if (states.includes('done')) return 'done'
  return 'rest'
}
