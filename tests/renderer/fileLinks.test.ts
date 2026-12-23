import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalTab } from '../../src/shared/workspace'

// 화면 부품(xterm)까지 끌고 오지 않게, 저장소들은 필요한 값만 흉내 낸다.
const state = vi.hoisted(() => ({
  workspace: null as unknown,
  expertMode: false,
  openFileView: vi.fn()
}))
vi.mock('../../src/renderer/src/state/workspaceStore', () => ({ useWorkspace: { getState: () => ({ workspace: state.workspace }) } }))
vi.mock('../../src/renderer/src/state/settingsStore', () => ({ useSettings: { getState: () => ({ settings: { expertMode: state.expertMode } }) } }))
vi.mock('../../src/renderer/src/state/uiStore', () => ({ useUi: { getState: () => ({ openFileView: state.openFileView }) } }))

import { projectFileLinks } from '../../src/renderer/src/state/fileLinks'

const existing = vi.fn(async (_projectId: string, paths: string[]) => paths.filter((path) => path === 'src/a.ts'))
const reveal = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('window', { multiterm: { files: { existing, reveal } } })
  const tab = (over: Partial<TerminalTab>): Partial<TerminalTab> => ({ projectId: 'p1', ...over })
  state.expertMode = false
  state.workspace = {
    projects: [{ id: 'p1', path: 'C:\\shop' }],
    tabs: [tab({ id: 'plain' }), tab({ id: 'worker', workdir: 'C:\\work\\1' })]
  }
})

describe('터미널에 나온 파일 이름', () => {
  it('적힌 모양이 달라도 프로젝트 기준 경로로 찾고, 밖의 파일은 묻지도 않는다', async () => {
    const found = await projectFileLinks.find('plain', ['src/a.ts', 'C:\\shop\\src\\a.ts', './src/a.ts', 'no.ts', 'C:\\other\\src\\a.ts'])
    expect([...found]).toEqual([
      ['src/a.ts', 'src/a.ts'],
      ['C:\\shop\\src\\a.ts', 'src/a.ts'],
      ['./src/a.ts', 'src/a.ts']
    ])
    expect(existing).toHaveBeenCalledExactlyOnceWith('p1', ['src/a.ts', 'no.ts'])
  })

  it('별도 폴더에서 도는 일꾼 탭과 프로젝트 없는 탭은 찾지 않는다', async () => {
    for (const tabId of ['worker', 'global-shell']) {
      expect((await projectFileLinks.find(tabId, ['src/a.ts'])).size).toBe(0)
      projectFileLinks.open(tabId, 'src/a.ts')
    }
    expect(existing).not.toHaveBeenCalled()
    expect(reveal).not.toHaveBeenCalled()
  })

  it('기본형은 탐색기에서 골라 보여 주고, 전문가형은 바뀐 줄 보기로 연다', () => {
    projectFileLinks.open('plain', 'src/a.ts')
    expect(reveal).toHaveBeenCalledExactlyOnceWith('p1', 'src/a.ts')
    expect(state.openFileView).not.toHaveBeenCalled()
    state.expertMode = true
    projectFileLinks.open('plain', 'src/a.ts')
    expect(state.openFileView).toHaveBeenCalledExactlyOnceWith('p1', 'src/a.ts')
    expect(reveal).toHaveBeenCalledOnce()
  })
})
