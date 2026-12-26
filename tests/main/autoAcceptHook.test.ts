// 자동 수락을 고른 Orchestrator를 터미널로 볼 때: 실제 powershell.exe의 hook이 앱에 묻고 앱의 답을 그대로 내는지, 설정 파일이 섞이지 않는지
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createControlAnswerer, newPipePath, startControlServer, type ControlServer } from '../../src/main/control/controlServer'
import { ControlTokens } from '../../src/main/control/controlTokens'
import { agySettings, agySettingsName } from '../../src/main/orchestration/agySettings'
import { HOOK_SETTINGS_NAME, hookArgs, hookScript, hookSettings, OrchestratorHook, runHookOnce, windowsPowerShellPath } from '../../src/main/orchestration/orchestratorHook'
import { ScriptApproval } from '../../src/main/orchestration/scriptApproval'
import type { WorkspaceState } from '../../src/shared/workspace'

const POWERSHELL = windowsPowerShellPath(process.env.SystemRoot)
/** Claude Code가 받는 hook 명령줄의 한도. 7,905자는 되고 8,405자는 막혔다 (2.1.358에서 잰 값). 막히면 셸 도구가 모두 막힌다 */
const CLAUDE_HOOK_LIMIT = 7900
const dir = mkdtempSync(join(tmpdir(), 'grizz-auto-hook-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const payload = (tool: string, input: object, cwd = dir): string => JSON.stringify({ hook_event_name: 'PreToolUse', cwd, tool_name: tool, tool_input: input })

describe('hook 내용', () => {
  it('매번 묻기는 전과 똑같다', () => {
    expect(hookScript('orchestrator', 'ask')).toBe(hookScript())
    expect(hookScript()).not.toContain('automatic acceptance')
  })

  it('일꾼의 hook에는 자동 수락이 들어가지 않는다', () => {
    expect(hookScript('worker', 'all')).toBe(hookScript('worker'))
  })

  it('앱의 막대에서 답할 시간을 넉넉히 준다 (자동 수락만)', () => {
    const timeoutOf = (mode: 'ask' | 'auto' | 'all'): unknown => JSON.parse(hookSettings(POWERSHELL, 'orchestrator', mode)).hooks.PreToolUse[0].hooks[0].timeout
    expect([timeoutOf('auto'), timeoutOf('all')].every((seconds) => Number(seconds) > 240)).toBe(true)
    expect(timeoutOf('ask')).toBeUndefined()
  })

  it('어느 값을 골라도 Claude Code가 받는 길이 안이다 (넘으면 셸 도구가 모두 막힌다)', () => {
    const lengths = (['ask', 'auto', 'all'] as const).map((mode) => [POWERSHELL, ...hookArgs('orchestrator', mode)].join(' ').length)
    for (const length of [...lengths, [POWERSHELL, ...hookArgs('worker')].join(' ').length]) expect(length).toBeLessThan(CLAUDE_HOOK_LIMIT)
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
  let server: ControlServer | null = null
  let looked: string[] = []
  const before = { pipe: process.env.MULTITERM_PIPE, token: process.env.MULTITERM_TOKEN }
  const auto = hookArgs('orchestrator', 'auto')

  beforeEach(async () => {
    looked = []
    const tokens = new ControlTokens()
    const workspace: WorkspaceState = {
      version: 1,
      projects: [{ id: 'p1', name: 'shop', path: dir }],
      tabs: [{ id: 't1', projectId: 'p1', title: '지휘', kind: 'claude', role: 'orchestrator', runId: 'r-0000abcd', autoAccept: 'auto' }],
      activeProjectId: 'p1',
      activeTabIds: {}
    }
    const approval = new ScriptApproval({
      scripts: {
        check: async (_runId, { command }) => {
          looked.push(command)
          return command.includes('changed') ? { reason: '바뀐 스크립트예요', keys: [] } : null
        },
        allow: async () => {}
      },
      prompter: { ask: async (request) => (request.kind === 'command' && request.command.includes('denied') ? 'declined' : 'timeout'), cancelGroup: () => {} },
      workspace: () => workspace
    })
    const answer = createControlAnswerer(tokens, () => ({
      workspace,
      runningTabIds: new Set(),
      appVersion: '0.1.0',
      orchestration: null,
      checkHook: (grant, args, caller) => approval.answerHook(grant, args, caller)
    }))
    server = await startControlServer({ pipePath: newPipePath(), answer })
    process.env.MULTITERM_PIPE = server.pipePath
    process.env.MULTITERM_TOKEN = tokens.issue({ tabId: 't1', role: 'orchestrator', runId: 'r-0000abcd' })
  })
  afterEach(async () => {
    await server?.close()
    if (before.pipe === undefined) delete process.env.MULTITERM_PIPE
    else process.env.MULTITERM_PIPE = before.pipe
    if (before.token === undefined) delete process.env.MULTITERM_TOKEN
    else process.env.MULTITERM_TOKEN = before.token
  })

  it('바뀐 스크립트를 실행하면 앱의 막대에서 고른 대로 답하고, 통로가 없으면 사용자에게 묻는다', async () => {
    const run = (command: string): Promise<string | null> => runHookOnce(POWERSHELL, auto, payload('Bash', { command }))
    expect(await Promise.all(['node same.js', 'node changed.js', 'node changed-denied.js', 'git push', 'mterm status'].map(run))).toEqual(['allow', 'ask', 'deny', 'ask', 'allow'])
    // 되돌리기 어려운 명령과 mterm은 스크립트를 볼 것도 없다
    expect([...looked].sort()).toEqual(['node changed-denied.js', 'node changed.js', 'node same.js'])
    await server?.close()
    expect(await Promise.all(['git status', 'mterm status'].map(run))).toEqual(['ask', 'allow'])
    delete process.env.MULTITERM_PIPE
    expect(await run('npm test')).toBe('ask')
  }, 60_000)

  it('hook이 고른 값대로 답한다', async () => {
    const all = hookArgs('orchestrator', 'all')
    mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true })
    mkdirSync(join(dir, 'src'), { recursive: true })
    for (const file of ['vitest', 'vitest.cmd', 'tsc.cmd']) writeFileSync(join(dir, 'node_modules', '.bin', file), '')
    const cases: [args: string[], input: string, answer: string][] = [
      [auto, payload('PowerShell', { command: 'npm test', description: '시험' }), 'allow'],
      [auto, payload('Bash', { command: 'git push' }), 'ask'],
      [auto, payload('PowerShell', { command: 'cat src\\a.ts' }), 'allow'],
      [auto, payload('Bash', { command: 'cat src\\a.ts' }), 'ask'],
      [auto, payload('PowerShell', { command: 'npm run --silent deploy' }), 'ask'],
      [auto, payload('Bash', { command: String.raw`echo \"; calc #"` }), 'ask'],
      [auto, payload('PowerShell', { command: 'git commit -m "고침: 합계"' }), 'allow'],
      [auto, payload('PowerShell', { command: 'npm test 2>$null' }), 'allow'],
      [auto, payload('Bash', { command: 'npm test 2>$null' }), 'ask'],
      [auto, payload('PowerShell', { command: 'npx vitest run' }), 'allow'],
      [auto, payload('Bash', { command: 'npm test > /dev/null 2>&1 && git log --format="%h | %s" | head -5' }), 'allow'],
      [auto, payload('Bash', { command: 'git log --format=%h|calc' }), 'ask'],
      [auto, payload('PowerShell', { command: 'npx tsc --noEmit' }), 'ask'],
      [auto, payload('PowerShell', { command: 'cd src; npx vitest run' }), 'ask'],
      // npx는 셸이 있는 폴더에서 도구를 찾는다
      [auto, payload('PowerShell', { command: 'npx vitest run' }, join(dir, 'src')), 'ask'],
      // 셸이 프로젝트 밖에 있으면 상대 경로도 밖이다
      [auto, payload('Bash', { command: 'cat a.txt' }, tmpdir()), 'ask'],
      [auto, payload('Bash', { command: 'npm test', other: true }), 'ask'],
      [auto, payload('Monitor', { command: 'npm test' }), 'ask'],
      [auto, payload('Bash', { command: '' }), 'ask'],
      [auto, payload('Bash', { command: `echo ${'a'.repeat(5000)}` }), 'ask'],
      [auto, '{', 'ask'],
      [all, payload('Bash', { command: 'git push' }), 'allow'],
      [all, payload('Write', { file_path: 'a.ts' }), 'allow'],
      [all, payload('Write', { file_path: '~/a.ts' }), 'ask'],
      [all, payload('Bash', { command: 'cat ~/.bashrc' }), 'ask'],
      [all, payload('PowerShell', { command: 'cat $env:USERPROFILE\\a' }), 'ask'],
      [all, payload('Bash', { command: 'ls' }, tmpdir()), 'ask']
    ]
    const answers = await Promise.all(cases.map(([args, input]) => runHookOnce(POWERSHELL, args, input)))
    expect(cases.map(([, input], index) => [input, answers[index]])).toEqual(cases.map(([, input, answer]) => [input, answer]))
  }, 60_000)
})

describe('agy 권한 설정', () => {
  const read = (mode: 'ask' | 'auto' | 'all') => JSON.parse(agySettings('orchestrator', ['C:\\Temp'], mode)).permissions

  it('자동 수락은 되돌리기 어려운 명령과 지키는 폴더를 묻고, 모두 자동 수락은 프로젝트 밖일 수 있는 것만 묻는다', () => {
    expect(read('auto').ask[0]).toMatch(/^command\(regex:\(\?is\)\.\*/)
    expect(read('auto').ask).toEqual(expect.arrayContaining(['write_file(.git)', 'write_file(C:\\Temp)', 'mcp(*)']))
    expect(read('all').ask).toEqual([expect.stringMatching(/^command\(regex:/), 'write_file(C:\\Temp)', 'mcp(*)'])
    // 파일 쓰기는 지시문 폴더만: 나머지는 agy가 묻는다
    expect(read('auto').allow.filter((rule: string) => rule.startsWith('write_file'))).toEqual(['write_file(.multiterm/runs)'])
    expect(read('all').allow).toContain('write_file(.)')
    expect(read('all').allow).not.toContain('write_file(*)')
  })

  it('일꾼에게는 적용하지 않고, 파일 이름은 고른 값마다 다르다', () => {
    expect(agySettings('worker', [], 'all')).toBe(agySettings('worker', []))
    expect(new Set((['ask', 'auto', 'all'] as const).map((mode) => agySettingsName('orchestrator', mode))).size).toBe(3)
    expect(agySettingsName('worker', 'all')).toBe(agySettingsName('worker', 'ask'))
  })
})
