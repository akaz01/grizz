// 자동 업데이트 상태 (메인이 알려 준다)
import { useState } from 'react'
import { create } from 'zustand'
import type { UpdateState } from '../../../shared/update'
import { existingGlobalShell, existingSession } from '../terminal/sessionRegistry'
import { chatIndicatorOf, useChat } from './chatStore'
import { isChatTab } from './layout'
import { useWorkspace } from './workspaceStore'

/** 다시 묻는 말이 뜬 바로 뒤의 누름은 더블클릭으로 보고 넘긴다. */
const DOUBLE_CLICK_GUARD_MS = 300

export const useUpdate = create<{ update: UpdateState | null }>(() => ({ update: null }))

/** 앱이 켜질 때 한 번: 지금 상태를 받고, 바뀌면 따라 바꾼다. 돌려준 함수를 부르면 그만 듣는다. */
export function followUpdates(): () => void {
  const stop = window.multiterm.updates.onChanged((update) => useUpdate.setState({ update }))
  void window.multiterm.updates.get().then((update) => {
    if (update && !useUpdate.getState().update) useUpdate.setState({ update })
  })
  return stop
}

/**
 * 다시 켜면 꺼질 터미널(맨 앞의 PowerShell, 채팅으로 보는 지휘자 포함)이 있는지.
 * 일하는 중인지까지는 가리지 않는다: 글자를 내지 않고 도는 빌드나 서버는 쉬는 것처럼 보인다.
 */
function hasOpenTerminal(): boolean {
  const { views, chats } = useChat.getState()
  const isOn = (status: string | undefined): boolean => status === 'running' || status === 'starting'
  if (isOn(existingGlobalShell()?.getSnapshot().status)) return true
  return (useWorkspace.getState().workspace?.tabs ?? []).some((tab) =>
    isOn(isChatTab(tab, views) ? chatIndicatorOf(chats[tab.id]).status : existingSession(tab.id)?.getSnapshot().status)
  )
}

/** 받아 둔 새 버전으로 다시 켜기. 켜 둔 터미널이 있으면 한 번 더 눌러야 한다. */
export function useRestartToUpdate(): { isAsking: boolean; press: () => void; cancel: () => void } {
  const [askedAt, setAskedAt] = useState<number | null>(null)
  return {
    isAsking: askedAt !== null,
    press: () => {
      const now = performance.now()
      if (askedAt === null && hasOpenTerminal()) return setAskedAt(now)
      if (askedAt !== null && now - askedAt < DOUBLE_CLICK_GUARD_MS) return
      setAskedAt(null)
      window.multiterm.updates.install()
    },
    cancel: () => setAskedAt(null)
  }
}
