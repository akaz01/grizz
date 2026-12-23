import { describe, expect, it } from 'vitest'
import { contentRows, displayLine, filterFiles, MAX_LINE_CHARS, mentionOf, parseDiff, toProjectRelative } from '../../src/renderer/src/state/fileViewModel'

const DIFF = [
  'diff --git a/src/auth/login.ts b/src/auth/login.ts',
  'index 1a2b3c4..5d6e7f8 100644',
  '--- a/src/auth/login.ts',
  '+++ b/src/auth/login.ts',
  '@@ -12,4 +12,5 @@ export async function refreshToken(session: Session) {',
  '   const a = 1',
  '-  const token = await api.refresh(session.id)',
  '+  if (refreshing) return refreshing',
  '+  refreshing = api.refresh(session.id)',
  '   return token',
  '\\ No newline at end of file'
].join('\n')

describe('바뀐 줄 나누기', () => {
  it('머리 줄은 건너뛰고, 더함·뺌·그대로와 줄 번호를 매긴다', () => {
    const parsed = parseDiff(DIFF)
    expect(parsed.added).toBe(2)
    expect(parsed.removed).toBe(1)
    expect(parsed.rows.map((row) => [row.kind, row.oldNo, row.newNo])).toEqual([
      ['hunk', null, null],
      ['ctx', 12, 12],
      ['del', 13, null],
      ['add', null, 13],
      ['add', null, 14],
      ['ctx', 14, 15]
    ])
    expect(parsed.rows[0].text).toBe('export async function refreshToken(session: Session) {')
  })

  it('너무 길면 앞부분만 그리고 잘랐다고 알린다 (수는 끝까지 센다)', () => {
    const long = ['@@ -1,0 +1,10 @@', ...Array.from({ length: 10 }, (_, index) => `+line ${index}`)].join('\n')
    const parsed = parseDiff(long, 4)
    expect(parsed.rows).toHaveLength(4)
    expect(parsed.isTruncated).toBe(true)
    expect(parsed.added).toBe(10)
  })

  it('새 파일 내용은 모든 줄이 더함, 그대로인 파일은 그냥 줄', () => {
    expect(contentRows('a\nb\n', true).rows.map((row) => row.kind)).toEqual(['add', 'add'])
    expect(contentRows('a\r\nb', false).rows.map((row) => [row.kind, row.newNo])).toEqual([
      ['ctx', 1],
      ['ctx', 2]
    ])
  })
})

describe('파일 찾기', () => {
  const files = ['src/auth/login.ts', 'src/pages/login.tsx', 'docs/login-guide.md', 'src/legacy/old_login_helper.ts', 'README.md']

  it('파일 이름에 그대로 있는 것 → 경로에 있는 것 → 흩어진 것 순서, 같으면 짧은 경로 먼저', () => {
    // 모두 파일 이름에 있으니 짧은 것부터, 길이가 같으면 이름 순서
    expect(filterFiles(files, 'login')).toEqual(['src/auth/login.ts', 'docs/login-guide.md', 'src/pages/login.tsx', 'src/legacy/old_login_helper.ts'])
    expect(filterFiles(files, 'auth')).toEqual(['src/auth/login.ts'])
    expect(filterFiles(files, 'slt')).toContain('src/auth/login.ts')
    expect(filterFiles(files, 'zzz')).toEqual([])
  })

  it('빈 검색은 앞에서부터, 수는 한도까지', () => {
    expect(filterFiles(files, '', 2)).toEqual(['src/auth/login.ts', 'src/pages/login.tsx'])
  })
})

describe('AI 화면의 경로를 프로젝트 기준으로', () => {
  it.each([
    ['C:\\shop', 'src/a.ts', 'src/a.ts'],
    ['C:\\shop', './src/a.ts', 'src/a.ts'],
    ['C:\\shop', 'C:\\shop\\src\\a.ts', 'src/a.ts'],
    ['C:\\shop\\', 'c:/SHOP/src/a.ts', 'src/a.ts'],
    ['C:\\shop', 'C:\\other\\a.ts', null],
    ['C:\\shop', 'C:\\shopping\\a.ts', null]
  ])('%s · %s → %s', (root, file, expected) => {
    expect(toProjectRelative(root, file)).toBe(expected)
  })
})

describe('화면에 그릴 한 줄', () => {
  it('아주 긴 줄은 자르고 … 를 붙인다', () => {
    const long = 'x'.repeat(MAX_LINE_CHARS + 500)
    expect(displayLine(long)).toBe(`${'x'.repeat(MAX_LINE_CHARS)} …`)
    expect(parseDiff(`@@ -1,1 +1,1 @@\n+${long}`).rows[1].text.length).toBe(MAX_LINE_CHARS + 2)
  })

  it('글 방향을 바꾸는 숨은 글자는 보이게 바꾼다', () => {
    expect(displayLine(`if (a\u202E) {`)).toBe('if (a‹U+202E›) {')
    expect(contentRows(`ok\u2066x\n`, false).rows[0].text).toBe('ok‹U+2066›x')
  })
})

describe('입력칸에 넣을 @경로', () => {
  it.each([
    // [경로, 대상 탭 종류, 결과]
    ['src/auth/login.ts', 'claude', '@src/auth/login.ts'],
    ['문서/계획-1.md', 'powershell', '@문서/계획-1.md'],
    ['my file.ts', 'claude', '@"my file.ts"'],
    ['R&D.txt', 'codex', '@R&D.txt'],
    // 셸 탭에는 안전한 글자만 있는 이름만 넣는다
    ['my file.ts', 'shell', null],
    ['R&D.txt', 'shell', null],
    ['x;calc;.txt', 'powershell', null],
    ['$(boom).ts', 'powershell', null],
    ['x;calc;.txt', undefined, null],
    // 줄바꿈·방향 글자는 어디에도 넣지 않는다
    [`a${String.fromCharCode(10)}calc`, 'claude', null],
    [`r${String.fromCharCode(0x202e)}txt.exe`, 'claude', null]
  ])('%j (%s) → %s', (path, kind, expected) => {
    expect(mentionOf(path, kind)).toBe(expected)
  })
})
