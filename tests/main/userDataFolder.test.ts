import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { carryOverUserData, isInUse, legacyUserDataDir, storeUserDataDir } from '../../src/main/userDataFolder'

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

describe('Store판이 처음 켜질 때 설치판의 자료 가져오기', () => {
  const RUN = join('orchestration', 'r-0123abcd.json')
  const MODEL = join('speech', 'ggml-large-v3-turbo-q5_0.bin')
  let root: string
  let from: string
  let to: string
  const read = (dir: string, name: string): string => readFileSync(join(dir, name), 'utf8')
  /** 이름이 맞는 파일만 복사에 실패한다 (백신이 잡고 있거나 도중에 사라진 때) */
  const failing = (name: string, times = Infinity) => {
    let left = times
    return (source: string, target: string): void => {
      if (source.endsWith(name) && left-- > 0) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      copyFileSync(source, target)
    }
  }

  beforeEach(() => {
    // 한글이 든 경로: 옛 저장 폴더 이름이 한글이고, Windows 사용자 이름도 한글일 수 있다
    root = mkdtempSync(join(tmpdir(), 'grizz-스토어 '))
    from = join(root, 'Roaming', '멀티텀')
    to = storeUserDataDir(root)
    for (const folder of ['orchestration', 'speech', 'Cache']) mkdirSync(join(from, folder), { recursive: true })
    const files = { 'settings.json': '{"theme":"light"}', 'workspace.json': '{"projects":[]}', [RUN]: '{}', 'orchestration/r-0123abcd.json.tmp': '{', [MODEL]: 'model', 'Cache/a': 'x', 'orchestrator-settings.json': '{}' }
    for (const [name, text] of Object.entries(files)) writeFileSync(join(from, name), text)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('프로젝트 목록·설정·지휘 기록만 복사하고 원본은 그대로 둔다', () => {
    expect(carryOverUserData(from, to)).toBe('carried')
    expect(read(to, 'settings.json')).toBe('{"theme":"light"}')
    expect(readdirSync(to).toSorted()).toEqual(['orchestration', 'settings.json', 'speech', 'workspace.json'])
    expect(readdirSync(join(to, 'orchestration'))).toEqual(['r-0123abcd.json'])
    writeFileSync(join(to, 'workspace.json'), 'changed')
    expect(read(from, 'workspace.json')).toBe('{"projects":[]}')
  })

  it('받아쓰기 모델은 자리를 더 쓰지 않고 함께 쓰며, 한쪽을 지워도 남는다', () => {
    carryOverUserData(from, to)
    expect(statSync(join(to, MODEL)).ino).toBe(statSync(join(from, MODEL)).ino)
    rmSync(join(from, MODEL))
    expect(read(to, MODEL)).toBe('model')
  })

  it('두 번째부터는 가져오지 않는다 (Store판에서 바꾼 것을 덮지 않게)', () => {
    carryOverUserData(from, to)
    writeFileSync(join(to, 'settings.json'), 'mine')
    expect(carryOverUserData(from, to)).toBe('none')
    expect(read(to, 'settings.json')).toBe('mine')
  })

  it('프로젝트 목록 없이 설정만 가져온 뒤에도 바꾼 설정을 덮지 않는다', () => {
    rmSync(join(from, 'workspace.json'))
    carryOverUserData(from, to)
    writeFileSync(join(to, 'settings.json'), 'mine')
    carryOverUserData(from, to)
    expect(read(to, 'settings.json')).toBe('mine')
  })

  it('가져올 것이 없거나 폴더가 없으면 새로 시작한다', () => {
    expect([null, join(root, 'none'), join(from, 'Cache')].map((dir) => carryOverUserData(dir, to))).toEqual(['none', 'none', 'none'])
    expect(existsSync(to)).toBe(false)
  })

  it('잠깐 막힌 파일은 다시 해 본다', () => {
    expect(carryOverUserData(from, to, failing('workspace.json', 2))).toBe('carried')
  })

  it('프로젝트 목록을 못 가져왔으면 앱이 폴더를 만든 뒤에도 다음에 켤 때 다시 가져온다', () => {
    expect(carryOverUserData(from, to, failing('workspace.json'))).toBe('failed')
    expect(existsSync(join(to, 'workspace.json'))).toBe(false)
    mkdirSync(join(to, 'bin'))
    expect(carryOverUserData(from, to)).toBe('carried')
    expect(read(to, 'workspace.json')).toBe('{"projects":[]}')
  })

  it('지휘 기록 하나를 못 가져와도 프로젝트 목록은 가져오고, 못 가져왔다고 알린다', () => {
    expect(carryOverUserData(from, to, failing('r-0123abcd.json'))).toBe('failed')
    expect(existsSync(join(to, 'workspace.json'))).toBe(true)
  })

  it('저장 폴더를 만들 수 없어도 앱이 멈추지 않는다', () => {
    writeFileSync(to, 'file')
    expect(carryOverUserData(from, to)).toBe('failed')
  })

  it('설치판이 켜져 있는지는 켜져 있는 동안만 생기는 파일로 안다', () => {
    expect(isInUse(from)).toBe(false)
    writeFileSync(join(from, 'lockfile'), '')
    expect(isInUse(from)).toBe(true)
  })
})
