import { IS_MAC } from '../../src/shared/platform'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { resolveShellLaunch, type ShellEnvironment } from '../../src/main/pty/shell'

const GIT_BASH = 'C:\\Program Files\\Git\\bin\\bash.exe'
const BASH_RUN_THEN_STAY = 'eval "$MULTITERM_COMMAND"; exec bash --login -i'

function fakeEnv(available: Record<string, string>, existingFiles: string[] = []): ShellEnvironment {
  return {
    findExecutable: (name) => available[name] ?? null,
    fileExists: (path) => existingFiles.includes(path)
  }
}

describe('resolveShellLaunch', () => {
  it('PowerShell 7(pwsh)이 있으면 pwsh를 쓴다', () => {
    const result = resolveShellLaunch('powershell', undefined, fakeEnv({ 'pwsh.exe': 'C:\\pwsh\\pwsh.exe' }))
    expect(result).toEqual({ ok: true, data: { file: 'C:\\pwsh\\pwsh.exe', args: ['-NoLogo'] } })
  })

  it('pwsh가 없으면 Windows 기본 powershell.exe로 대신한다', () => {
    const result = resolveShellLaunch('powershell', undefined, fakeEnv({}))
    expect(result).toEqual({ ok: true, data: { file: 'powershell.exe', args: ['-NoLogo'] } })
  })

  it('명령이 있으면 PowerShell이 실행 후에도 닫히지 않게 -NoExit를 붙인다', () => {
    const result = resolveShellLaunch('powershell', 'claude', fakeEnv({}))
    expect(result).toEqual({
      ok: true,
      data: { file: 'powershell.exe', args: ['-NoLogo', '-NoExit', '-Command', 'claude'] }
    })
  })

  it('cmd는 따옴표가 깨지지 않도록 명령줄을 한 문자열로 넘긴다', () => {
    const result = resolveShellLaunch('cmd', 'claude "a b"', fakeEnv({}))
    expect(result).toEqual({ ok: true, data: { file: 'cmd.exe', args: '/S /K "claude "a b""' } })
  })

  it('Git Bash를 기본 설치 위치에서 찾는다', () => {
    const result = resolveShellLaunch('gitbash', undefined, fakeEnv({}, [GIT_BASH]))
    expect(result).toEqual({ ok: true, data: { file: GIT_BASH, args: ['--login', '-i'] } })
  })

  it('Git Bash 명령은 환경 변수로 넘겨서 &, # 같은 문자가 있어도 셸이 남는다', () => {
    const result = resolveShellLaunch('gitbash', 'npm run dev & # 서버', fakeEnv({}, [GIT_BASH]))
    expect(result).toEqual({
      ok: true,
      data: {
        file: GIT_BASH,
        args: ['--login', '-i', '-c', BASH_RUN_THEN_STAY],
        env: { MULTITERM_COMMAND: 'npm run dev & # 서버' }
      }
    })
  })

  it('stayOpen=false면 명령(AI)이 끝날 때 셸도 끝난다 (지휘의 일꾼 탭)', () => {
    const env = fakeEnv({ 'pwsh.exe': 'C:\\pwsh.exe' }, [GIT_BASH])
    const ps = resolveShellLaunch('powershell', 'claude', env, false)
    expect(ps.ok && ps.data.args).toEqual(['-NoLogo', '-Command', 'claude'])
    const cmd = resolveShellLaunch('cmd', 'claude', env, false)
    expect(cmd.ok && cmd.data.args).toBe('/S /C "claude"')
    const bash = resolveShellLaunch('gitbash', 'claude', env, false)
    expect(bash.ok && bash.data.args).toEqual(['--login', '-i', '-c', 'eval "$MULTITERM_COMMAND"'])
  })

  it('Git Bash가 없으면 쉬운 안내 문장을 돌려준다', () => {
    const result = resolveShellLaunch('gitbash', undefined, fakeEnv({}))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('Git Bash')
  })

  it('줄바꿈이 섞인 명령은 거부한다', () => {
    const result = resolveShellLaunch('powershell', 'claude\nrm -rf /', fakeEnv({}))
    expect(result.ok).toBe(false)
  })
})

describe('cmd 명령줄 (실제 cmd.exe로 무해한 echo만 실행)', () => {
  // 보이는 명령: "echo" A & echo "B & echo INJECTED"  (/S 없이 /C 로 넘기면 INJECTED 만 실행된다)
  const QUOTE = String.fromCharCode(34)
  const shown = `${QUOTE}echo${QUOTE} A & echo ${QUOTE}B & echo INJECTED${QUOTE}`

  it.skipIf(IS_MAC)('따옴표로 시작하는 명령도 보인 그대로 실행한다', () => {
    const launch = resolveShellLaunch('cmd', shown, fakeEnv({}), false)
    if (!launch.ok || typeof launch.data.args !== 'string') throw new Error('cmd launch must be a command line string')
    expect(launch.data.args).toBe(`/S /C ${QUOTE}${shown}${QUOTE}`)
    const run = spawnSync('cmd.exe', [launch.data.args], { windowsVerbatimArguments: true, encoding: 'utf8' })
    const lines = run.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    expect(lines).toEqual(['A', `${QUOTE}B & echo INJECTED${QUOTE}`])
  })
})
