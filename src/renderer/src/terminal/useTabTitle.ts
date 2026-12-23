// 탭에 보일 이름 (Claude·Codex가 정한 터미널 이름이 있으면 그것). 화면 부품과 알림이 함께 쓴다.
import { useSyncExternalStore } from 'react'
import type { TerminalTab } from '../../../shared/workspace'
import { existingSession } from './sessionRegistry'
import { pickTabTitle } from './terminalTitle'

const subscribeNothing = (): (() => void) => () => {}

/** 지금 탭에 보일 이름 (알림·받아쓰기처럼 화면을 다시 그리지 않는 곳에서) */
export function currentTabTitle(tab: TerminalTab): string {
  return pickTabTitle(tab, existingSession(tab.id)?.getSnapshot().autoTitle ?? null)
}

/** 탭에 보일 이름. 터미널 이름이 실제로 바뀔 때만 다시 그린다. (작업 중·멈춤이 바뀔 때는 그리지 않는다) */
export function useTabTitle(tab: TerminalTab): string {
  const session = existingSession(tab.id)
  const autoTitle = useSyncExternalStore(session?.subscribe ?? subscribeNothing, () => session?.getSnapshot().autoTitle ?? null)
  return pickTabTitle(tab, autoTitle)
}
