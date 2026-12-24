// 터미널로 보는 Claude 지휘자의 hook: 설정 내용, 실제 powershell.exe로 돌린 판별 결과, 자체 확인, 띄울 때마다 다시 쓰기
// (Claude는 띄우지 않는다)
import { spawn } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  HOOK_SETTINGS_NAME,
  hookArgs,
  hookScript,
  hookSettings,
  OrchestratorHook,
  runHookOnce,
  selfTestHook,
  windowsPowerShellPath
} from '../../src/main/orchestration/orchestratorHook'

const POWERSHELL = windowsPowerShellPath(process.env.SystemRoot)
const LF = String.fromCharCode(0x0a)
/** Windows 명령줄 최대 길이 */
const MAX_WINDOWS_COMMAND_LINE = 32_767

describe('hook 내용', () => {
  it('스크립트는 ASCII만이고, 셸 도구 이름을 확인하며, 출력하지 못하면 종료 코드 2로 막는다', () => {
    const script = hookScript()
    expect(script).toMatch(/^[\x09\x0a\x0d\x20-\x7e]+$/)
    expect(script).toContain("$tool -ceq 'PowerShell' -or $tool -ceq 'Bash'")
    expect(script).toContain('trap { exit 2 }')
    expect(script).toMatch(/catch \{[\s\S]*exit 2[\s\S]*\}[\s\S]*exit 0$/)
  })

  it('스크립트는 파일이 아니라 -EncodedCommand 인자에 들어 있고, 명령줄 길이 한도 안이다', () => {
    const args = hookArgs()
    expect(args.slice(0, -1)).toEqual(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand'])
    expect(Buffer.from(args.at(-1) ?? '', 'base64').toString('utf16le')).toBe(hookScript())
    const commandLine = [POWERSHELL, ...args].join(' ').length
    expect(commandLine).toBeLessThan(MAX_WINDOWS_COMMAND_LINE / 2)
  })

  it('설정은 명령 실행 도구(PowerShell·Bash·Monitor·REPL)에 exec 형태로 hook을 건다', () => {
    expect(JSON.parse(hookSettings(POWERSHELL))).toEqual({
      hooks: {
        PreToolUse: [{ matcher: 'PowerShell|Bash|Monitor|REPL', hooks: [{ type: 'command', command: POWERSHELL, args: hookArgs() }] }]
      }
    })
  })
})

describe('OrchestratorHook.prepare (띄우기 직전)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mterm hook 한글 '))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('설정 파일을 쓰고, 지휘자가 고쳐 놓아도 다음에 띄울 때 다시 쓴다. 자체 확인은 한 번만 한다', async () => {
    const selfTest = vi.fn(async () => true)
    const hook = new OrchestratorHook({ dir, powershellPath: POWERSHELL, selfTest })
    const settingsPath = join(dir, HOOK_SETTINGS_NAME)
    expect(await hook.prepare()).toEqual({ ok: true, data: settingsPath })
    writeFileSync(settingsPath, '{"hooks":{}}', 'utf8')
    expect(await hook.prepare()).toEqual({ ok: true, data: settingsPath })
    expect(readFileSync(settingsPath, 'utf8')).toBe(hookSettings(POWERSHELL))
    expect(selfTest).toHaveBeenCalledTimes(1)
    expect(selfTest).toHaveBeenCalledWith(POWERSHELL, hookArgs(), 'orchestrator', 'ask')
  })

  it('자체 확인이 실패하면 쉬운 말 오류 (채팅으로 쓰라는 안내). 결과는 기억한다', async () => {
    const selfTest = vi.fn(async () => false)
    const hook = new OrchestratorHook({ dir, powershellPath: POWERSHELL, selfTest })
    expect(await hook.prepare()).toMatchObject({ ok: false, error: expect.stringContaining('채팅으로 보기') })
    expect(await hook.prepare()).toMatchObject({ ok: false })
    expect(selfTest).toHaveBeenCalledTimes(1)
  })

  it('powershell.exe를 찾지 못하면 자체 확인이 실패한다', async () => {
    expect(await selfTestHook(join(dir, 'no-such-powershell.exe'), hookArgs())).toBe(false)
  })
})

describe.skipIf(process.platform !== 'win32')('hook을 실제 powershell.exe로 돌리기', () => {
  let args: string[] = []
  beforeAll(() => {
    args = hookArgs()
  })

  /** hook을 돌려 종료 코드와 표준 출력(바이트)을 받는다 */
  function runHook(input: string): Promise<{ code: number | null; stdout: Buffer }> {
    return new Promise((resolve, reject) => {
      const child = spawn(POWERSHELL, args, { windowsHide: true })
      const chunks: Buffer[] = []
      child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
      child.on('error', reject)
      child.on('close', (code) => resolve({ code, stdout: Buffer.concat(chunks) }))
      child.stdin.end(Buffer.from(input, 'utf8'))
    })
  }

  const payload = (command: unknown, tool = 'PowerShell'): string =>
    JSON.stringify({ session_id: 's', hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command, description: '확인' } })

  it('이 컴퓨터에서 자체 확인이 통과한다 (mterm → allow, 일반 명령 → ask)', async () => {
    expect(await selfTestHook(POWERSHELL, args)).toBe(true)
    expect(await runHookOnce(POWERSHELL, args, payload('mterm status', 'Bash'))).toBe('allow')
  }, 60_000)

  it(
    '엄격한 모양의 mterm 명령(셸 도구)만 allow, 그 밖은 ask. 늘 종료 코드 0, BOM 없는 출력',
    async () => {
      const cases: [string, string][] = [
        [payload('mterm status'), 'allow'],
        [payload('mterm task-add --id T1 --title "한글 제목" --brief-file .multiterm/runs/r-1/T1.md --readonly'), 'allow'],
        [payload('mterm send --to "@all" --file r/m.md', 'Bash'), 'allow'],
        [payload('mterm status', 'Monitor'), 'ask'],
        [payload('mterm status', 'powershell'), 'ask'],
        [payload('Get-ChildItem'), 'ask'],
        [payload('Remove-Item -Recurse 한글폴더'), 'ask'],
        [payload('mterm status; calc'), 'ask'],
        [payload('mterm send --x @env:FOO'), 'ask'],
        [payload(`mterm status${LF}`), 'ask'],
        [payload(['mterm status']), 'ask'],
        [JSON.stringify({ tool_name: 'PowerShell' }), 'ask'],
        ['{ this is not json', 'ask'],
        ['', 'ask']
      ]
      const results = await Promise.all(cases.map(([input]) => runHook(input)))
      results.forEach(({ code, stdout }, index) => {
        const [input, expected] = cases[index]
        expect(code, input).toBe(0)
        expect(stdout[0], input).toBe('{'.charCodeAt(0))
        const output = JSON.parse(stdout.toString('utf8')) as { hookSpecificOutput: Record<string, string> }
        expect(output.hookSpecificOutput, input).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: expected })
      })
    },
    60_000
  )

  it('답을 내보내지 못하면(표준 출력에 쓸 수 없음) 종료 코드 2로 도구 호출을 막는다', async () => {
    // 읽기 전용으로 연 파일을 표준 출력으로 준다: 쓰기가 실패한다.
    const dir = mkdtempSync(join(tmpdir(), 'mterm-hook-out-'))
    const outFile = join(dir, 'out.txt')
    writeFileSync(outFile, '', 'utf8')
    const readOnly = openSync(outFile, 'r')
    try {
      const code = await new Promise<number | null>((resolve, reject) => {
        const child = spawn(POWERSHELL, args, { windowsHide: true, stdio: ['pipe', readOnly, 'ignore'] })
        child.on('error', reject)
        child.on('close', resolve)
        child.stdin?.end(Buffer.from(payload('mterm status'), 'utf8'))
      })
      expect(code).toBe(2)
      expect(readFileSync(outFile, 'utf8')).toBe('')
    } finally {
      closeSync(readOnly)
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
