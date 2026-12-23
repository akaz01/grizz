import { describe, expect, it } from 'vitest'
import { GRID_PAGE_SIZE, gridColumns, gridPlan, gridTabs, pageCount, pageOfTab, pageSlice } from '../../src/renderer/src/state/gridLayout'
import type { WorkspaceState } from '../../src/shared/workspace'

const workspace: WorkspaceState = {
  version: 1,
  projects: [
    { id: 'p2', name: 'blog', path: 'C:\\blog' },
    { id: 'p1', name: 'shop', path: 'C:\\shop' }
  ],
  tabs: [
    { id: 's1', projectId: 'p1', title: '터미널 1', kind: 'shell' },
    { id: 'b1', projectId: 'p2', title: 'Claude', kind: 'claude' },
    { id: 's2', projectId: 'p1', title: 'Codex', kind: 'codex' }
  ],
  activeProjectId: 'p1',
  activeTabIds: { p1: 's1' }
}

describe('gridColumns', () => {
  it.each([
    [1, 1],
    [2, 2],
    [3, 2],
    [4, 2],
    [5, 3],
    [6, 3],
    [9, 3],
    [10, 4],
    [16, 4]
  ])('터미널 %i개면 %i열', (count, columns) => {
    expect(gridColumns(count)).toBe(columns)
  })
})

describe('gridTabs', () => {
  it('이 프로젝트만: 현재 프로젝트의 탭', () => {
    expect(gridTabs(workspace, 'project').map((tab) => tab.id)).toEqual(['s1', 's2'])
  })

  it('전체: 왼쪽 목록의 프로젝트 순서대로 모든 탭', () => {
    expect(gridTabs(workspace, 'all').map((tab) => tab.id)).toEqual(['b1', 's1', 's2'])
  })
})

describe('쪽 나누기', () => {
  const many = Array.from({ length: GRID_PAGE_SIZE + 3 }, (_, i) => i)

  it('한 쪽에 최대 칸 수만큼, 나머지는 다음 쪽', () => {
    expect(pageCount(many.length)).toBe(2)
    expect(pageCount(0)).toBe(1)
    expect(pageSlice(many, 0)).toHaveLength(GRID_PAGE_SIZE)
    expect(pageSlice(many, 1)).toEqual([GRID_PAGE_SIZE, GRID_PAGE_SIZE + 1, GRID_PAGE_SIZE + 2])
  })

  it('선택한 탭이 있는 쪽을 찾는다', () => {
    const tabs = many.map((i) => ({ id: `t${i}` }))
    expect(pageOfTab(tabs, `t${GRID_PAGE_SIZE + 1}`)).toBe(1)
    expect(pageOfTab(tabs, 't0')).toBe(0)
    expect(pageOfTab(tabs, '없음')).toBeNull()
  })
})

describe('gridPlan (빈 칸 없이 나누기)', () => {
  it.each([
    [1, [1]],
    [2, [2]],
    [3, [2, 1]],
    [4, [2, 2]],
    [5, [3, 2]],
    [6, [3, 3]],
    [7, [3, 2, 2]],
    [8, [3, 3, 2]],
    [9, [3, 3, 3]],
    [10, [4, 3, 3]],
    [16, [4, 4, 4, 4]]
  ])('터미널 %i개면 줄마다 %j칸', (count, rows) => {
    expect(gridPlan(count).rows).toEqual(rows)
  })

  it('줄마다 칸 너비의 합이 격자 폭과 같아서 빈 칸이 없다', () => {
    for (let count = 1; count <= GRID_PAGE_SIZE; count += 1) {
      const plan = gridPlan(count)
      expect(plan.spans).toHaveLength(count)
      let index = 0
      for (const size of plan.rows) {
        const widths = plan.spans.slice(index, index + size)
        expect(widths.reduce((sum, width) => sum + width, 0)).toBe(plan.units)
        expect(widths.every((width) => Number.isInteger(width))).toBe(true)
        index += size
      }
    }
  })

  it('3개면 위 2칸, 아래 1칸은 두 칸 너비', () => {
    expect(gridPlan(3)).toEqual({ units: 2, rows: [2, 1], spans: [1, 1, 2] })
  })

  it('터미널이 없으면 빈 격자', () => {
    expect(gridPlan(0)).toEqual({ units: 1, rows: [], spans: [] })
  })
})
