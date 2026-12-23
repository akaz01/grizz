import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { existingFiles, listProjectFiles, readFileView, resolveOpenTarget, safeRelative } from '../../src/main/files/projectFiles'

const cleanups: string[] = []
afterEach(() => {
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'grizz-files-'))
  cleanups.push(root)
  return root
}

function gitInit(root: string): void {
  const git = (...args: string[]): void => {
    execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'ignore' })
  }
  git('init', '-q')
  git('config', 'user.email', 'test@example.com')
  git('config', 'user.name', 'test')
  git('config', 'core.autocrlf', 'false')
  git('add', '-A')
  git('commit', '-q', '-m', 'first')
}

describe('화면이 보낸 경로 검사', () => {
  it.each([
    ['src/a.ts', 'src/a.ts'],
    ['src\\a.ts', 'src/a.ts'],
    ['./src//a.ts', 'src/a.ts'],
    ['../secret.txt', null],
    ['src/../../x', null],
    ['C:\\Windows\\win.ini', null],
    ['/etc/passwd', null],
    ['', null],
    [42, null]
  ])('%j → %s', (raw, expected) => {
    expect(safeRelative(raw)).toBe(expected)
  })
})

describe('파일 목록', () => {
  it('git이 아니면 폴더를 훑고 node_modules·숨은 폴더는 건너뛴다', async () => {
    const root = project()
    mkdirSync(join(root, 'src'))
    mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true })
    mkdirSync(join(root, '.cache'))
    writeFileSync(join(root, 'src', 'a.ts'), 'a')
    writeFileSync(join(root, 'node_modules', 'pkg', 'index.js'), 'x')
    writeFileSync(join(root, '.cache', 'c'), 'c')
    expect((await listProjectFiles(root)).sort()).toEqual(['src/a.ts'])
  })

  it('git이면 git이 아는 파일과 무시하지 않는 새 파일', async () => {
    const root = project()
    writeFileSync(join(root, '.gitignore'), 'dist/\n')
    writeFileSync(join(root, 'a.ts'), 'a')
    gitInit(root)
    mkdirSync(join(root, 'dist'))
    writeFileSync(join(root, 'dist', 'out.js'), 'x')
    writeFileSync(join(root, 'b.ts'), 'b')
    expect((await listProjectFiles(root)).sort()).toEqual(['.gitignore', 'a.ts', 'b.ts'])
  })
})

describe('한 파일 보기', () => {
  it('바뀐 파일은 diff를, 새 파일은 새 파일 표시와 내용을 준다', async () => {
    const root = project()
    writeFileSync(join(root, 'a.ts'), 'one\ntwo\n')
    gitInit(root)
    writeFileSync(join(root, 'a.ts'), 'one\nTWO\n')
    writeFileSync(join(root, 'new.ts'), 'hello\n')
    const changed = await readFileView(root, 'a.ts')
    expect(changed.ok && changed.data.diff).toContain('+TWO')
    const created = await readFileView(root, 'new.ts')
    expect(created.ok && created.data).toMatchObject({ isNew: true, diff: null, content: 'hello\n' })
  })

  it('폴더 밖·없는 파일은 거절하고, 링크(junction)로 밖을 가리켜도 읽지 않는다', async () => {
    const root = project()
    const outside = project()
    writeFileSync(join(outside, 'secret.txt'), 'secret')
    symlinkSync(outside, join(root, 'link'), 'junction')
    expect((await readFileView(root, '../secret.txt')).ok).toBe(false)
    expect((await readFileView(root, 'missing.ts')).ok).toBe(false)
    expect((await readFileView(root, 'link/secret.txt')).ok).toBe(false)
    expect(await resolveOpenTarget(root, 'link/secret.txt')).toBeNull()
  })

  it('여러 경로 중 폴더 안에 정말 있는 파일만 돌려준다 (폴더·바로가기·밖·이상한 값은 뺀다)', async () => {
    const root = project()
    const outside = project()
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'src', 'a.ts'), 'a')
    writeFileSync(join(root, 'go.lnk'), 'x')
    writeFileSync(join(outside, 'secret.txt'), 'secret')
    symlinkSync(outside, join(root, 'link'), 'junction')
    const asked = ['src/a.ts', 'src', 'go.lnk', 'missing.ts', '../secret.txt', 'link/secret.txt', join(outside, 'secret.txt'), '\\\\server\\share\\a.ts', 3, null]
    expect(await existingFiles(root, asked)).toEqual(['src/a.ts'])
    expect(await existingFiles(root, 'src/a.ts')).toEqual([])
    expect(await existingFiles(root, [...Array(40).fill('missing.ts'), 'src/a.ts'])).toEqual([])
  })
})
