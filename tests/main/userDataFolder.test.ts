import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { legacyUserDataDir } from '../../src/main/userDataFolder'

const APP_DATA = join('C:', 'Users', 'me', 'AppData', 'Roaming')
const at = (...parts: string[]): string => join(APP_DATA, ...parts)
const found = (...paths: string[]): string | null => legacyUserDataDir(APP_DATA, 'Grizz', (path) => paths.includes(path))

describe('이름을 바꾸기 전의 저장 폴더', () => {
  it.each(['Panelope', 'Multiterm', '멀티텀'])('%s 때 쓰던 작업 공간이 있으면 그 폴더를 이어서 쓴다', (name) => {
    expect(found(at(name), at(name, 'workspace.json'))).toBe(at(name))
  })

  it('새 이름의 폴더가 이미 있으면 옛 폴더를 보지 않는다', () => {
    expect(found(at('Grizz'), at('Panelope', 'workspace.json'))).toBeNull()
  })

  it('작업 공간이 없는 옛 폴더는 건너뛰고, 둘 다 있으면 가까운 이름을 쓴다', () => {
    expect(found(at('Panelope'), at('멀티텀', 'workspace.json'))).toBe(at('멀티텀'))
    expect(found(at('멀티텀', 'workspace.json'), at('Panelope', 'workspace.json'))).toBe(at('Panelope'))
  })

  it.each(['settings.json', 'orchestration', 'worktrees', 'speech'])('작업 공간 파일이 없어도 %s 이(가) 남아 있으면 이어서 쓴다', (item) => {
    expect(found(at('Panelope', item))).toBe(at('Panelope'))
  })

  it('작업 공간이 있는 폴더가 설정만 있는 폴더보다 먼저다', () => {
    expect(found(at('Panelope', 'settings.json'), at('멀티텀', 'workspace.json'))).toBe(at('멀티텀'))
  })

  it('처음 쓰는 컴퓨터면 새 폴더를 쓴다', () => {
    expect(found()).toBeNull()
  })
})
