// 격자 보기의 칸 배치 계산 (화면과 무관한 계산이라 테스트하기 쉽다)
import type { TerminalTab, WorkspaceState } from '../../../shared/workspace'
import { isChatTab, navigableStripTabs, type ChatViews } from './layout'

export type GridScope = 'project' | 'all'

/** 한 쪽(페이지)에 보여 줄 최대 칸 수. 너무 많으면 칸이 작아지고 느려진다. */
export const GRID_PAGE_SIZE = 16

/** 터미널 수에 맞는 열 수: 1→1, 2~4→2, 5~9→3, 10~16→4 */
export function gridColumns(count: number): number {
  if (count <= 1) return 1
  if (count <= 4) return 2
  if (count <= 9) return 3
  return 4
}

/** 칸 하나의 자리 (줄·세로줄은 1부터, span은 차지하는 단위 칸 수) */
export interface GridSpot {
  row: number
  column: number
  span: number
}

export interface GridPlan {
  /** 격자의 세로줄(단위 칸) 수. 칸 하나는 이 단위 칸 여러 개를 차지한다. */
  units: number
  /** 줄마다 칸 수 (위에서부터) */
  rows: number[]
  /** 칸마다 놓일 자리 (탭 순서대로) */
  spots: GridSpot[]
}

/** 이 수까지는 위아래 두 줄로 두고, 새 터미널이 윗줄·아랫줄을 번갈아 좌우로 나눈다. */
const TWO_ROW_MAX = 4

/** 탭이 놓일 줄: 4개까지는 번갈아(1·3번째는 위, 2·4번째는 아래), 그 뒤로는 윗줄부터 차례로 */
function rowOrder(count: number, rows: readonly number[]): number[] {
  if (count <= TWO_ROW_MAX) return Array.from({ length: count }, (_, index) => index % rows.length)
  return rows.flatMap((size, row) => Array.from({ length: size }, () => row))
}

/**
 * 빈 칸 없이 나누기: 터미널을 줄마다 고르게 나누고, 칸이 적은 줄은 칸을 넓혀 줄을 꽉 채운다.
 * 2개 → 위·아래, 3개 → 위쪽을 좌우로, 4개 → 아래쪽도 좌우로 (먼저 연 터미널은 자기 줄을 지킨다), 5개 → 3·2, 7개 → 3·2·2
 * 모든 칸이 한 격자 안의 형제라서 터미널 수가 바뀌어도 화면을 다시 만들지 않는다.
 */
export function gridPlan(count: number): GridPlan {
  if (count <= 0) return { units: 1, rows: [], spots: [] }
  const rowCount = count === 2 ? 2 : Math.ceil(count / gridColumns(count))
  const base = Math.floor(count / rowCount)
  const extra = count % rowCount
  const rows = Array.from({ length: rowCount }, (_, index) => (index < extra ? base + 1 : base))
  // 줄마다 칸 수가 base 또는 base+1 이므로, 둘의 곱이면 어느 줄이든 나누어 떨어진다.
  const units = extra === 0 ? base : base * (base + 1)
  const order = rowOrder(count, rows)
  const spots = order.map((row, index): GridSpot => {
    const span = units / rows[row]
    const before = order.slice(0, index).filter((other) => other === row).length
    return { row: row + 1, column: before * span + 1, span }
  })
  return { units, rows, spots }
}

/** 격자에 보여 줄 탭: 이 프로젝트만, 또는 왼쪽 목록 순서대로 모든 프로젝트 (지휘 채팅은 오른쪽 지휘석에 있으니 뺀다) */
export function gridTabs(workspace: WorkspaceState | null, scope: GridScope, views: ChatViews = {}): TerminalTab[] {
  if (!workspace) return []
  const shown = (tab: TerminalTab): boolean => !isChatTab(tab, views)
  if (scope === 'project') return workspace.tabs.filter((tab) => tab.projectId === workspace.activeProjectId && shown(tab))
  return workspace.projects.flatMap((project) => workspace.tabs.filter((tab) => tab.projectId === project.id && shown(tab)))
}

/**
 * Ctrl+숫자·Ctrl+Tab으로 오갈 탭 (왼쪽 목록의 번호도 이것으로 매긴다):
 * 전체 격자 보기에서는 화면의 칸 순서(모든 프로젝트), 아니면 탭 막대에 보이는 순서.
 */
export function shortcutTargetTabs(workspace: WorkspaceState, isAllGrid: boolean, views: ChatViews = {}): TerminalTab[] {
  return isAllGrid ? gridTabs(workspace, 'all', views) : navigableStripTabs(workspace, views)
}

export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / GRID_PAGE_SIZE))
}

export function pageSlice<T>(items: T[], page: number): T[] {
  return items.slice(page * GRID_PAGE_SIZE, (page + 1) * GRID_PAGE_SIZE)
}

export function pageOfTab(tabs: { id: string }[], tabId: string): number | null {
  const index = tabs.findIndex((tab) => tab.id === tabId)
  return index < 0 ? null : Math.floor(index / GRID_PAGE_SIZE)
}
