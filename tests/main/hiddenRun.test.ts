// mterm exec 실행기: 셸별 실행 방법, 통로 환경 변수 빼기, 출력 끝 64KB, 실제 실행(종료 코드·한글·시간 초과로 자식 트리만 끄기).
import { IS_MAC } from '../../src/shared/platform'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { cmdOutputEncoding, hiddenPowerShell } from '../../src/main/orchestration/codexSetup'
import {
  decodeOutput,
  encodingForCodePage,
  hiddenShellProgram,
  killProcessTree,
  MAX_EXEC_OUTPUT_BYTES,
  OutputTail,
  publicEnv,
  runHidden,
  type HiddenLaunch,
  type HiddenRunDeps
} from '../../src/main/orchestration/hiddenRun'
import { findGitBash, createSystemShellEnvironment } from '../../src/main/pty/shell'

const SYSTEM_ROOT = process.env.SystemRoot ?? 'C:/Windows'
const POWERSHELL = join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const COMSPEC = join(SYSTEM_ROOT, 'System32', 'cmd.exe')
const GIT_BASH = findGitBash(createSystemShellEnvironment())
const temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'grizz-hidden-run-')))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

const CMD_ENCODING = await cmdOutputEncoding(COMSPEC)
const programs = { powershell: POWERSHELL, gitBash: GIT_BASH, comspec: COMSPEC, cmdEncoding: CMD_ENCODING }

function deps(extraEnv: Record<string, string> = {}, killed: number[] = []): HiddenRunDeps {
  return {
    program: (shell, command) => hiddenShellProgram(shell, command, programs),
    env: { ...process.env, ...extraEnv },
    killTree: (pid) => {
      killed.push(pid)
      killProcessTree(pid, SYSTEM_ROOT)
    }
  }
}

const launch = (command: string, extra: Partial<HiddenLaunch> = {}): HiddenLaunch => ({ command, cwd: temp, shell: 'powershell', timeoutMs: 30_000, ...extra })

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('hiddenShellProgram', () => {
  it('PowerShell은 늘 전체 경로로 실행한다 (이름만 주면 프로젝트 폴더에 놓인 가짜 powershell.exe가 먼저 잡힌다)', () => {
    expect(hiddenPowerShell({ findExecutable: () => null, fileExists: () => false })).toBe(POWERSHELL)
    expect(hiddenPowerShell({ findExecutable: () => 'C:/tools/pwsh.exe', fileExists: () => false })).toBe('C:/tools/pwsh.exe')
  })

  it('PowerShell: 프로필 없이, 묻지 않는 모드로, 출력은 UTF-8로', () => {
    const program = hiddenShellProgram('powershell', 'Write-Output hi', programs)
    expect(program).toMatchObject({ file: POWERSHELL, verbatim: false })
    expect(program?.args.slice(0, 4)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'])
    expect(program?.args[4]).toMatch(/OutputEncoding.*; Write-Output hi$/)
  })

  it('cmd: /d /s /c 와 바깥 따옴표 한 쌍, 명령줄은 그대로 넘긴다 (앞에 아무것도 붙이지 않는다)', () => {
    expect(hiddenShellProgram('cmd', 'echo "a b"', { ...programs, cmdEncoding: 'euc-kr' })).toEqual({
      file: COMSPEC,
      args: ['/d', '/s', '/c', '"echo "a b""'],
      verbatim: true,
      legacyEncoding: 'euc-kr'
    })
  })

  it('출력 읽기: UTF-8이면 그대로, 아니면 콘솔 코드 페이지로', () => {
    expect(encodingForCodePage(949)).toBe('euc-kr')
    expect(encodingForCodePage(1252)).toBe('windows-1252')
    expect(encodingForCodePage(437)).toBeNull()
    const cp949 = Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]) // "한글" (CP949)
    expect(decodeOutput(cp949, 'euc-kr')).toBe('한글')
    expect(decodeOutput(Buffer.from('한글', 'utf8'), 'euc-kr')).toBe('한글')
    expect(decodeOutput(cp949, 'no-such-encoding')).toContain(String.fromCharCode(0xfffd))
  })

  it('Git Bash: 명령은 환경 변수로 넘기고, 없으면 null', () => {
    const program = hiddenShellProgram('gitbash', 'echo "$HOME"; ls', { ...programs, gitBash: 'C:/Git/bin/bash.exe' })
    expect(program).toMatchObject({ env: { GRIZZ_EXEC_COMMAND: 'echo "$HOME"; ls' } })
    expect(program?.args.join(' ')).not.toContain('ls')
    expect(hiddenShellProgram('gitbash', 'ls', { ...programs, gitBash: null })).toBeNull()
  })
})

describe('publicEnv와 OutputTail', () => {
  it('통로 환경 변수(대소문자 무시)와 앱 내부 변수는 뺀다', () => {
    const env = publicEnv({ PATH: 'p', MULTITERM_TOKEN: 't', multiterm_pipe: 'x', Multiterm_Tab: 'y', ELECTRON_RUN_AS_NODE: '1', HOME: undefined })
    expect(env).toEqual({ PATH: 'p' })
  })

  it('끝부분 64KB만 남기고 잘렸다고 알린다. 자른 자리의 깨진 글자는 뗀다', () => {
    const tail = new OutputTail(8)
    tail.push(Buffer.from('abc'))
    expect([tail.text(), tail.truncated]).toEqual(['abc', false])
    tail.push(Buffer.from('defghij'))
    expect([tail.text(), tail.truncated]).toEqual(['cdefghij', true])
    const korean = new OutputTail(4)
    korean.push(Buffer.from('가나', 'utf8')) // 6바이트 → 앞 2바이트를 버려 첫 글자가 깨진다
    expect(korean.text()).toBe('나')
    expect(MAX_EXEC_OUTPUT_BYTES).toBe(65536)
  })
})

// PowerShell·cmd로 돌리는 것은 Windows에서만. 맥의 zsh로 같은 것을 보는 시험은 macTerminal.test.ts에 있다.
describe('runHidden (실제 실행)', () => {
  it.skipIf(IS_MAC)('PowerShell: 출력(한글)과 종료 코드를 돌려준다', async () => {
    const result = await runHidden(launch('Write-Output 실행-OK; [Console]::Error.WriteLine("에러-줄"); exit 3'), deps())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data).toMatchObject({ exitCode: 3, truncated: false, timedOut: false, stopped: false })
    expect(result.data.output).toContain('실행-OK')
    expect(result.data.output).toContain('에러-줄')
  }, 60_000)

  it.skipIf(IS_MAC)('통로 환경 변수(MULTITERM_*)는 명령 안에서 보이지 않는다', async () => {
    const result = await runHidden(launch('Write-Output "[$env:MULTITERM_TOKEN][$env:KEEP_ME]"'), deps({ MULTITERM_TOKEN: 'secret', KEEP_ME: 'yes' }))
    expect(result.ok && result.data.output).toContain('[][yes]')
  }, 60_000)

  it.skipIf(IS_MAC)('cmd: 출력(한글을 쓸 수 있는 콘솔이면 한글)과 종료 코드', async () => {
    // 영어 Windows처럼 콘솔의 코드 페이지에 한글이 없으면 cmd가 스스로 ?로 바꿔 쓴다 (앱이 되살릴 수 없다)
    const text = CMD_ENCODING === 'euc-kr' || CMD_ENCODING === 'utf-8' ? '한글-OK' : 'text-OK'
    const result = await runHidden(launch(`echo ${text}& exit /b 4`, { shell: 'cmd' }), deps())
    expect(result.ok && result.data.exitCode).toBe(4)
    expect(result.ok && result.data.output).toContain(text)
  }, 60_000)

  it.skipIf(!GIT_BASH)('Git Bash: 출력과 종료 코드', async () => {
    const result = await runHidden(launch('echo bash-OK; exit 5', { shell: 'gitbash' }), deps())
    expect(result.ok && result.data.exitCode).toBe(5)
    expect(result.ok && result.data.output).toContain('bash-OK')
  }, 60_000)

  it.skipIf(IS_MAC)('출력이 64KB를 넘으면 끝부분만 돌려주고 truncated', async () => {
    const result = await runHidden(launch("Write-Output ('x' * 70000); Write-Output END-MARK"), deps())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.truncated).toBe(true)
    expect(Buffer.byteLength(result.data.output)).toBeLessThanOrEqual(MAX_EXEC_OUTPUT_BYTES)
    expect(result.data.output).toContain('END-MARK')
  }, 60_000)

  it.skipIf(IS_MAC)('시간이 다 되면 우리가 만든 프로세스 트리(손자 포함)만 끄고 timedOut', async () => {
    const pidFile = join(temp, 'grandchild.pid')
    const killed: number[] = []
    const inner = `Set-Content -Path $env:PIDFILE -Value $PID; Start-Sleep 60`
    const command = `& '${POWERSHELL}' -NoProfile -Command '${inner}'`
    const started = Date.now()
    const result = await runHidden(launch(command, { timeoutMs: 4_000 }), deps({ PIDFILE: pidFile }, killed))
    expect(Date.now() - started).toBeLessThan(20_000)
    expect(result).toMatchObject({ ok: true, data: { timedOut: true, exitCode: null } })
    expect(killed).toHaveLength(1)
    expect(existsSync(pidFile)).toBe(true)
    const grandchild = Number(readFileSync(pidFile, 'utf8').trim())
    await expect.poll(() => isAlive(grandchild) || isAlive(killed[0]), { timeout: 10_000 }).toBe(false)
    expect(isAlive(process.pid)).toBe(true) // 시험을 돌리는 프로세스는 그대로
  }, 60_000)

  it.skipIf(IS_MAC)('셸이 이미 끝났으면 그 뒤 시간 초과가 와도 끄지 않는다 (번호가 다른 프로세스에 다시 쓰일 수 있다)', async () => {
    const killed: number[] = []
    // 손자가 8초 동안 출력 통로를 쥐고 있다가 스스로 끝난다: 셸은 1초 안팎에 끝나고, 시간 초과(2.5초)는 그 뒤·출력 마감(끝난 뒤 2초) 전에 온다.
    const command = 'cmd /c "start /b powershell -NoProfile -Command Start-Sleep 8"; Write-Output early-exit'
    // 손자가 시험 폴더를 붙잡아 지우기에 실패하지 않게, 다른 폴더(TEMP)에서 돌린다.
    const result = await runHidden(launch(command, { timeoutMs: 2_500, cwd: tmpdir() }), deps({}, killed))
    expect(killed).toEqual([])
    expect(result).toMatchObject({ ok: true, data: { exitCode: 0, timedOut: false } })
    expect(result.ok && result.data.output).toContain('early-exit')
  }, 60_000)

  it.skipIf(IS_MAC)('지휘가 끝나면(신호) 끄고 stopped, 이미 끝난 신호면 실행하지 않는다', async () => {
    const controller = new AbortController()
    const running = runHidden(launch('Start-Sleep 60'), deps(), controller.signal)
    setTimeout(() => controller.abort(), 1_500)
    expect(await running).toMatchObject({ ok: true, data: { stopped: true, timedOut: false, exitCode: null } })
    expect(await runHidden(launch('Write-Output x'), deps(), controller.signal)).toMatchObject({ ok: false })
  }, 60_000)

  it('셸 프로그램이 없으면(Git Bash 없음) 실행하지 않고 오류', async () => {
    const none: HiddenRunDeps = { ...deps(), program: () => null }
    expect(await runHidden(launch('ls', { shell: 'gitbash' }), none)).toMatchObject({ ok: false, error: expect.stringContaining('Git Bash') })
  })
})
