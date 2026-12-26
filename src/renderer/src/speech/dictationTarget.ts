// 받아쓰기 대상: F2를 누른 순간의 탭을 기억해 두고, 받아쓴 글을 넣을 때 그 탭으로 돌아간다.
// (말하는 사이 다른 탭으로 옮겨도 말할 때 고른 탭으로 간다)
// - 누를 때 키보드 커서가 오른쪽 Orchestrator 입력칸에 있으면 → 그 지휘 탭
// - 아니면 → 아래 입력창이 향하는 터미널 (탭 보기는 가운데 탭, 격자는 고른 칸, 또는 PowerShell)
// 넣을 칸(Orchestrator 입력칸 / 아래 입력창)은 넣는 순간 그 탭을 어떻게 보고 있는지로 정한다.
// (녹음 중 지휘 탭을 채팅 ↔ 터미널 보기로 바꿔도 글이 사라지거나 다른 터미널로 가지 않게)
import { GLOBAL_SHELL_ID } from '../../../shared/ipc'
import { globalShellName } from '../../../shared/settings'
import type { TerminalTab } from '../../../shared/workspace'
import { useChat } from '../state/chatStore'
import type { DictationPlace } from '../state/inputBridge'
import { centerTabOf, isChatTab } from '../state/layout'
import { openTab } from '../state/openTab'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { currentTabTitle } from '../terminal/useTabTitle'

export interface DictationTarget {
  kind: 'terminal' | 'orchestrator'
  tabId: string
  /** 말풍선에 보여 줄 이름 ("shop › Claude", "PowerShell", "Orchestrator") */
  label: string
}

/** 돌아간 결과: 'same' 이미 그곳 · 'moved' 화면을 바꿨다(입력칸이 새로 그려질 때까지 조금 걸림) · 'gone' 탭이 닫혔다 */
export interface Arrival {
  where: 'same' | 'moved' | 'gone'
  place: DictationPlace
}

/** Orchestrator 입력 영역이 어느 지휘 탭의 것인지 적어 두는 속성 (Composer가 단다) */
export const CHAT_TAB_ATTRIBUTE = 'data-chat-tab'

const TERMINAL: DictationPlace = { kind: 'terminal' }

function focusedOrchestrator(): DictationTarget | null {
  const focused = document.activeElement
  const area = focused instanceof HTMLElement ? focused.closest(`[${CHAT_TAB_ATTRIBUTE}]`) : null
  const tabId = area?.getAttribute(CHAT_TAB_ATTRIBUTE)
  return tabId ? { kind: 'orchestrator', tabId, label: 'Orchestrator' } : null
}

function terminalTarget(): DictationTarget | null {
  if (useUi.getState().isGlobalShellActive) return { kind: 'terminal', tabId: GLOBAL_SHELL_ID, label: globalShellName() }
  const workspace = useWorkspace.getState().workspace
  const tab = centerTabOf(workspace, useChat.getState().views)
  if (!tab) return null
  const project = workspace?.projects.find((candidate) => candidate.id === tab.projectId)?.name
  return { kind: 'terminal', tabId: tab.id, label: project ? `${project} › ${currentTabTitle(tab)}` : currentTabTitle(tab) }
}

/** 지금 받아쓴 글이 갈 곳 */
export function currentTarget(): DictationTarget | null {
  return focusedOrchestrator() ?? terminalTarget()
}

/** 오른쪽 Orchestrator 패널에 그 지휘 탭을 보이게 한다. 보던 가운데 탭은 그대로 둔다. (프로젝트가 다르면 프로젝트만 바꾼다) */
function showOrchestrator(tab: TerminalTab): 'same' | 'moved' {
  if (document.querySelector(`[${CHAT_TAB_ATTRIBUTE}="${CSS.escape(tab.id)}"]`)) return 'same'
  const { workspace, run } = useWorkspace.getState()
  if (workspace?.activeProjectId !== tab.projectId) void run({ type: 'setActive', projectId: tab.projectId, tabId: null })
  useUi.getState().setOrchPanelOpen(true)
  return 'moved'
}

/** 기억해 둔 탭으로 돌아가고, 그 탭을 지금 보는 방식에 맞는 입력칸을 알려 준다. */
export function returnTo(target: DictationTarget): Arrival {
  const place: DictationPlace = { kind: 'terminal', tabId: target.tabId }
  if (target.tabId === GLOBAL_SHELL_ID) {
    if (useUi.getState().isGlobalShellActive) return { where: 'same', place }
    useUi.getState().showGlobalShell()
    return { where: 'moved', place }
  }
  const tab = useWorkspace.getState().workspace?.tabs.find((candidate) => candidate.id === target.tabId)
  if (!tab) return { where: 'gone', place: TERMINAL }
  // 채팅으로 보는 지휘 탭이면 Orchestrator 입력칸으로
  if (isChatTab(tab, useChat.getState().views)) return { where: showOrchestrator(tab), place: { kind: 'orchestrator', tabId: tab.id } }
  // 터미널로 보는 탭이면 아래 입력창으로 (그 탭을 가운데에 보이게 한다)
  if (terminalTarget()?.tabId === tab.id) return { where: 'same', place }
  openTab(tab)
  return { where: 'moved', place }
}
