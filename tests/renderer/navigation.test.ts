import { describe, expect, it } from 'vitest'
import { cycledProjectId, cycledTabId, tabIdAt } from '../../src/renderer/src/state/navigation'
import type { WorkspaceState } from '../../src/shared/workspace'

const workspace: WorkspaceState = {
  version: 1,
  projects: [
    { id: 'p1', name: 'shop', path: 'C:\\shop' },
    { id: 'p2', name: 'blog', path: 'C:\\blog' },
    { id: 'p3', name: 'empty', path: 'C:\\empty' }
  ],
  tabs: [
    { id: 't1', projectId: 'p1', title: '터미널 1', kind: 'shell' },
    { id: 'x1', projectId: 'p2', title: '터미널 1', kind: 'shell' },
    { id: 't2', projectId: 'p1', title: 'Claude', kind: 'claude' },
    { id: 't3', projectId: 'p1', title: 'Codex', kind: 'codex' }
  ],
  activeProjectId: 'p1',
  activeTabIds: { p1: 't2', p2: 'x1' }
}

describe('탭 이동', () => {
  it('현재 프로젝트의 n번째 탭 (다른 프로젝트 탭은 세지 않음)', () => {
    expect(tabIdAt(workspace, 0)).toBe('t1')
    expect(tabIdAt(workspace, 2)).toBe('t3')
    expect(tabIdAt(workspace, 5)).toBeNull()
    expect(tabIdAt(workspace, 'last')).toBe('t3')
  })

  it('다음·이전 탭은 끝에서 처음으로 돌아간다', () => {
    expect(cycledTabId(workspace, 1)).toBe('t3')
    expect(cycledTabId({ ...workspace, activeTabIds: { p1: 't3' } }, 1)).toBe('t1')
    expect(cycledTabId({ ...workspace, activeTabIds: { p1: 't1' } }, -1)).toBe('t3')
  })

  it('탭이 없으면 null', () => {
    expect(cycledTabId({ ...workspace, activeProjectId: 'p3' }, 1)).toBeNull()
  })
})

describe('프로젝트 이동', () => {
  it('위·아래 프로젝트, 끝에서는 반대쪽 끝으로', () => {
    expect(cycledProjectId(workspace, 1)).toBe('p2')
    expect(cycledProjectId(workspace, -1)).toBe('p3')
    expect(cycledProjectId({ ...workspace, projects: [] }, 1)).toBeNull()
  })
})
