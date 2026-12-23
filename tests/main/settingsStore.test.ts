import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SettingsStore } from '../../src/main/settings/settingsStore'
import { DEFAULT_SETTINGS } from '../../src/shared/settings'

describe('SettingsStore', () => {
  let dir: string
  let file: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'multiterm-settings-'))
    file = join(dir, 'settings.json')
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('저장한 부탁은 다시 열어도 남아 있다', async () => {
    const store = await SettingsStore.open(file)
    expect(store.changeRequest('save', '커밋해 줘').ok).toBe(true)
    await store.flush()
    expect((await SettingsStore.open(file)).get().savedRequests).toEqual(['커밋해 줘'])
  })

  it('부탁은 하나씩 저장하고 지우며, 틀린 요청은 거절한다', async () => {
    const store = await SettingsStore.open(file)
    store.changeRequest('save', '가')
    store.changeRequest('save', '나')
    expect(store.changeRequest('remove', '가')).toMatchObject({ ok: true, data: { savedRequests: ['나'] } })
    for (const [action, text] of [['save', 7], ['clear', '나'], ['save', ' ']]) expect(store.changeRequest(action, text).ok).toBe(false)
    expect(store.get().savedRequests).toEqual(['나'])
    await store.flush()
  })

  it('있는데 못 읽은 파일은 덮어쓰지도 옮기지도 않고, 부탁은 저장하지 못했다고 알린다', async () => {
    await mkdir(file) // 폴더라서 읽기가 늘 실패한다
    const store = await SettingsStore.open(file, 1)
    expect(store.update({ fontSize: 16 }).ok).toBe(true) // 이번 실행에서는 쓸 수 있다
    expect(store.changeRequest('save', '가').ok).toBe(false)
    expect(store.loadWarning).toContain('읽지 못했어요')
    await store.flush()
    expect(await readdir(dir)).toEqual(['settings.json'])
  })

  it('쓰지 못한 변경은 끌 때 다시 쓴다', async () => {
    const store = await SettingsStore.open(file)
    await mkdir(`${file}.tmp`) // 임시 파일을 만들 수 없다
    store.changeRequest('save', '가')
    await new Promise((resolve) => setTimeout(resolve, 600))
    await rm(`${file}.tmp`, { recursive: true })
    await store.flush()
    expect(JSON.parse(await readFile(file, 'utf8')).savedRequests).toEqual(['가'])
  })

  it('파일이 없으면 기본값으로 시작하고 아무것도 만들지 않는다', async () => {
    expect((await SettingsStore.open(file)).get()).toEqual(DEFAULT_SETTINGS)
    expect(await readdir(dir)).toEqual([])
  })

  it('처음 켜거나 파일이 망가지면 컴퓨터의 언어로 시작하고, 고른 언어는 다시 열어도 남는다', async () => {
    const store = await SettingsStore.open(file, 1, 'en')
    expect(store.get().language).toBe('en')
    expect(store.update({ language: 'ko' }).ok).toBe(true)
    await store.flush()
    expect((await SettingsStore.open(file, 1, 'en')).get().language).toBe('ko')
    await writeFile(file, '{', 'utf8')
    expect((await SettingsStore.open(file, 1, 'en')).get().language).toBe('en')
  })

  it('망가진 파일은 기본값으로 시작하되, 저장한 부탁을 되찾을 수 있게 따로 남겨 둔다', async () => {
    await writeFile(file, '{"savedRequests":["커밋해', 'utf8')
    const store = await SettingsStore.open(file)
    expect(store.get()).toEqual(DEFAULT_SETTINGS)
    const [kept] = await readdir(dir)
    expect(kept).toMatch(/^settings\.json\.broken-/)
    expect(store.loadWarning).toContain('보관해 두었어요')
    expect(await readFile(join(dir, kept), 'utf8')).toContain('커밋해')
  })
})
