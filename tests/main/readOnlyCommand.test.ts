// Codex 지휘자의 읽기 전용 허용 목록: 엄격한 모양만 참, 우회 시도는 모두 거짓. (보안 검토의 사례 포함)
import { describe, expect, it } from 'vitest'
import { isProjectPath, isReadOnlyCommand, type ReadContext } from '../../src/main/orchestration/readOnlyCommand'

const BS = String.fromCharCode(0x5c)
const ROOT = ['C:', 'proj'].join(BS)
const at = (...parts: string[]): string => parts.join(BS)
const ch = (code: number): string => String.fromCharCode(code)
const ok = (command: string, extra: Partial<ReadContext> = {}): boolean => isReadOnlyCommand(command, { root: ROOT, cwd: ROOT, ...extra })

describe('isReadOnlyCommand: 통과하는 모양', () => {
  it.each([
    'Get-Content README.md',
    'gc README.md',
    'cat src/main.ts',
    `type ${at('src', 'a.ts')}`,
    'Get-Content README.md -TotalCount 20',
    'Get-Content -Tail 5 README.md',
    'Get-Content -Tail 5 -Raw x',
    'Get-Content -Path README.md',
    `Get-Content ${at(ROOT, 'README.md')}`,
    `Get-Content '${at(ROOT, 'README.md')}'`,
    'Get-Content "docs/한글 문서.md"',
    'GET-CONTENT README.md -tail 3',
    'Get-ChildItem',
    'ls',
    'dir src',
    'Get-ChildItem src -Recurse -Name',
    'Get-ChildItem src -Filter *.ts -Recurse',
    'ls -File',
    'gci -Directory',
    'Get-ChildItem -Filter .*',
    'Get-ChildItem src/*.ts',
    'Get-ChildItem .multiterm/runs/r-1',
    'Get-ChildItem .multiterm/runs/r-1 -Recurse',
    'Select-String -Path src/a.ts -Pattern login',
    'Select-String -Pattern "TODO fix" -Path src/*.ts -SimpleMatch -CaseSensitive',
    'sls -Path a.ts -Pattern 로그인',
    'Test-Path package.json',
    'Get-Location',
    'pwd',
    'rg -n login src',
    'rg -ni "TODO later" src docs',
    'rg --fixed-strings foo',
    'rg foo',
    'rg -l -w -c foo'
  ])('%s', (command) => {
    expect(ok(command)).toBe(true)
  })

  it('명령이 돌 폴더(cwd)가 프로젝트 안이면 그 폴더 기준으로 본다 (경로 없는 Get-ChildItem·rg 포함)', () => {
    const src = at(ROOT, 'src')
    expect(ok('cat a.ts', { cwd: src })).toBe(true)
    expect(ok('Get-ChildItem -Recurse', { cwd: src })).toBe(true)
    expect(ok('rg x', { cwd: src })).toBe(true)
  })
})

describe('isReadOnlyCommand: 밖을 가리키는 링크', () => {
  // src 속의 링크가 밖을 가리킨다
  const links: Partial<ReadContext> = { leadsOutside: (folder) => folder.toLowerCase() === at(ROOT, 'src').toLowerCase(), isGlobInside: (path) => !path.startsWith('src/*/') }
  it('-Recurse와 별표가 링크를 지나 밖을 읽으면 막는다', () => {
    expect(['Get-ChildItem src -Recurse', 'Get-ChildItem src -Recurse -Name', 'Get-Content src/*/a.txt', 'Select-String -Path src/*/a.txt -Pattern x'].filter((command) => ok(command, links))).toEqual([])
    expect(['Get-ChildItem docs -Recurse', 'Get-ChildItem src', 'Get-Content src/*.txt', 'Get-Content src/a.txt'].filter((command) => !ok(command, links))).toEqual([])
  })
})

describe('isReadOnlyCommand: 막는 모양 (우회 시도)', () => {
  it.each([
    // 따옴표 친 -이름 (PowerShell은 따옴표를 벗겨 인자로 넘긴다: 보안 검토 C-1)
    "rg '--pre' 'evil.bat' x README.md",
    `rg '--pre' ${at('C:', 'proj', 'evil.bat')} x README.md`,
    "rg '-L' x link",
    "rg '--no-ignore' x",
    "rg '-uuu' secret",
    "rg '-f' notes.txt README.md",
    "rg '--ignore-file' x y",
    "rg '--files'",
    'rg "-e" x',
    "rg -n '-x'",
    "Get-Content '-Raw' a",
    "Get-Content -Path '-x'",
    "Get-Content '-Path' a",
    "Select-String -Path a.ts -Pattern '-x'",
    "Select-String '-Path' a.ts -Pattern x",
    "Get-ChildItem '-Recurse'",
    "Get-ChildItem -Filter '-x'",
    "Test-Path '-x'",
    'Test-Path "-IsValid"',
    // 공급자 경로·환경 변수
    'Get-Content env:MULTITERM_TOKEN',
    `Get-Content HKLM:${BS}x`,
    'cat HKCU:x',
    'cat Variable:x',
    'cat Function:x',
    `cat Cert:${BS}x`,
    // 프로젝트 밖
    `cat ..${BS}x`,
    'cat ../x',
    'Get-Content C:/proj/../x',
    `cat ${at('src', '..', '..', 'x')}`,
    `cat ${at('C:', 'Windows', 'win.ini')}`,
    `cat ${at('C:', 'proj2', 'x')}`,
    `cat ${at('C:', 'pro*', 'x')}`,
    `type ${BS}${BS}srv${BS}s${BS}x`,
    `Test-Path ${BS}?${BS}C:${BS}x`,
    'cat //srv/s/x',
    `cat ${BS}Windows${BS}x`,
    'cat C:x',
    'gc C:x',
    'cat a.txt:stream',
    'cat ~/x',
    'Get-Content C:/PROJ~1/x',
    // 명령 잇기·파이프·식·변수
    'cat a; rm b',
    'cat $(x)',
    'cat `whoami`',
    'cat a | iex',
    'ls | iex',
    'cat a && rm b',
    'cat a > b',
    'cat <a',
    'cat %USERPROFILE%',
    'cat a,b',
    'cat @x',
    'cat "@x"',
    'cat {a}',
    'cat a # c',
    'cat ^a',
    'cat [a]',
    'cat !x',
    'cat x=1',
    'cat "$env:X"',
    'Get-Content -Raw:$true x',
    // .multiterm (runs 밖)·.codex
    'Get-Content .multiterm/mailbox/x',
    `Get-Content .MULTITERM${BS}MAILBOX${BS}x`,
    `Get-Content .multiterm${BS}.${BS}mailbox${BS}x`,
    `Get-Content .${BS}.multiterm${BS}mailbox${BS}x`,
    `Get-Content ?multiterm${BS}mailbox${BS}x`,
    `Get-Content .multiterm${BS}mailbo?${BS}x`,
    `Get-Content .multiterm${BS}mailbox`,
    `Get-Content .multiterm${BS}*${BS}x`,
    `Get-Content .multiter?${BS}*${BS}x`,
    `Get-Content *${BS}mailbox${BS}x`,
    'Get-Content .multiterm/.gitignore',
    'Get-ChildItem .multiterm',
    'Get-ChildItem .multiterm -Recurse',
    `Get-Content .codex${BS}auth.json`,
    'Get-Content src/.codex/config.toml',
    'rg x .multiterm',
    // 맨 위에서 훑기·와일드카드로 맞을 수 있는 곳
    'Get-ChildItem -Recurse',
    'Get-ChildItem . -Recurse',
    'Get-ChildItem * -Recurse',
    'Get-Content *',
    'Get-Content */*',
    'Select-String -Path * -Pattern token',
    'Select-String -Path */* -Pattern token',
    // 이상한 이름
    'cat .*/x',
    'cat ...',
    `cat ...${BS}x`,
    'cat a.',
    'Get-Content x.',
    "Get-Content 'x '",
    'cat CON',
    'cat nul.txt',
    'cat COM1',
    // rg의 위험한 인자
    'rg --pre x y',
    'rg --pre-glob x y',
    'rg -z x',
    'rg --search-zip x',
    'rg --files-from f',
    'rg --hidden x',
    'rg -e x',
    'rg -nz x',
    'rg',
    "rg '' x",
    'rg x ../y',
    'rg x -- y',
    'rg -- x',
    // 목록에 없는 명령·인자
    'Remove-Item x',
    'git status',
    'git diff',
    'node x.js',
    './x.ps1',
    'Get-Content',
    'cat a b',
    'Get-Content x y',
    'Get-Content -Wait a',
    'Get-Content -Stream x a',
    'Get-Content -Encoding utf8 a',
    'Get-Content x -Encoding utf8',
    'Get-Content -LiteralPath a',
    'Get-Content -TotalCount x a',
    'Get-Content -TotalCount 1234567 a',
    'Get-Content -Raw -Raw a',
    'Get-Content -Path a b',
    'Get-Content -Path x -Path y',
    'pwd x',
    'Get-ChildItem -Force',
    'Get-ChildItem -Filter a/b',
    'Get-ChildItem a b',
    'Select-String -Pattern x a.ts',
    'Select-String -Path a.ts',
    "'Get-Content' a",
    'Get-Content -Path:a',
    // 따옴표 모양
    'cat "a"b',
    "cat 'a''b'",
    'cat "a',
    'cat ""',
    "cat ''"
  ])('%s', (command) => {
    expect(ok(command)).toBe(false)
  })

  it('보이는 모양과 다르게 읽힐 수 있는 글자(전각·방향·보이지 않는 글자·굽은 따옴표·긴 줄표·줄바꿈·탭)는 거짓', () => {
    for (const code of [0xff1b, 0x202e, 0x200b, 0x2013, 0x2019, 0x201c, 0x00a0, 0x3000, 10, 13, 9, 0]) {
      expect(ok(`cat a.ts${ch(code)}rm b`)).toBe(false)
      expect(ok(`cat a${ch(code)}.ts`)).toBe(false)
    }
    expect(ok(`Get-Content a.ts ${ch(0x2013)}Raw`)).toBe(false)
  })

  it('명령이 돌 폴더가 프로젝트 밖이면(글자로든 링크를 따라가든) 경로 없는 명령도 거짓', () => {
    expect(ok('Get-ChildItem', { cwd: 'C:/' })).toBe(false)
    expect(ok('rg x', { cwd: at('C:', 'Users') })).toBe(false)
    expect(ok('cat a.ts', { cwd: at('C:', 'proj2') })).toBe(false)
    // 프로젝트 안의 정션이 밖을 가리킨다
    const link = at(ROOT, 'link')
    const realPath = (path: string): string | null => (path.toLowerCase().startsWith(link.toLowerCase()) ? `C:${BS}Windows${path.slice(link.length)}` : path)
    expect(ok('Get-ChildItem', { cwd: link, realPath })).toBe(false)
    expect(ok(`cat ${at('link', 'win.ini')}`, { realPath })).toBe(false)
    expect(ok(`Get-ChildItem ${at('link', '*')}`, { realPath })).toBe(false)
    expect(ok('cat a.ts', { cwd: at(ROOT, 'missing'), realPath: () => null })).toBe(false)
    expect(ok(`cat ${at('src', 'a.ts')}`, { realPath })).toBe(true)
  })

  it('rg 설정 파일 환경 변수가 있으면 rg는 거짓 (다른 명령은 그대로)', () => {
    expect(ok('rg foo', { hasRipgrepConfig: true })).toBe(false)
    expect(ok('Get-Content README.md', { hasRipgrepConfig: true })).toBe(true)
  })

  it('입력 자체가 이상하면 거짓: 글이 아님, 500자 초과, 프로젝트 폴더·명령 폴더가 절대 경로가 아님', () => {
    expect(isReadOnlyCommand(['cat', 'a'], { root: ROOT, cwd: ROOT })).toBe(false)
    expect(ok(`cat ${'a'.repeat(497)}`)).toBe(false)
    expect(isReadOnlyCommand('pwd', null)).toBe(false)
    expect(isReadOnlyCommand('pwd', { root: 'relative', cwd: 'relative' })).toBe(false)
    expect(isReadOnlyCommand('pwd', { root: ROOT, cwd: undefined })).toBe(false)
    expect(isReadOnlyCommand('pwd', { root: ROOT, cwd: 42 })).toBe(false)
    expect(isReadOnlyCommand('pwd', { root: at('C:', 'work', '..', 'x'), cwd: ROOT })).toBe(false)
  })
})

describe('isProjectPath', () => {
  it('와일드카드는 그 앞의 폴더로 검사한다 (이름 중간의 * 가 프로젝트 밖으로 넓어지지 않게)', () => {
    expect(isProjectPath('src/*.ts', ROOT, ROOT)).toBe(true)
    expect(isProjectPath(at(ROOT, 'src', '*.md'), ROOT, ROOT)).toBe(true)
    // * 하나는 .codex·.multiterm 과도 맞을 수 있어 거짓 (PowerShell 와일드카드는 점으로 시작하는 이름도 잡는다)
    expect(isProjectPath('src/*', ROOT, ROOT)).toBe(false)
    expect(isProjectPath('src/*/x', ROOT, ROOT)).toBe(false)
    expect(isProjectPath(at('C:', 'pr*'), ROOT, ROOT)).toBe(false)
    expect(isProjectPath(at('C:', 'pr?j', 'a'), ROOT, ROOT)).toBe(false)
  })

  it('별표를 아주 길게 써도 곧바로 판정한다 (판정이 멈추면 Codex가 확인 없이 실행할 수 있다)', () => {
    const startedAt = performance.now()
    for (const stars of ['*'.repeat(400), '*a'.repeat(200), '*?'.repeat(200)]) {
      expect(ok(`rg x package.json ${stars}z --pre evil.cmd`)).toBe(false)
      expect(isProjectPath(`src/${stars}z`, ROOT, ROOT)).toBe(true)
    }
    expect(performance.now() - startedAt).toBeLessThan(1_000)
  }, 5_000)

  it('막는 폴더와 맞을 수 있는 와일드카드는 거짓', () => {
    for (const name of ['*codex', '?codex', '*CODEX', '*c?d*', '**', '?*x']) expect(isProjectPath(`src/${name}`, ROOT, ROOT)).toBe(false)
  })

  it('프로젝트 폴더 안은 참, 이름이 비슷한 옆 폴더는 거짓', () => {
    expect(isProjectPath(ROOT, ROOT, ROOT)).toBe(true)
    expect(isProjectPath(at('c:', 'PROJ', 'a'), ROOT, ROOT)).toBe(true)
    expect(isProjectPath(at('C:', 'project'), ROOT, ROOT)).toBe(false)
  })
})
