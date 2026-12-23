// 화면 배치 규칙: 무엇을 탭 막대·가운데·오른쪽 지휘석에 둘지. (화면과 무관한 계산이라 테스트하기 쉽다)
//  - 지휘 채팅(Claude 지휘자)은 탭이 아니라 오른쪽 지휘석에 늘 보인다.
//  - 일꾼 탭은 탭 막대에서 "일꾼" 칩 하나로 묶고, 보고 있을 때만 탭으로 잠깐 보인다.
import type { TerminalTab, WorkspaceState } from '../../../shared/workspace'

export type ChatViewMode = 'chat' | 'terminal'
export type ChatViews = Record<string, ChatViewMode>

type TabLike = Pick<TerminalTab, 'id' | 'role' | 'kind' | 'isAdopted'>

/** 이 탭을 채팅창(지휘석)으로 보여 줄지 (Claude 지휘자만. 사용자가 터미널 보기로 바꾸면 터미널 탭) */
export function isChatTab(tab: TabLike | null | undefined, views: ChatViews): boolean {
  return !!tab && tab.role === 'orchestrator' && tab.kind === 'claude' && views[tab.id] !== 'terminal'
}

/** 탭 막대에 보일 탭: 지휘 채팅은 빼고, 일꾼은 지금 보고 있는 것만. (사용자가 맡긴 탭은 원래 자기 탭이라 그대로 보인다) */
export function stripTabs<T extends TabLike>(tabs: readonly T[], views: ChatViews, activeTabId: string | null): T[] {
  return tabs.filter((tab) => !isChatTab(tab, views) && (tab.role !== 'worker' || tab.isAdopted || tab.id === activeTabId))
}

/** 이 프로젝트의 지휘 채팅 탭 (지휘석에 보일 것). 여럿이면 마지막에 연 것 */
export function chatTabOf(workspace: WorkspaceState | null, projectId: string | null, views: ChatViews): TerminalTab | null {
  if (!workspace || !projectId) return null
  const chats = workspace.tabs.filter((tab) => tab.projectId === projectId && isChatTab(tab, views))
  return chats.at(-1) ?? null
}

/**
 * 프로젝트 수가 바뀔 때 왼쪽 패널을 어떻게 할지. (null = 아직 불러오기 전)
 * 없으면 접고(첫 화면은 가운데 환영 화면만), 0개에서 처음 생기면 편다. 그 밖엔 사용자가 접거나 편 대로 둔다.
 */
export function sidebarOnProjectCount(previous: number | null, current: number | null): 'open' | 'close' | null {
  if (current === null) return null
  if (current === 0) return previous === 0 ? null : 'close'
  return previous === 0 ? 'open' : null
}

/** 위쪽 줄 Orchestrator 단추를 눌렀을 때 할 일 */
export type OrchestratorEntry = { kind: 'panel'; tab: TerminalTab } | { kind: 'tab'; tab: TerminalTab } | { kind: 'start' }

/** 채팅 지휘자면 지휘석을 펴고, 터미널로 보는 지휘자(Codex 포함)면 그 탭으로 가고, 없으면 새로 시작한다. */
export function orchestratorEntryOf(workspace: WorkspaceState | null, projectId: string | null, views: ChatViews): OrchestratorEntry {
  const chat = chatTabOf(workspace, projectId, views)
  if (chat) return { kind: 'panel', tab: chat }
  const other = workspace?.tabs.filter((tab) => tab.projectId === projectId && tab.role === 'orchestrator').at(-1)
  return other ? { kind: 'tab', tab: other } : { kind: 'start' }
}

/** 가운데에 보일 탭: 보고 있는 탭. 그것이 지휘 채팅이면(지휘석에 있으니) 탭 막대의 첫 탭 */
export function centerTabOf(workspace: WorkspaceState | null, views: ChatViews): TerminalTab | null {
  const projectId = workspace?.activeProjectId
  if (!workspace || !projectId) return null
  const activeId = workspace.activeTabIds[projectId] ?? null
  const active = workspace.tabs.find((tab) => tab.id === activeId) ?? null
  if (active && !isChatTab(active, views)) return active
  const own = workspace.tabs.filter((tab) => tab.projectId === projectId)
  return stripTabs(own, views, null)[0] ?? null
}

/** 단축키(Ctrl+숫자·Ctrl+Tab)로 오갈 탭: 탭 막대에 보이는 순서 그대로 */
export function navigableStripTabs(workspace: WorkspaceState, views: ChatViews): TerminalTab[] {
  const projectId = workspace.activeProjectId
  const own = workspace.tabs.filter((tab) => tab.projectId === projectId)
  const center = centerTabOf(workspace, views)
  return stripTabs(own, views, center?.id ?? null)
}
