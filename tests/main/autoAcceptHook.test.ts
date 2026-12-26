// 자동 수락을 고른 Orchestrator를 터미널로 볼 때: 실제 powershell.exe의 hook이 앱에 묻고 앱의 답을 그대로 내는지, 설정 파일이 섞이지 않는지
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createControlAnswerer, newPipePath, startControlServer, type ControlServer } from '../../src/main/control/controlServer'
import { ControlTokens } from '../../src/main/control/controlTokens'
import { agySettings, agySettingsName, KNOWN_LINE } from '../../src/main/orchestration/agySettings'
import { HOOK_SETTINGS_NAME, hookArgs, hookScript, hookSettings, OrchestratorHook, runHookOnce, windowsPowerShellPath } from '../../src/main/orchestration/orchestratorHook'
import { ScriptApproval } from '../../src/main/orchestration/scriptApproval'
import type { WorkspaceState } from '../../src/shared/workspace'
import { REVIEWED_AGAIN, REVIEWED_FOURTH, REVIEWED_LAST, REVIEWED_OUTSIDE } from './outsideReviewed'
import { OUTSIDE } from './outsideSamples'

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
    expect(timeoutOf('auto')).toBeGreaterThan(240)
    expect([timeoutOf('ask'), timeoutOf('all')]).toEqual([undefined, undefined])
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
    // 앱에 물을 수 없으면 모두 자동 수락도 묻는다
    expect(await runHookOnce(POWERSHELL, hookArgs('orchestrator', 'all'), payload('Bash', { command: 'npm test' }))).toBe('ask')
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
      // 프로젝트 밖의 일은 모두 자동 수락에서도 묻는다
      [all, payload('Bash', { command: 'rm -r src' }), 'allow'],
      [all, payload('Bash', { command: 'git push' }, tmpdir()), 'ask'],
      [all, payload('Bash', { command: 'cat ../a.txt' }), 'ask'],
      [all, payload('PowerShell', { command: 'Get-Content $env:USERPROFILE\\a.txt' }), 'ask'],
      [all, payload('PowerShell', { command: 'Remove-Item HKCU:\\Software\\A' }), 'ask'],
      [all, payload('Bash', { command: 'npm i -g left-pad' }), 'ask'],
      [all, payload('Write', { file_path: join(dir, 'b.ts'), content: `${'가'.repeat(60_000)}"'\n` }), 'allow'],
      [all, payload('Write', { file_path: join(tmpdir(), 'b.ts'), content: 'a' }), 'ask'],
      [all, payload('Edit', { file_path: '~/a.ts', old_string: 'a', new_string: 'b' }), 'ask'],
      [all, payload('Read', { file_path: 'C:\\Windows\\win.ini' }), 'ask'],
      [all, payload('Grep', { pattern: 'a', path: '..' }), 'ask'],
      [all, payload('mcp__mail__send', { to: ['a@b.c'], body: '안녕' }), 'allow'],
      [all, payload('mcp__files__read', { deep: { paths: [{ path: 'C:\\Users\\a.txt' }] } }), 'ask'],
      [all, payload('Bash', { command: `echo ${'a'.repeat(5000)}` }), 'allow'],
      [all, '{', 'ask']
    ]
    const answers = await Promise.all(cases.map(([args, input]) => runHookOnce(POWERSHELL, args, input)))
    expect(cases.map(([, input], index) => [input, answers[index]])).toEqual(cases.map(([, input, answer]) => [input, answer]))
  }, 60_000)
})

describe('agy의 모두 자동 수락 명령', () => {
  const project = 'C:\\work\\shop'
  const rules = (mode: 'auto' | 'all', links: readonly string[] = [], hasSecrets = false): { allow: string[]; ask: string[] } => JSON.parse(agySettings('orchestrator', [], mode, { path: project, links, hasSecrets })).permissions
  /** agy(Go)의 (?is)와 \\x{HHHH}를 JavaScript 모양으로 바꿔 견준다 */
  const matches = (rule: string, line: string): boolean => {
    const body = /^command\(regex:(.*)\)$/s.exec(rule)?.[1]
    if (body === undefined) return false
    const flags = /^\(\?([is]+)\)/.exec(body)
    return new RegExp(`^(?:${body.slice(flags?.[0].length ?? 0).replace(/\\x\{([0-9A-F]{4})\}/g, String.raw`\u$1`)})$`, flags?.[1] ?? '').test(line)
  }
  const accepts = (line: string, links?: readonly string[]): boolean => {
    const { allow, ask } = rules('all', links)
    return allow.some((rule) => matches(rule, line)) && !ask.some((rule) => matches(rule, line))
  }

  it('안의 일은 묻지 않는다', () => {
    const inside = [
      ...['npm test', 'npm install left-pad', 'npm run deploy', 'npm publish', 'git push', 'git push -u origin work', 'git checkout -b work/a', 'git add -A && git commit -m "고침: 합계와 배송비"'],
      ...['rm -r docs', 'rm src/a.ts', 'mv src/a.ts docs/b.ts', 'mkdir -p docs/new', 'cd src && npm test', 'node scripts/build.js --out docs', 'cat C:/work/shop/src/a.ts', 'cat "C:\\work\\shop\\src\\a.ts"', 'mterm status']
    ]
    expect(inside.filter((line) => !accepts(line))).toEqual([])
  })

  it('밖의 일과 모르는 것은 묻는다', () => {
    const fill = (text: string): string => text.replaceAll('{P}', project).replaceAll('{p}', 'C:/work/shop').replaceAll('{m}', '/c/work/shop')
    for (const shell of ['gitbash', 'powershell', 'cmd'] as const) expect([...REVIEWED_OUTSIDE[shell], ...REVIEWED_AGAIN[shell], ...REVIEWED_LAST[shell], ...REVIEWED_FOURTH[shell], 'cp docs/a.json .claude/settings.local.json'].filter((line) => accepts(line, ['linked', 'd2\\link'])), shell).toEqual([])
    for (const shell of ['gitbash', 'powershell', 'cmd'] as const) expect(OUTSIDE[shell].map(fill).filter((line) => accepts(line, ['linked'])), shell).toEqual([])
  })

  it('묻는 규칙이나 저절로 도는 명령을 정하는 설정이 든 줄과, 무엇을 고치는지 모르는 패치는 묻는다', () => {
    const asked = ['cp docs/a .npmrc', 'mv docs/a .git/hooks/pre-commit', 'rm -r .codex', 'cp docs/a .mcp.json', 'mkdir _agents', 'cp docs/a CLAUDE~1/settings.json', 'touch .gemini/settings.json', 'npm test && cp docs/a .agents/x.md', 'cp docs/a .git/commondir', 'cp docs/a .git/rebase-merge/git-rebase-todo']
    expect(asked.filter((line) => accepts(line))).toEqual([])
    // 전에 넓게 허락해 둔 것도 다시 묻게, 허락하지 않는 데 그치지 않고 묻기에도 맞아야 한다
    expect([...asked, 'git apply docs/a.patch', 'git am docs/a.patch'].filter((line) => !rules('all').ask.some((rule) => matches(rule, line)))).toEqual([])
    expect(['rm src/user_agent.ts', 'cat .gitignore', 'git add .github', 'rm src/agents/a.ts'].filter((line) => !accepts(line))).toEqual([])
    for (const place of ['.git', '.claude', '.codex', '.gemini', '.mcp.json', '.npmrc', '.agents']) expect(rules('all').ask, place).toContain(`write_file(${place})`)
  })

  it('옵션의 값도 프로젝트 안이어야 한다', () => {
    const outside = ['git diff --output "/ProgramData/x.txt"', 'git diff --output "D:x.txt"', 'git diff --output "C:/work/shop copy/x"', 'gh pr create --title "a" --body-file "/ProgramData/a.txt"', 'gh release download -D "/a b"', 'pnpm install --dir "/a"', 'npm pack --pack-destination "/a"']
    expect(outside.filter((line) => accepts(line))).toEqual([])
    expect(['git diff --output docs/x.txt', 'gh pr create --title "합계 고침" --body "a: b"', 'npm pack --pack-destination docs'].filter((line) => !accepts(line))).toEqual([])
  })

  it('저장소가 프로젝트보다 위에서 시작하면 파일을 바꾸거나 보여 주는 git을 묻는다', () => {
    for (const mode of ['auto', 'all'] as const) {
      const { allow, ask } = JSON.parse(agySettings('orchestrator', [], mode, { path: project, links: [], hasSecrets: false, isRepositoryAbove: true })).permissions as { allow: string[]; ask: string[] }
      const isAsked = (line: string): boolean => !allow.some((rule) => matches(rule, line)) || ask.some((rule) => matches(rule, line))
      expect(['git add -A', 'git commit -am "x"', 'git diff', 'git -C src diff', 'git pull', 'git merge dev', 'git log --binary', 'git log --patch-with-stat', 'git log --unified=5', 'git status -v', 'git status -sv', 'git status --verbose'].filter((line) => !isAsked(line)), mode).toEqual([])
      expect(['git status', 'git status -sb', 'git log --oneline', 'npm test'].filter(isAsked), mode).toEqual([])
    }
  })

  it('규칙 하나가, 전에 진짜 agy로 돌려 본 자동 수락의 규칙보다 길지 않다', () => {
    const limit = `command(regex:${KNOWN_LINE})`.length
    for (const mode of ['auto', 'all'] as const) for (const rule of [...rules(mode, ['linked'], true).allow, ...rules(mode, ['linked'], true).ask]) expect(rule.length).toBeLessThanOrEqual(limit)
  })

  it('Go가 읽는 문법만 쓴다 (앞뒤 보기와 되부르기 없음)', () => {
    for (const mode of ['auto', 'all'] as const) {
      const { allow, ask } = rules(mode, ['linked'], true)
      for (const rule of [...allow, ...ask]) for (const banned of [/\(\?[=!<]/, /\\[1-9]/, /\\u/]) expect(rule).not.toMatch(banned)
    }
  })

  it('자동 수락: 켤 때 비밀이 있던 프로젝트에서는 폴더 전체 찾기와 git diff·show를, 밖을 가리키는 링크가 있으면 그 이름을 묻는다', () => {
    const asks = (line: string, hasSecrets: boolean, links: readonly string[] = []): boolean => rules('auto', links, hasSecrets).ask.some((rule) => matches(rule, line))
    for (const line of ['git diff', 'git show', 'git log -p', 'git grep KEY', 'grep -rn KEY src', 'rg KEY']) expect([asks(line, true), asks(line, false)], line).toEqual([true, false])
    expect(['git status', 'git log --oneline', 'npm test'].some((line) => asks(line, true))).toBe(false)
    expect([asks('cat linked/a.txt', false, ['linked']), asks('cat linked/a.txt', false)]).toEqual([true, false])
  })
})

describe('agy 권한 설정', () => {
  const read = (mode: 'ask' | 'auto' | 'all') => JSON.parse(agySettings('orchestrator', ['C:\\Temp'], mode)).permissions

  it('자동 수락은 되돌리기 어려운 명령과 지키는 폴더를 묻고, 모두 자동 수락은 프로젝트 밖만 묻는다', () => {
    expect(read('auto').ask[0]).toMatch(/^command\(regex:\(\?is\)\.\*/)
    expect(read('auto').ask).toEqual(expect.arrayContaining(['write_file(.git)', 'write_file(C:\\Temp)', 'mcp(*)']))
    // MCP 도구와 브라우저는 무엇을 여는지 규칙으로 볼 수 없다
    expect(read('all').ask).toEqual(expect.arrayContaining(['mcp(*)', 'execute_url(*)']))
    // 파일 쓰기는 지시문 폴더만: 나머지는 agy가 묻는다
    expect(read('auto').allow.filter((rule: string) => rule.startsWith('write_file'))).toEqual(['write_file(.multiterm/runs)'])
    // 모두 자동 수락도 프로젝트 폴더만. 어디인지 모르면 agy가 묻는다
    expect(read('all').allow).not.toContain('write_file(*)')
    expect(JSON.parse(agySettings('orchestrator', ['C:\\Temp'], 'all', { path: 'C:\\work\\shop', links: ['linked'], hasSecrets: false })).permissions).toMatchObject({
      allow: expect.arrayContaining(['write_file(C:\\work\\shop)']),
      ask: expect.arrayContaining(['write_file(C:\\Temp)', 'write_file(C:\\work\\shop\\linked)'])
    })
  })

  it('agy는 Windows 임시 폴더와 링크 너머를 묻지 않고 읽으므로, 지휘자가 그곳을 읽을 때 묻게 한다', () => {
    for (const mode of ['ask', 'auto', 'all'] as const) expect(read(mode).ask, mode).toContain('read_file(C:\\Temp)')
    for (const mode of ['auto', 'all'] as const) {
      const { ask } = JSON.parse(agySettings('orchestrator', [], mode, { path: 'C:\\work\\shop', links: ['linked'], hasSecrets: false })).permissions
      expect(ask, mode).toContain('read_file(C:\\work\\shop\\linked)')
    }
  })

  it('아래 폴더의 설정 자리도 하나씩 적고, 다 적지 못하면 프로젝트 쓰기를 허락하지 않는다 (agy의 쓰기 규칙은 별표를 받지 않는다)', () => {
    const rulesFor = (nested: readonly string[] | null, mode: 'auto' | 'all' = 'all'): { allow: string[]; ask: string[] } => JSON.parse(agySettings('orchestrator', [], mode, { path: 'C:\\work\\shop', links: [], hasSecrets: false, nested })).permissions
    for (const mode of ['auto', 'all'] as const) expect(rulesFor(['web\\.npmrc'], mode).ask, mode).toContain('write_file(C:\\work\\shop\\web\\.npmrc)')
    expect([rulesFor([]).allow.includes('write_file(C:\\work\\shop)'), rulesFor(null).allow.includes('write_file(C:\\work\\shop)')]).toEqual([true, false])
  })

  it('일꾼에게는 적용하지 않고, 파일 이름은 고른 값마다 다르다', () => {
    expect(agySettings('worker', [], 'all')).toBe(agySettings('worker', []))
    expect(new Set((['ask', 'auto', 'all'] as const).map((mode) => agySettingsName('orchestrator', mode))).size).toBe(3)
    expect(agySettingsName('worker', 'all')).toBe(agySettingsName('worker', 'ask'))
    // 모두 자동 수락의 규칙에는 프로젝트 폴더가 들어가므로 프로젝트마다 따로 둔다
    expect(agySettingsName('orchestrator', 'all', 'C:\\a')).not.toBe(agySettingsName('orchestrator', 'all', 'C:\\b'))
  })
})
