import { useSyncExternalStore } from 'react'
import type { Attention } from './attention'
import type { SessionSnapshot, TerminalSession } from './terminalSession'
import type { TextKey } from '../../../shared/i18n'

const NO_SESSION: SessionSnapshot = {
  status: 'idle',
  message: null,
  activity: 'quiet',
  attention: 'none',
  isAwaitingApproval: false,
  lastWork: null,
  autoTitle: null,
  userTurn: null
}
const subscribeNothing = (): (() => void) => () => {}
const readNoSession = (): SessionSnapshot => NO_SESSION

/** 터미널의 상태(시작 중·실행 중·종료됨)가 바뀌면 화면을 다시 그린다. */
export function useSessionSnapshot(session: TerminalSession | null | undefined): SessionSnapshot {
  return useSyncExternalStore(session?.subscribe ?? subscribeNothing, session?.getSnapshot ?? readNoSession)
}
export const ATTENTION_LABEL: Record<Exclude<Attention, 'none'>, TextKey> = {
  done: '안 보는 사이 작업이 끝났어요',
  approval: '허락을 기다리고 있어요'
}

export const STATUS_LABEL: Record<SessionSnapshot['status'], TextKey> = {
  idle: '대기',
  starting: '시작하는 중',
  running: '실행 중',
  exited: '종료됨',
  error: '오류'
}
