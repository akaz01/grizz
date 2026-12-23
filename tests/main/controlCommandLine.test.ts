// 지휘자의 셸 명령 가운데 "묻지 않고 통과"시킬 mterm 명령 판별: 맞는 모양과 우회 시도 목록
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONTROL_COMMANDS } from '../../src/shared/control'
import { CONTROL_LINE_BODY, isControlCommandLine, MAX_CONTROL_LINE_LENGTH } from '../../src/shared/controlCommandLine'

// 시험 글에 보이지 않는 글자를 직접 쓰지 않으려고 번호로 만든다.
const char = (code: number): string => String.fromCharCode(code)
const BS = char(0x5c)
const LF = char(0x0a)
const CR = char(0x0d)
const TAB = char(0x09)

describe('isControlCommandLine: 통과하는 모양', () => {
  it.each([
    'mterm ping',
    'mterm status',
    'mterm guide',
    'mterm task-add --id T1 --title "로그인 화면" --brief-file .multiterm/runs/r-1/T1.md --files src/login,src/api',
    'mterm task-add --id T2 --title review --brief-file a/T2.md --readonly --isolate',
    'mterm wait --since 12 --timeout 25',
    `mterm send --task T1 --file C:${BS}work${BS}msg.md`,
    `mterm send --task T1 --file "C:${BS}My Project${BS}msg.md"`,
    `mterm done --summary "ok, it's done! #1 [x] ^~ a=b?" --result-file x/T1.result.md`,
    'mterm ask --to orchestrator --text "왜 그런가요? ㅎㅎ"',
    'mterm send --to "@all" --file r/msg.md',
    'mterm send --to "@idle" --file r/msg.md',
    'mterm send --task T1 --file a@b/msg.md',
    `mterm send --task T1 --file "C:${BS}x${BS}y.md"`,
    `mterm send --task T1 --text "a${BS}b"`,
    'mterm worker-limit --max 6 --why-file r/limit.why.txt',
    'mterm status --x ""'
  ])('%s', (command) => {
    expect(isControlCommandLine(command)).toBe(true)
  })

  it('CONTROL_COMMANDS의 모든 명령 이름을 받는다', () => {
    for (const name of CONTROL_COMMANDS) expect(isControlCommandLine(`mterm ${name}`), name).toBe(true)
  })

  it('길이는 500자까지', () => {
    const base = 'mterm status --text "'
    const fit = `${base}${'a'.repeat(MAX_CONTROL_LINE_LENGTH - base.length - 1)}"`
    expect(fit).toHaveLength(MAX_CONTROL_LINE_LENGTH)
    expect(isControlCommandLine(fit)).toBe(true)
    expect(isControlCommandLine(`${base}${'a'.repeat(MAX_CONTROL_LINE_LENGTH - base.length)}"`)).toBe(false)
  })
})

describe('isControlCommandLine: 우회 시도는 모두 거짓', () => {
  it.each([
    ['; 로 다른 명령', 'mterm status; Remove-Item x'],
    ['파이프', 'mterm status | iex'],
    ['파이프(따옴표 값 뒤)', 'mterm status --x "a" | iex'],
    ['명령 치환', 'mterm status $(calc)'],
    ['값 안의 명령 치환', 'mterm status --x "$(calc)"'],
    ['따옴표로 감싼 명령 이름', 'mterm "status"'],
    ['백틱', 'mterm status --x "a`b"'],
    ['&&', 'mterm status && calc'],
    ['&', 'mterm status & calc'],
    ['||', 'mterm status || calc'],
    ['리다이렉트 >', 'mterm status > out.txt'],
    ['리다이렉트 <', 'mterm status --file x < in.txt'],
    ['값 안의 $', 'mterm status --x "a$b"'],
    ['값 안의 %', 'mterm status --x "%PATH%"'],
    ['괄호', 'mterm status --x (calc)'],
    ['@( )', 'mterm status --x @(calc)'],
    ['중괄호', 'mterm status --x {calc}'],
    ['따옴표 없는 값의 $', 'mterm status --x $env:TEMP'],
    ['따옴표 없는 값의 작은따옴표', "mterm status --x 'a'"],
    ['따옴표 없는 값 안의 큰따옴표', 'mterm status --x a"b"'],
    ['닫히지 않은 따옴표', 'mterm status --x "abc'],
    ['따옴표 값 뒤에 붙은 글', 'mterm status --x "a"b'],
    ['이름 없는 값', 'mterm status --x "a" b'],
    ['줄바꿈(LF)', `mterm status${LF}calc`],
    ['끝의 줄바꿈', `mterm status${LF}`],
    ['CR', `mterm status${CR}calc`],
    ['값 안의 줄바꿈', `mterm status --x "a${LF}b"`],
    ['탭', `mterm${TAB}status`],
    ['전각 공백', `mterm${char(0x3000)}status`],
    ['줄바꿈 없는 공백(NBSP)', `mterm${char(0xa0)}status`],
    ['폭 없는 공백', `mterm status --x "a${char(0x200b)}"`],
    ['방향 바꾸는 글자', `mterm status --x "a${char(0x202e)}"`],
    ['전각 세미콜론', `mterm status --x "a${char(0xff1b)}"`],
    ['NUL', `mterm status${char(0)}`],
    ['공백 두 칸', 'mterm  status'],
    ['앞 공백', ' mterm status'],
    ['뒤 공백', 'mterm status '],
    ['대문자', 'MTERM status'],
    ['mterm.exe', 'mterm.exe status'],
    ['mterm.cmd', 'mterm.cmd status'],
    ['& 호출', '& mterm status'],
    ['경로 호출', `.${BS}mterm status`],
    ['전체 경로 호출', 'C:/x/bin/mterm.cmd status'],
    ['모르는 명령', 'mterm unknown'],
    ['명령 뒤에 붙은 글', 'mterm statusx'],
    ['명령 없음', 'mterm'],
    ['다른 프로그램', 'calc'],
    ['대문자 이름', 'mterm status --X 1'],
    ['- 하나', 'mterm status -x 1'],
    ['-- 뒤 이름 없음', 'mterm status --'],
    ['너무 긴 이름', `mterm status --${'a'.repeat(25)} 1`],
    ['- 로 시작하는 값', 'mterm status --x -1'],
    ['PowerShell 인자 멈춤 --%', 'mterm status --% & calc'],
    ['@ 로 시작하는 값: 환경 변수', 'mterm send --x @env:FOO'],
    ['@ 로 시작하는 값: 변수', 'mterm send --x @HOME'],
    ['@ 로 시작하는 값: PSVersionTable', 'mterm send --x @PSVersionTable'],
    ['따옴표 없는 @all', 'mterm send --to @all --file r/msg.md'],
    ['닫는 따옴표 앞 역슬래시', `mterm send --x "a${BS}"`],
    ['닫는 따옴표 앞 역슬래시로 경계 바꾸기', `mterm send --x "a b${BS}" --y "c d"`],
    ['역슬래시 하나뿐인 따옴표 값', `mterm send --x "${BS}"`]
  ])('%s', (_reason, command) => {
    expect(isControlCommandLine(command)).toBe(false)
  })

  it('글이 아니면 거짓', () => {
    for (const value of [undefined, null, 1, ['mterm status'], { command: 'mterm status' }]) expect(isControlCommandLine(value)).toBe(false)
  })

  it('끝에서 틀린 긴 글도 바로 판별한다 (정규식이 되짚어 가며 오래 돌지 않는다)', () => {
    const long = `mterm status${' --a --b'.repeat(60)} ;`
    const started = performance.now()
    expect(isControlCommandLine(long)).toBe(false)
    expect(performance.now() - started).toBeLessThan(100)
  })

  it('규칙 원문은 ASCII만, 작은따옴표 없이 (hook.ps1에 그대로 넣는다)', () => {
    expect(CONTROL_LINE_BODY).toMatch(/^[\x20-\x7e]+$/)
    expect(CONTROL_LINE_BODY).not.toContain("'")
  })
})

describe.skipIf(process.platform !== 'win32')('실제 PowerShell: 통과하는 모양의 @ 는 펼쳐지지 않고 글자 그대로 간다', () => {
  it.each(['powershell.exe', 'pwsh.exe'])('%s', (shell) => {
    const dir = mkdtempSync(join(tmpdir(), 'mterm-at-'))
    try {
      // mterm 대신 받은 인자를 그대로 찍는 가짜 mterm.cmd (그 폴더를 PATH 맨 앞에 둔다)
      writeFileSync(join(dir, 'mterm.cmd'), ['@echo off', 'echo [%*]', ''].join(char(13) + char(10)), 'utf8')
      const commands = ['mterm send --to "@all"', 'mterm send --x a@env:FOO', 'mterm send --x "@env:FOO"', 'mterm send --x "a @HOME b"']
      for (const command of commands) expect(isControlCommandLine(command), command).toBe(true)
      const script = ["$env:FOO = 'SECRET123'", ...commands].join('; ')
      const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script], {
        env: { ...process.env, PATH: `${dir};${process.env.PATH ?? ''}` },
        windowsHide: true
      })
      if (result.error) return // 이 컴퓨터에 그 셸이 없으면 건너뛴다
      const output = result.stdout.toString('utf8')
      expect(output).not.toContain('SECRET123')
      expect(output.split(LF).map((line) => line.trimEnd()).filter(Boolean)).toEqual([
        '[send --to @all]',
        '[send --x a@env:FOO]',
        '[send --x @env:FOO]',
        '[send --x "a @HOME b"]'
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
