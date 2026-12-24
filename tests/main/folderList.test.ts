// 왼쪽 [파일] 목록: 폴더 하나 읽기와 바뀐 파일
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listChangedFiles, listFolder, MAX_FOLDER_ENTRIES, parseChangedFiles } from '../../src/main/files/folderList'

const cleanups: string[] = []
afterEach(() => {
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function project(files: readonly string[] = []): string {
  const root = mkdtempSync(join(tmpdir(), 'grizz-folder-'))
  cleanups.push(root)
  for (const file of files) {
    mkdirSync(join(root, file, '..'), { recursive: true })
    writeFileSync(join(root, file), 'x\n')
  }
  return root
}

describe('listFolder', () => {
  it('폴더 먼저, 이름의 숫자 순서대로. 큰 폴더(node_modules 등)는 숨기고 점으로 시작하는 파일은 보인다', async () => {
    const root = project(['b10.txt', 'b2.txt', '가.hwp', '.env', 'src/a.ts', 'docs/x.md', 'node_modules/x/i.js', '.git/config'])
    const result = await listFolder(root, '')
    expect(result.ok && result.data.entries.map((entry) => `${entry.name}${entry.isFolder ? '/' : ''}`)).toEqual(['docs/', 'src/', '.env', '가.hwp', 'b2.txt', 'b10.txt'].sort((a, b) => Number(b.endsWith('/')) - Number(a.endsWith('/')) || new Intl.Collator('ko', { numeric: true, sensitivity: 'base' }).compare(a, b)))
    const inner = await listFolder(root, 'src')
    expect(inner).toEqual({ ok: true, data: { entries: [{ name: 'a.ts', isFolder: false }], hidden: 0 } })
  })

  it.each(['..', '../other', 'C:\\Windows', '/etc', 7, null])('프로젝트 밖이나 이상한 경로는 거절한다: %s', async (path) => {
    expect((await listFolder(project(), path)).ok).toBe(false)
  })

  it('밖을 가리키는 링크는 보이지 않고, 경로로 직접 물어도 거절한다', async () => {
    const outside = project(['secret.txt'])
    const root = project(['a.txt'])
    symlinkSync(outside, join(root, 'linked'), 'junction')
    const result = await listFolder(root, '')
    expect(result.ok && result.data.entries.map((entry) => entry.name)).toEqual(['a.txt'])
    expect((await listFolder(root, 'linked')).ok).toBe(false)
  })

  it('파일이나 없는 폴더는 까닭을 알린다', async () => {
    const root = project(['a.txt'])
    expect((await listFolder(root, 'a.txt')).ok).toBe(false)
    expect((await listFolder(root, 'none')).ok).toBe(false)
  })

  it('너무 많으면 앞부분만 주고 나머지 수를 알린다', async () => {
    const root = project(Array.from({ length: MAX_FOLDER_ENTRIES + 3 }, (_, index) => `f${index}.txt`))
    const result = await listFolder(root, '')
    expect(result.ok && [result.data.entries.length, result.data.hidden]).toEqual([MAX_FOLDER_ENTRIES, 3])
  })
})

describe('바뀐 파일', () => {
  it('고친 것·새것을 나누고, 지운 것과 옛 이름은 뺀다. 프로젝트가 저장소의 하위 폴더여도 맞다', () => {
    const output = [' M web/a.ts', '?? web/new/', 'A  web/b.ts', ' D web/gone.ts', 'R  web/to.ts', 'web/from.ts', ' M other/c.ts', ''].join('\0')
    expect(parseChangedFiles(output, 'web/')).toEqual({ 'a.ts': 'changed', 'new/': 'new', 'b.ts': 'new', 'to.ts': 'changed' })
  })

  it('실제 저장소에서 읽는다. git을 안 쓰면 비어 있다', async () => {
    const root = project(['web/한글.ts', 'web/keep.ts', 'top.ts'])
    expect(await listChangedFiles(root)).toEqual({})
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'ignore' })
    git('init', '-q')
    git('add', '-A')
    git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'first')
    writeFileSync(join(root, 'web', '한글.ts'), 'changed\n')
    writeFileSync(join(root, 'top.ts'), 'changed\n')
    mkdirSync(join(root, 'web', 'new'))
    writeFileSync(join(root, 'web', 'new', 'a.ts'), '')
    expect(await listChangedFiles(join(root, 'web'))).toEqual({ '한글.ts': 'changed', 'new/': 'new' })
  })
})
