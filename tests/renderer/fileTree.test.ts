import { describe, expect, it } from 'vitest'
import { mergeLoaded, treeRows, useOpenFolders, type LoadedFolders } from '../../src/renderer/src/state/fileTree'
import { contentRows, fullRows, parseDiff } from '../../src/renderer/src/state/fileViewModel'
import { unifiedDiff } from '../../src/main/files/lineDiff'

const folders: LoadedFolders = {
  '': { entries: [{ name: 'new', isFolder: true }, { name: 'src', isFolder: true }, { name: 'a.md', isFolder: false }], hidden: 0 },
  src: { entries: [{ name: 'ui', isFolder: true }, { name: 'b.ts', isFolder: false }], hidden: 2 },
  'src/ui': '폴더를 읽지 못했어요.',
  new: { entries: [{ name: 'c.ts', isFolder: false }], hidden: 0 }
}

describe('파일 목록의 줄', () => {
  it('펼친 폴더만 안쪽을 보이고, 못 읽은 까닭과 더 있는 수를 알린다', () => {
    const lines = treeRows(folders, new Set(['src', 'src/ui']), {}).map((row) => `${'-'.repeat(row.depth)}${row.kind}:${row.path}`)
    expect(lines).toEqual(['folder:new', 'folder:src', '-folder:src/ui', '--error:src/ui', '-file:src/b.ts', '-more:src', 'file:a.md'])
  })

  it('바뀐 파일과 그 파일이 든 폴더에 표시하고, 통째로 새 폴더의 안쪽은 새 파일이다', () => {
    const rows = treeRows(folders, new Set(['src', 'new']), { 'src/b.ts': 'changed', 'new/': 'new' })
    expect(Object.fromEntries(rows.filter((row) => row.kind !== 'more').map((row) => [row.path, row.change]))).toMatchObject({ new: 'new', 'new/c.ts': 'new', src: 'changed', 'src/b.ts': 'changed', 'a.md': undefined })
  })

  it('아직 읽지 않은 폴더는 펼쳐도 비어 있다', () => {
    expect(treeRows({ '': folders[''] }, new Set(['src']), {})).toHaveLength(3)
  })

  it('프로젝트마다 펼친 폴더를 따로 기억한다', () => {
    const { toggle } = useOpenFolders.getState()
    toggle('p1', 'src')
    toggle('p2', 'docs')
    toggle('p1', 'src/ui')
    toggle('p1', 'src')
    expect(useOpenFolders.getState().open).toEqual({ p1: ['src/ui'], p2: ['docs'] })
  })
})

describe('새로 읽은 폴더로 바꾸기', () => {
  const list = (name: string) => ({ entries: [{ name, isFolder: false }], hidden: 0 })

  it('읽는 사이에 펼친 폴더의 안쪽은 사라지지 않고, 접은 폴더와 옛 내용은 남지 않는다', () => {
    const current: LoadedFolders = { '': list('old.md'), src: list('a.ts'), closed: list('b.ts') }
    expect(mergeLoaded(current, { '': list('new.md') }, ['src'])).toEqual({ '': list('new.md'), src: list('a.ts') })
    expect(mergeLoaded(current, { '': list('new.md'), src: list('c.ts') }, ['src'])).toEqual({ '': list('new.md'), src: list('c.ts') })
    expect(mergeLoaded(null, { '': list('new.md') }, ['src'])).toEqual({ '': list('new.md') })
  })
})

it('바뀐 파일이 아주 많아도 목록을 바로 만든다', () => {
  const many: LoadedFolders = { '': { entries: Array.from({ length: 1500 }, (_, index) => ({ name: `f${index}`, isFolder: index < 200 })), hidden: 0 } }
  const changed = Object.fromEntries(Array.from({ length: 20_000 }, (_, index) => [`f${index % 200}/deep/x${index}.ts`, 'changed' as const]))
  const start = performance.now()
  const rows = treeRows(many, new Set(), changed)
  expect(performance.now() - start).toBeLessThan(120)
  expect(rows.filter((row) => row.change === 'changed')).toHaveLength(200)
})

describe('파일 전체를 바뀐 줄 표시와 함께', () => {
  const before = Array.from({ length: 30 }, (_, index) => `줄 ${index + 1}`)
  const cases: [string, string[]][] = [
    ['가운데를 고침', before.with(14, '고침')],
    ['맨 앞에 더함', ['앞', ...before]],
    ['맨 앞을 지움', before.slice(1)],
    ['맨 뒤에 더함', [...before, '뒤']],
    ['두 곳을 고치고 지움', before.with(1, '고침').toSpliced(20, 3)]
  ]

  it.each(cases)('%s', (_name, after) => {
    const content = `${after.join('\n')}\n`
    const diff = unifiedDiff(`${before.join('\n')}\n`, content)
    const full = fullRows(content, diff)
    // 뺀 줄을 빼면 지금 파일, 더한 줄을 빼면 옛 파일이고, 줄 번호가 하나씩 는다.
    expect(full.rows.filter((row) => row.kind !== 'del').map((row) => row.text)).toEqual(after)
    expect(full.rows.filter((row) => row.kind !== 'add').map((row) => row.text)).toEqual(before)
    expect(full.rows.flatMap((row) => row.newNo ?? [])).toEqual(after.map((_, index) => index + 1))
    expect(full.rows.flatMap((row) => row.oldNo ?? [])).toEqual(before.map((_, index) => index + 1))
    expect([full.added, full.removed]).toEqual([parseDiff(diff).added, parseDiff(diff).removed])
  })

  it('너무 길면 앞부분만', () => {
    const content = `${before.with(2, '고침').join('\n')}\n`
    expect(fullRows(content, unifiedDiff(`${before.join('\n')}\n`, content), 10)).toMatchObject({ isTruncated: true, rows: { length: 10 } })
    expect(contentRows(content, false).isTruncated).toBe(false)
  })
})
