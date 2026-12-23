import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addProject } from '../../src/main/workspace/workspaceModel'
import { WorkspaceStore } from '../../src/main/workspace/workspaceStore'
import { EMPTY_WORKSPACE } from '../../src/shared/workspace'

describe('WorkspaceStore', () => {
  let dir: string
  let file: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'multiterm-store-'))
    file = join(dir, 'workspace.json')
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('저장 파일이 없으면 빈 작업 공간으로 시작한다', async () => {
    const store = await WorkspaceStore.open(file)
    expect(store.get()).toEqual(EMPTY_WORKSPACE)
  })

  it('바꾼 내용을 파일에 저장하고, 다시 열면 그대로 읽는다', async () => {
    const store = await WorkspaceStore.open(file, { saveDelayMs: 5 })
    const result = store.update((state) => addProject(state, { id: 'p1', path: dir }))
    expect(result.ok).toBe(true)
    await store.flush()

    const reopened = await WorkspaceStore.open(file)
    expect(reopened.get().projects.map((p) => p.id)).toEqual(['p1'])
    expect(JSON.parse(await readFile(file, 'utf8')).projects).toHaveLength(1)
  })

  it('실패한 변경은 상태를 바꾸지 않는다', async () => {
    const store = await WorkspaceStore.open(file)
    const result = store.update(() => ({ ok: false, error: '안 됨' }))
    expect(result.ok).toBe(false)
    expect(store.get()).toEqual(EMPTY_WORKSPACE)
  })

  it('망가진 저장 파일은 따로 보관하고 빈 상태로 시작한다', async () => {
    await writeFile(file, '{ 망가진 json', 'utf8')
    const store = await WorkspaceStore.open(file)
    expect(store.get()).toEqual(EMPTY_WORKSPACE)
    const names = await readdir(dir)
    expect(names.some((name) => name.startsWith('workspace.json.broken-'))).toBe(true)
  })

  it('파일이 없는 게 아니라 읽기에 실패하면, 목록을 덮어쓰지 않도록 저장을 막고 안내한다', async () => {
    await mkdir(file) // 같은 이름의 폴더가 있어서 읽기 실패(EISDIR)
    const store = await WorkspaceStore.open(file, { saveDelayMs: 5, readRetryDelayMs: 1 })
    expect(store.isReadOnly).toBe(true)
    expect(store.loadWarning).toContain('읽지 못했어요')
    store.update((state) => addProject(state, { id: 'p1', path: dir }))
    await store.flush()
    expect((await stat(file)).isDirectory()).toBe(true)
  })

  it('다른 버전이거나 버린 항목이 있는 파일은 덮어쓰기 전에 백업한다', async () => {
    await writeFile(file, JSON.stringify({ version: 2, projects: [], tabs: [] }), 'utf8')
    await WorkspaceStore.open(file)
    const names = await readdir(dir)
    expect(names.some((name) => name.startsWith('workspace.json.bak-'))).toBe(true)
  })

  it('JSON 문법은 맞지만 모양이 틀린 파일도 보관하고 안내한다', async () => {
    await writeFile(file, 'null', 'utf8')
    const store = await WorkspaceStore.open(file)
    expect(store.loadWarning).not.toBeNull()
    expect((await readdir(dir)).some((name) => name.startsWith('workspace.json.bak-'))).toBe(true)
  })

  it('저장 예약이 이미 실행된 뒤에도, 종료(flush) 때 남은 변경을 반드시 저장한다', async () => {
    const store = await WorkspaceStore.open(file, { saveDelayMs: 10_000 })
    store.update((state) => addProject(state, { id: 'p1', path: dir }))
    await store.flush()
    store.update((state) => addProject(state, { id: 'p2', path: join(dir, '..') }))
    await store.flush()
    expect(JSON.parse(await readFile(file, 'utf8')).projects).toHaveLength(2)
  })

  it('임시 파일을 남기지 않는다', async () => {
    const store = await WorkspaceStore.open(file, { saveDelayMs: 5 })
    store.update((state) => addProject(state, { id: 'p1', path: dir }))
    await store.flush()
    expect(await readdir(dir)).toEqual(['workspace.json'])
  })
})
