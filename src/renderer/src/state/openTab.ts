// 왼쪽 패널·단축키에서 "그 세션으로 가기": 탭을 고르고, 채팅으로 보는 Orchestrator면 오른쪽 패널을 연다.
import type { TerminalTab } from '../../../shared/workspace'
import { chatIndicatorOf, useChat } from './chatStore'
import { isChatTab, orchestratorEntryOf } from './layout'
import { tabStateOf, type TabState } from './tabState'
import { useUi } from './uiStore'
import { useWorkspace } from './workspaceStore'
import { existingSession } from '../terminal/sessionRegistry'

export function openTab(tab: TerminalTab): void {
  // PowerShell 화면은 run이 옮겨 간 뒤에 닫는다. (먼저 닫으면 직전에 보던 탭이 잠깐 나와 켜진다)
  void useWorkspace.getState().run({ type: 'setActive', projectId: tab.projectId, tabId: tab.id })
  if (isChatTab(tab, useChat.getState().views)) useUi.getState().setOrchPanelOpen(true)
}

/**
 * 위쪽 줄 Orchestrator 단추·Ctrl+Shift+O: 이 프로젝트의 지휘자를 보여 준다.
 * 채팅 지휘자면 지휘석을 펴고 입력칸으로, 터미널로 보는 지휘자면 그 탭으로, 없으면 새로 시작한다.
 */
export function showOrchestrator(projectId: string): void {
  const { workspace, run } = useWorkspace.getState()
  const entry = orchestratorEntryOf(workspace, projectId, useChat.getState().views)
  if (entry.kind === 'tab') return openTab(entry.tab)
  useUi.getState().setOrchPanelOpen(true)
  if (entry.kind === 'start') {
    void run({ type: 'startOrchestrator', projectId })
    return
  }
  // 누른 단추가 사라지므로, 키보드 위치를 Orchestrator 입력칸으로 옮긴다.
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer__field')?.focus())
}

/** 화면을 그리지 않고 지금 탭 상태를 읽는다. (단축키처럼 화면 밖에서 쓸 때) */
export function tabStateNow(tab: TerminalTab): TabState {
  const chat = useChat.getState()
  if (isChatTab(tab, chat.views)) return tabStateOf(chatIndicatorOf(chat.chats[tab.id]))
  return tabStateOf(existingSession(tab.id)?.getSnapshot() ?? { status: 'idle', activity: 'quiet', attention: 'none' })
}
