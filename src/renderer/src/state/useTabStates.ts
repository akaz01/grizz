// 여러 탭의 상태(작업 중·허락 필요·끝남…)를 한꺼번에 지켜본다. (왼쪽 패널용)
import { useCallback, useSyncExternalStore } from 'react'
import type { TerminalTab } from '../../../shared/workspace'
import { existingSession } from '../terminal/sessionRegistry'
import type { SessionSnapshot } from '../terminal/terminalSession'
import { chatIndicatorOf, useChat } from './chatStore'
import { isChatTab } from './layout'
import { tabStateOf, type TabState } from './tabState'

const NOT_STARTED: Pick<SessionSnapshot, 'status' | 'activity' | 'attention'> = { status: 'idle', activity: 'quiet', attention: 'none' }

/**
 * 탭마다의 상태를 탭 순서대로. 채팅으로 보는 지휘자는 채팅 상태로, 나머지는 터미널 상태로 센다.
 * (값이 실제로 바뀔 때만 다시 그리도록 글자 하나로 묶어서 비교한다)
 */
export function useTabStates(tabs: readonly TerminalTab[]): TabState[] {
  const views = useChat((store) => store.views)
  const ids = tabs.map((tab) => tab.id).join(',')

  const subscribe = useCallback(
    (onChange: () => void) => {
      const offs = ids
        .split(',')
        .filter(Boolean)
        .map((id) => existingSession(id)?.subscribe(onChange))
      return () => offs.forEach((off) => off?.())
    },
    [ids]
  )
  const sessionKey = useSyncExternalStore(subscribe, () =>
    tabs.map((tab) => tabStateOf(existingSession(tab.id)?.getSnapshot() ?? NOT_STARTED)).join(',')
  )
  const chatKey = useChat((store) =>
    tabs.map((tab) => (isChatTab(tab, views) ? tabStateOf(chatIndicatorOf(store.chats[tab.id])) : '')).join(',')
  )

  if (tabs.length === 0) return []
  const fromSessions = sessionKey.split(',') as TabState[]
  const fromChats = chatKey.split(',')
  return fromSessions.map((state, index) => (fromChats[index] ? (fromChats[index] as TabState) : state))
}
