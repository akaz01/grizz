// 보조 터미널(지휘자가 여는 터미널)의 순수 규칙: 이름·명령·이유·폴더 검사, 한도, 중복
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  checkHelperCommand,
  checkHelperName,
  checkHelperRoom,
  cleanHelperWhy,
  helperTitle,
  MAX_HELPERS_PER_RUN,
  resolveHelperCwd,
  stripBom,
  type HelperRecord
} from '../../src/main/orchestration/helperModel'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const char = (code: number): string => String.fromCodePoint(code)

describe('이름', () => {
  it('영문으로 시작하는 16자 이하의 영문·숫자·_·- 만 받는다', () => {
    expect(checkHelperName('dev')).toEqual({ ok: true, data: 'dev' })
    expect(checkHelperName('web-dev_2')).toEqual({ ok: true, data: 'web-dev_2' })
    expect(checkHelperName('a234567890123456')).toMatchObject({ ok: true })
    for (const bad of ['', '1dev', 'a2345678901234567', 'dev server', '개발', 'dev;rm', '-dev']) {
      expect(checkHelperName(bad)).toMatchObject({ ok: false })
    }
  })

  it('탭 제목은 "X1 이름"', () => {
    expect(helperTitle('X1', 'dev')).toBe('X1 dev')
  })
})

describe('명령', () => {
  it('앞뒤 공백을 지운 한 줄 명령을 받는다 (한글 같은 보통 글자는 괜찮다)', () => {
    expect(checkHelperCommand('  npm run dev \n')).toEqual({ ok: true, data: 'npm run dev' })
    expect(checkHelperCommand('Write-Output OK; Start-Sleep 30')).toMatchObject({ ok: true })
    expect(checkHelperCommand('Write-Output 보조터미널-OK')).toMatchObject({ ok: true })
    expect(checkHelperCommand('npm run dev -- --port 3001')).toMatchObject({ ok: true })
  })

  it('빈 명령, 500자 넘는 명령, 여러 줄 명령, -로 시작하는 명령은 거절한다', () => {
    expect(checkHelperCommand('   ')).toMatchObject({ ok: false })
    expect(checkHelperCommand('a'.repeat(500))).toMatchObject({ ok: true })
    expect(checkHelperCommand('a'.repeat(501))).toMatchObject({ ok: false })
    expect(checkHelperCommand('npm run dev\nrm -rf /')).toMatchObject({ ok: false })
    expect(checkHelperCommand('npm run dev\rdel x')).toMatchObject({ ok: false })
    expect(checkHelperCommand('-Command evil')).toMatchObject({ ok: false, error: expect.stringContaining('-') })
    expect(checkHelperCommand('--version')).toMatchObject({ ok: false })
  })

  it('제어·서식·보이지 않는·이상한 공백 글자는 거절한다', () => {
    const codes = [
      0x07, 0x1b, 0x7f, 0x85, // 제어 문자
      0x200b, 0x200f, 0x202a, 0x202e, 0x2060, 0x2064, 0x2066, 0x2069, 0xfeff, // 서식·방향
      0x2028, 0x2029, // 줄·문단 구분
      0xe000, 0x378, // 사용자 정의·미할당
      0xa0, 0x2002, 0x3000, // ASCII가 아닌 공백
      0xfe0f, 0xe0100, // 변형 선택자
      0xe0041, // 태그 글자
      0x115f, 0x1160, 0x3164, 0xffa0, // 한글 채움 글자
      0x34f, 0x180e, 0xad // 결합 문자 연결자, 몽골 모음 구분자, 소프트 하이픈
    ]
    for (const code of codes) {
      expect(checkHelperCommand(`npm run${char(code)} dev`), code.toString(16)).toMatchObject({ ok: false })
    }
  })

  it('허용 목록: 인쇄 가능한 ASCII와 한글 음절만 받고, 그 밖은 까닭을 알리고 거절한다', () => {
    expect(checkHelperCommand('Write-Output 한글-OK ~!@#$%^&*()_+{}|:<>?[];,./')).toMatchObject({ ok: true })
    const codes = [0x1f600, 0xff02, 0xff0d, 0x5d0, 0x627, 0x2800, 0x17b4, 0x180b, 0xe9, 0x3131, 0x4e2d, 0x2212]
    for (const code of codes) {
      expect(checkHelperCommand(`echo a${char(code)}b`), code.toString(16)).toMatchObject({
        ok: false,
        error: expect.stringContaining('only printable ASCII')
      })
    }
    // 결합 문자 (a + U+0338)
    expect(checkHelperCommand(`echo a${char(0x338)}`)).toMatchObject({ ok: false })
  })

  it('공백 4칸 이상 연속은 거절한다 (긴 공백 뒤에 숨긴 글을 놓치지 않게)', () => {
    expect(checkHelperCommand('npm run dev   x')).toMatchObject({ ok: true })
    expect(checkHelperCommand('npm run dev    ; del x')).toMatchObject({ ok: false, error: expect.stringContaining('4') })
  })

  it('굽은 따옴표·긴 줄표는 거절하고 보통 따옴표·하이픈을 쓰라고 알린다', () => {
    for (const code of [0x2018, 0x2019, 0x201c, 0x201d, 0x201e, 0x2013, 0x2014, 0x2015]) {
      expect(checkHelperCommand(`echo ${char(code)}hi${char(code)}`), code.toString(16)).toMatchObject({
        ok: false,
        error: expect.stringContaining('plain')
      })
    }
  })

  it('콘솔에서 떨어져 나가는 명령(start, Start-Process, cmd /c start)은 거절한다', () => {
    for (const bad of [
      'start notepad',
      'START /b node server.js',
      'npm run build; start http://localhost:3000',
      'npm run build && start node x.js',
      'Start-Process node -ArgumentList server.js',
      'npm run dev | start-process x',
      'saps node',
      'cmd /c start node x.js',
      'cmd.exe /C start node x.js',
      'cmd /c "start node x.js"',
      '[System.Diagnostics.Process]::Start("node")'
    ]) {
      expect(checkHelperCommand(bad), bad).toMatchObject({ ok: false, error: expect.stringContaining('detach') })
    }
  })

  it('명령 자리가 아니거나 따옴표 안의 start 는 막지 않는다', () => {
    for (const good of ['npm start', 'npm run start', 'echo "start now"', "Write-Output 'a; start b'", 'Start-Sleep 30']) {
      expect(checkHelperCommand(good), good).toMatchObject({ ok: true })
    }
  })

  it('Git Bash에서는 뒤에 붙인 &와 nohup·setsid·disown도 막는다 (2>&1, && 는 괜찮다)', () => {
    expect(checkHelperCommand('npm run dev &', 'gitbash')).toMatchObject({ ok: false })
    expect(checkHelperCommand('nohup npm run dev', 'gitbash')).toMatchObject({ ok: false })
    expect(checkHelperCommand('npm run dev 2>&1 && echo ok', 'gitbash')).toMatchObject({ ok: true })
    expect(checkHelperCommand('npm test & npm run dev', 'cmd')).toMatchObject({ ok: true })
  })
})

describe('이유', () => {
  it('첫 줄만, 200자까지, 보이지 않는 글자를 지운다', () => {
    expect(cleanHelperWhy('화면 확인용 개발 서버\n두 번째 줄')).toBe('화면 확인용 개발 서버')
    expect(cleanHelperWhy(`a${char(0x1b)}[31mb${char(0x202e)}c${char(0xa0)}d${char(0xad)}e`)).toBe('a[31mbcde')
    expect(cleanHelperWhy('x'.repeat(300))).toHaveLength(200)
    expect(cleanHelperWhy('')).toBe('')
  })

  it('막대의 구분 기호(·)를 흉내 내는 글자는 쉼표로, 방향 바꾸는 글자는 지운다', () => {
    expect(cleanHelperWhy(`개발 서버 ${char(0xb7)} 폴더 C:/x`)).toBe('개발 서버 , 폴더 C:/x')
    expect(cleanHelperWhy(`a${char(0x30fb)}b${char(0x5d0)}c${char(0x338)}`)).toBe('a,bc')
  })

  it('파일 앞의 BOM은 지운다 (Windows PowerShell이 붙인다)', () => {
    expect(stripBom(`${char(0xfeff)}npm run dev`)).toBe('npm run dev')
  })
})

describe('실행 폴더', () => {
  function project(): { dir: string; root: string } {
    const root = mkdtempSync(join(tmpdir(), 'mterm-helper-'))
    roots.push(root)
    const dir = join(root, 'shop')
    mkdirSync(join(dir, 'web', 'src'), { recursive: true })
    writeFileSync(join(dir, 'file.txt'), 'x')
    mkdirSync(join(root, 'outside'))
    return { dir, root }
  }

  it('비우면 프로젝트 폴더, 상대 경로면 그 안의 실제 폴더', async () => {
    const { dir } = project()
    expect(await resolveHelperCwd(dir, '')).toMatchObject({ ok: true })
    const web = await resolveHelperCwd(dir, 'web/src')
    expect(web).toEqual({ ok: true, data: realpathSync.native(join(dir, 'web', 'src')) })
  })

  it('.., 절대 경로, 드라이브 경로, 없는 폴더, 파일은 거절한다', async () => {
    const { dir } = project()
    for (const bad of ['..', '../outside', 'web/../../outside', 'C:/Windows', 'C:Windows', '//server/share', '/etc', 'nope', 'file.txt']) {
      expect(await resolveHelperCwd(dir, bad), bad).toMatchObject({ ok: false })
    }
  })

  it('실제 경로에 방향 바꾸는 글자·전각 기호·점자 빈칸이 있으면 거절한다', async () => {
    const { dir } = project()
    for (const name of [`a${char(0x5d0)}b`, `a${char(0xff0e)}b`, `a${char(0x2800)}b`]) {
      mkdirSync(join(dir, name))
      expect(await resolveHelperCwd(dir, name), name).toMatchObject({ ok: false, error: expect.stringContaining('unusual') })
    }
    mkdirSync(join(dir, '한글폴더'))
    expect(await resolveHelperCwd(dir, '한글폴더')).toMatchObject({ ok: true })
  })

  it('정션으로 프로젝트 밖을 가리키는 폴더는 거절한다', async () => {
    const { dir, root } = project()
    symlinkSync(join(root, 'outside'), join(dir, 'link'), 'junction')
    expect(await resolveHelperCwd(dir, 'link')).toMatchObject({ ok: false })
    // 프로젝트 안을 가리키는 정션은 괜찮다
    symlinkSync(join(dir, 'web'), join(dir, 'inner'), 'junction')
    expect(await resolveHelperCwd(dir, 'inner')).toMatchObject({ ok: true })
  })
})

describe('한도와 중복', () => {
  const record = (term: string, command: string, cwd = 'C:/p'): HelperRecord => ({
    term,
    shell: 'powershell',
    name: 'dev',
    tabId: `t-${term}`,
    title: `${term} dev`,
    command,
    cwd,
    state: 'running'
  })

  it(`한 지휘에 동시에 ${MAX_HELPERS_PER_RUN}개까지`, () => {
    const open = [record('X1', 'a'), record('X2', 'b')]
    expect(checkHelperRoom(open, 'c', 'C:/p')).toMatchObject({ ok: true })
    expect(checkHelperRoom([...open, record('X3', 'c')], 'd', 'C:/p')).toMatchObject({ ok: false, error: expect.stringContaining('3') })
  })

  it('같은 폴더에서 똑같은 명령이 이미 열려 있으면 거절한다', () => {
    const open = [record('X1', 'npm run dev')]
    expect(checkHelperRoom(open, 'npm run dev', 'C:/p')).toMatchObject({ ok: false, error: expect.stringContaining('X1') })
    expect(checkHelperRoom(open, 'npm run dev', 'C:/p/web')).toMatchObject({ ok: true })
  })
})
