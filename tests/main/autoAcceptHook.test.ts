// 자동 수락을 고른 Orchestrator를 터미널로 볼 때: hook이 실제 powershell.exe에서 앱과 같은 답을 내는지, 설정 파일이 섞이지 않는지
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { agySettings, agySettingsName } from '../../src/main/orchestration/agySettings'
import { HOOK_SETTINGS_NAME, hookArgs, hookScript, hookSettings, OrchestratorHook, runHookOnce, windowsPowerShellPath } from '../../src/main/orchestration/orchestratorHook'
import { isPlainCommand } from '../../src/shared/autoAccept'
import { KNOWN_COMMAND_BODY, SECRET_READ_BODY } from '../../src/shared/plainCommand'
import { RISKY_COMMANDS, SAFE_COMMANDS } from './autoAcceptSamples'

const POWERSHELL = windowsPowerShellPath(process.env.SystemRoot)
const dir = mkdtempSync(join(tmpdir(), 'grizz-auto-hook-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const payload = (tool: string, input: object): string => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input })

describe('hook 내용', () => {
  it('매번 묻기는 전과 똑같다', () => {
    expect(hookScript('orchestrator', 'ask')).toBe(hookScript())
    expect(hookScript()).not.toContain('automatic acceptance')
  })

  it('일꾼의 hook에는 자동 수락이 들어가지 않는다', () => {
    expect(hookScript('worker', 'all')).toBe(hookScript('worker'))
  })

  it('명령줄 길이 한도 안이다', () => {
    expect([POWERSHELL, ...hookArgs('orchestrator', 'auto')].join(' ').length).toBeLessThan(32_767)
  })

  it('모두 자동 수락만 파일·웹·MCP 도구에도 걸고, 질문 도구에는 걸지 않는다', () => {
    const matcherOf = (mode: 'ask' | 'auto' | 'all'): string => JSON.parse(hookSettings(POWERSHELL, 'orchestrator', mode)).hooks.PreToolUse[0].matcher
    expect(matcherOf('auto')).toBe(matcherOf('ask'))
    expect(matcherOf('all')).toContain('mcp__.*')
    expect(matcherOf('all')).not.toContain('AskUserQuestion')
  })

  it('고른 값마다 설정 파일이 따로다', async () => {
    const hook = new OrchestratorHook({ dir, powershellPath: POWERSHELL, selfTest: async () => true })
    const paths = await Promise.all([hook.prepare(), hook.prepare('orchestrator', 'auto'), hook.prepare('orchestrator', 'all')])
    expect(new Set(paths.map((path) => path.ok && path.data)).size).toBe(3)
    expect(readFileSync(join(dir, HOOK_SETTINGS_NAME), 'utf8')).toBe(hookSettings(POWERSHELL))
  })
})

describe.skipIf(process.platform !== 'win32')('실제 powershell.exe', () => {
  it('같은 정규식이 앱과 같은 답을 낸다 (모든 표본)', () => {
    const samples = join(dir, 'samples.json')
    const rule = join(dir, 'rule.txt')
    writeFileSync(rule, `\\A(?:${KNOWN_COMMAND_BODY})\\z`)
    // 끝까지 맞을 것 같다가 마지막에 어긋나는 긴 줄: .NET에서도 끝없이 되짚지 않아야 한다 (hook이 시간 안에 답하지 못하면 확인이 빠질 수 있다)
    const tricky = ['ls | ', 'ls ; ', 'ls "a" ', 'git add a ', 'npm run a && ', '\n'].map((part) => `ls ${part.repeat(Math.floor(900 / part.length))}!<`)
    writeFileSync(samples, JSON.stringify([...SAFE_COMMANDS, ...RISKY_COMMANDS, ...tricky]))
    const script = [
      `$samples = [System.IO.File]::ReadAllText('${samples}') | ConvertFrom-Json`,
      `$known = [System.IO.File]::ReadAllText('${rule}')`,
      `$secret = '${SECRET_READ_BODY}'`,
      `$options = 'IgnoreCase, CultureInvariant'`,
      "($samples | ForEach-Object { if ([regex]::IsMatch($_, $known, $options) -and -not [regex]::IsMatch($_, $secret, $options)) { '0' } else { '1' } }) -join ''"
    ].join('\r\n')
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const startedAt = performance.now()
    const { stdout } = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8', windowsHide: true })
    // 앱이 정규식 전에 따로 보는 것(따옴표 앞의 역슬래시)은 정규식만으로도 묻게 된다
    expect(stdout.trim()).toBe([...SAFE_COMMANDS, ...RISKY_COMMANDS, ...tricky].map((command) => (isPlainCommand(command) ? '0' : '1')).join(''))
    expect(performance.now() - startedAt).toBeLessThan(20_000)
  }, 60_000)

  it('hook이 고른 값대로 답한다', async () => {
    const auto = hookArgs('orchestrator', 'auto')
    const all = hookArgs('orchestrator', 'all')
    mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true })
    for (const file of ['vitest', 'vitest.cmd', 'tsc.cmd']) writeFileSync(join(dir, 'node_modules', '.bin', file), '')
    const inProject = (command: string): string => JSON.stringify({ hook_event_name: 'PreToolUse', cwd: dir, tool_name: 'PowerShell', tool_input: { command } })
    const answers = await Promise.all([
      runHookOnce(POWERSHELL, auto, payload('PowerShell', { command: 'npm test', description: '시험' })),
      runHookOnce(POWERSHELL, auto, payload('Bash', { command: 'git push' })),
      runHookOnce(POWERSHELL, auto, payload('PowerShell', { command: 'cat src\\a.ts' })),
      runHookOnce(POWERSHELL, auto, payload('Bash', { command: 'cat src\\a.ts' })),
      runHookOnce(POWERSHELL, auto, payload('PowerShell', { command: 'npm run --silent deploy' })),
      runHookOnce(POWERSHELL, auto, payload('Bash', { command: String.raw`echo \"; calc #"` })),
      runHookOnce(POWERSHELL, auto, payload('PowerShell', { command: 'git commit -m "고침: 합계"' })),
      runHookOnce(POWERSHELL, auto, payload('PowerShell', { command: 'npm test 2>$null' })),
      runHookOnce(POWERSHELL, auto, payload('Bash', { command: 'npm test 2>$null' })),
      runHookOnce(POWERSHELL, auto, inProject('npx vitest run')),
      runHookOnce(POWERSHELL, auto, payload('Bash', { command: 'npm test > /dev/null 2>&1 && git log --format="%h | %s" | head -5' })),
      runHookOnce(POWERSHELL, auto, payload('Bash', { command: 'git log --format=%h|calc' })),
      runHookOnce(POWERSHELL, auto, inProject('npx tsc --noEmit')),
      runHookOnce(POWERSHELL, auto, inProject('cd src; npx vitest run')),
      runHookOnce(POWERSHELL, auto, payload('PowerShell', { command: 'echo hi > \\DEV\\null' })),
      runHookOnce(POWERSHELL, auto, payload('Bash', { command: 'npm test', other: true })),
      runHookOnce(POWERSHELL, auto, payload('Monitor', { command: 'npm test' })),
      runHookOnce(POWERSHELL, auto, payload('Bash', { command: '' })),
      runHookOnce(POWERSHELL, auto, '{'),
      runHookOnce(POWERSHELL, all, payload('Bash', { command: 'git push' })),
      runHookOnce(POWERSHELL, all, payload('Write', { file_path: 'a.ts' }))
    ])
    expect(answers).toEqual(['allow', 'ask', 'allow', 'ask', 'ask', 'ask', 'allow', 'allow', 'ask', 'allow', 'allow', 'ask', 'ask', 'ask', 'ask', 'ask', 'ask', 'ask', 'ask', 'allow', 'allow'])
  }, 60_000)
})

describe('agy 권한 설정', () => {
  const read = (mode: 'ask' | 'auto' | 'all') => JSON.parse(agySettings('orchestrator', ['C:\\Temp'], mode)).permissions

  it('자동 수락은 되돌리기 어려운 명령과 지키는 폴더를 묻고, 모두 자동 수락은 묻지 않는다', () => {
    expect(read('auto').ask[0]).toMatch(/^command\(regex:\(\?is\)\.\*/)
    expect(read('auto').ask).toEqual(expect.arrayContaining(['write_file(.git)', 'write_file(C:\\Temp)', 'mcp(*)']))
    expect(read('all').ask).toEqual([])
    // 파일 쓰기는 지시문 폴더만: 나머지는 agy가 묻는다
    expect(read('auto').allow.filter((rule: string) => rule.startsWith('write_file'))).toEqual(['write_file(.multiterm/runs)'])
    expect(read('all').allow).toContain('write_file(*)')
  })

  it('일꾼에게는 적용하지 않고, 파일 이름은 고른 값마다 다르다', () => {
    expect(agySettings('worker', [], 'all')).toBe(agySettings('worker', []))
    expect(new Set((['ask', 'auto', 'all'] as const).map((mode) => agySettingsName('orchestrator', mode))).size).toBe(3)
    expect(agySettingsName('worker', 'all')).toBe(agySettingsName('worker', 'ask'))
  })
})
