// 단축키로 옮겨 갈 탭·프로젝트를 찾는다. (화면과 무관한 계산이라 테스트하기 쉽다)
import type { WorkspaceState } from '../../../shared/workspace'

/** 옮겨 다닐 탭 목록. 따로 주지 않으면 현재 프로젝트의 탭들 (전체 격자 보기에서는 모든 칸) */
function navigableTabs(workspace: WorkspaceState, tabs?: { id: string }[]): string[] {
  const list = tabs ?? workspace.tabs.filter((tab) => tab.projectId === workspace.activeProjectId)
  return list.map((tab) => tab.id)
}

function currentTabId(workspace: WorkspaceState): string {
  return workspace.activeProjectId ? (workspace.activeTabIds[workspace.activeProjectId] ?? '') : ''
}

/** n번째(0부터) 탭, 또는 마지막 탭 */
export function tabIdAt(workspace: WorkspaceState, index: number | 'last', tabs?: { id: string }[]): string | null {
  const ids = navigableTabs(workspace, tabs)
  return (index === 'last' ? ids[ids.length - 1] : ids[index]) ?? null
}

/** 현재 탭에서 delta만큼 옮긴 탭 (끝에서는 처음으로 돌아간다) */
export function cycledTabId(workspace: WorkspaceState, delta: 1 | -1, tabs?: { id: string }[]): string | null {
  const ids = navigableTabs(workspace, tabs)
  if (ids.length === 0) return null
  const current = ids.indexOf(currentTabId(workspace))
  return ids[(Math.max(current, 0) + delta + ids.length) % ids.length]
}

/** 현재 프로젝트에서 delta만큼 옮긴 프로젝트 */
export function cycledProjectId(workspace: WorkspaceState, delta: 1 | -1): string | null {
  const ids = workspace.projects.map((project) => project.id)
  if (ids.length === 0) return null
  const current = ids.indexOf(workspace.activeProjectId ?? '')
  return ids[(Math.max(current, 0) + delta + ids.length) % ids.length]
}
