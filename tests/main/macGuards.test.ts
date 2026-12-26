// 맥의 명령 확인: zsh 자동 수락 판정, Codex의 읽기 명령과 패치, 실제로 돌린 hook 프로그램
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createControlAnswerer, newPipePath, startControlServer, type ControlServer } from '../../src/main/control/controlServer'
import { ControlTokens } from '../../src/main/control/controlTokens'
import { foldName } from '../../src/main/hostPath'
import { acceptsTool, isPlainProjectFile } from '../../src/main/orchestration/acceptRules'
import { CODEX_HOOK_FALLBACK_DENY, codexHooksConfig, CodexOrchestratorGuard, codexTabEnv, findProjectCodexConfig, resolveHookCommand, runCodexHookOnce } from '../../src/main/orchestration/codexOrchestratorGuard'
import { codexHookVerdict, type HookContext } from '../../src/main/orchestration/codexHookRules'
import { macClaudeHookArgs, macCodexHookLauncher, macHookCommand, MAC_HOOK_SHELL } from '../../src/main/orchestration/macHooks'
import { isMacReadOnlyCommand } from '../../src/main/orchestration/macReadOnly'
import { OrchestratorHook, runHookOnce } from '../../src/main/orchestration/orchestratorHook'
import { ScriptApproval } from '../../src/main/orchestration/scriptApproval'
import { isPlainCommand } from '../../src/shared/autoAccept'
import { definitionActions } from '../../src/shared/scriptRuns'
import type { WorkspaceState } from '../../src/shared/workspace'
import { RISKY_COMMANDS, RISKY_ZSH_COMMANDS, SAFE_COMMANDS } from './autoAcceptSamples'

const isMac = process.platform === 'darwin'
const PROJECT = '/Users/me/shop'
/** PowerShell에만 있는 이름을 쓴 표본 */
const FOR_POWERSHELL = /(?:^|\| *)(?:Get|Select)-/

describe('zsh 명령의 자동 수락', () => {
  it.each(SAFE_COMMANDS.filter((command) => !FOR_POWERSHELL.test(command)))('묻지 않는다: %s', (command) => {
    expect(isPlainCommand(command, PROJECT, 'zsh')).toBe(true)
  })

  it.each([...RISKY_COMMANDS, ...RISKY_ZSH_COMMANDS])('묻는다: %s', (command) => {
    expect(isPlainCommand(command, PROJECT, 'zsh')).toBe(false)
  })

  it('보통 명령 뒤에 위험한 것을 이어도 묻는다', () => {
    for (const risky of RISKY_ZSH_COMMANDS) for (const joint of ['; ', ' && ', '\n', ' | ']) expect(isPlainCommand(`npm test${joint}${risky}`, PROJECT, 'zsh'), risky).toBe(false)
  })

  it('프로젝트의 전체 경로는 글자가 똑같을 때만 알아본다', () => {
    const plain = (command: string, project = PROJECT): boolean => isPlainCommand(command, project, 'zsh')
    expect(['cat /Users/me/shop/src/a.ts', 'cd /Users/me/shop && npm test', 'cat "/Users/me/shop/docs/my note.md"'].map((command) => plain(command))).toEqual([true, true, true])
    expect(plain('cat /Users/me/SHOP/src/a.ts')).toBe(false)
    // 빈칸이 든 경로는 따옴표 안에서만
    expect([plain('cat "/Users/me/my shop/a.ts"', '/Users/me/my shop'), plain('cat /Users/me/my shop/a.ts', '/Users/me/my shop')]).toEqual([true, false])
    // 디스크가 풀어 쓴 한글로 돌려주어도 같은 폴더다
    expect(plain('cat /Users/me/가게/a.ts', '/Users/me/가게'.normalize('NFD'))).toBe(true)
    expect([plain('cat /a.ts', '/'), plain('cat /Users/a.ts', '/Users')]).toEqual([false, false])
  })
})

describe('지키는 이름', () => {
  it('모양만 다른 같은 이름을 알아본다', () => {
    expect(['.GIT', '.hu\u017fky', '.\u212aube', '.g\u200cit'].map(foldName)).toEqual(['.git', '.husky', '.kube', '.git'])
  })

  it.runIf(isMac)('프로젝트의 파일을 고칠 때 그 이름에 속지 않는다', () => {
    const project = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-names-')))
    try {
      for (const name of ['.hu\u017fky/pre-commit', '.\u017fsh/config', '.g\u200cit/config', '.GIT/config', '.env:x']) expect(isPlainProjectFile(project, join(project, name)), name).toBe(false)
      expect(isPlainProjectFile(project, join(project, 'src', '가게.ts'))).toBe(true)
      expect(acceptsTool('auto', 'PowerShell', { command: 'npm test' }, project)).toBe(false)
      expect(acceptsTool('auto', 'Bash', { command: 'npm test' }, project)).toBe(true)
    } finally {
      rmSync(project, { recursive: true, force: true })
    }
  })
})

describe('Codex의 읽기 명령 (맥)', () => {
  const reads = (command: string, cwd = PROJECT): boolean => isMacReadOnlyCommand(command, { root: PROJECT, cwd })

  it.each(['pwd', 'cat /Users/me/shop/README.md', 'cat -n "/Users/me/shop/docs/한글 문서.md"', 'head -n 20 /Users/me/shop/a.ts', 'tail -5 /Users/me/shop/a.ts', 'ls -la /Users/me/shop', 'ls /Users/me/shop/.multiterm/runs/r-1', 'rg -n login /Users/me/shop/src', "rg 'TODO later' /Users/me/shop/src /Users/me/shop/docs", 'wc -l /Users/me/shop/a.ts'])(
    '통과한다: %s',
    (command) => expect(reads(command)).toBe(true)
  )

  it.each([
    // 돌 폴더를 알 수 없으므로 상대 경로와 경로 없는 명령
    'cat README.md', 'cat ./a', 'ls', 'rg foo', 'cat', 'head -n 20', 'cat -n',
    // 밖
    'cat /etc/hosts', 'cat /Users/me/shop2/a', 'cat /Users/me/shop/../a', 'cat //etc/hosts', 'cat /Users/me/shop/a /etc/hosts', 'rg x /Users/me/shop /etc', 'ls /', 'ls /Users/me/SHOP',
    // 막는 곳
    'cat /Users/me/shop/.codex/config.toml', 'cat /Users/me/shop/.CODEX/config.toml', 'cat /Users/me/shop/.multiterm/mailbox/a', 'ls /Users/me/shop/.multiterm', 'rg x /Users/me/shop/.multiterm',
    // 인자
    'tail -f /Users/me/shop/a', 'tail -F /Users/me/shop/a', 'ls -R /Users/me/shop', 'ls -laR /Users/me/shop', "rg --pre calc /Users/me/shop", "rg '--pre' calc /Users/me/shop", "rg '-uuu' x /Users/me/shop", 'rg -f /Users/me/shop/a /Users/me/shop', 'rg -z x /Users/me/shop', "cat '-n' /Users/me/shop/a", 'head -n x /Users/me/shop/a', 'head -n -n /Users/me/shop/a', 'rg -- x /Users/me/shop',
    // 셸 문법
    'cat /Users/me/shop/*.ts', 'cat /Users/me/shop/a; calc', 'cat /Users/me/shop/a | sh', 'cat /Users/me/shop/a > b', 'cat $HOME/a', 'cat ~/a', 'cat `calc`', 'cat =calc', String.raw`cat /Users/me/shop/a\ b`, 'cat /Users/me/shop/a\ncalc', '"cat" /Users/me/shop/a', 'CAT /Users/me/shop/a', 'constructor /Users/me/shop/a', 'rm /Users/me/shop/a', 'find /Users/me/shop', 'git -C /Users/me/shop status', 'cat /Users/me/shop/a.', 'cat /Users/me/shop/a\u202e'
  ])('막는다: %s', (command) => expect(reads(command)).toBe(false))

  it('돌 폴더가 프로젝트 밖이거나 rg 설정이 있으면 막는다', () => {
    expect([reads('pwd', '/'), reads('pwd', '/Users/me/shop/../x'), reads('pwd', 'C:\\proj')]).toEqual([false, false, false])
    expect(isMacReadOnlyCommand('rg x /Users/me/shop', { root: PROJECT, cwd: PROJECT, hasRipgrepConfig: true })).toBe(false)
    expect(isMacReadOnlyCommand('pwd', null)).toBe(false)
  })

  it('합친 한글과 풀어 쓴 한글을 같은 폴더로 보고, 합치면 사라지는 막는 글자는 놓치지 않는다', () => {
    const forms = ['NFC', 'NFD'].map((form) => '/Users/me/가게'.normalize(form))
    for (const root of forms) {
      for (const path of forms) expect(isMacReadOnlyCommand(`cat ${path}/a.md`, { root, cwd: root })).toBe(true)
      expect(isMacReadOnlyCommand(`cat ${forms[1]}/.codex/a`, { root, cwd: root })).toBe(false)
    }
    for (const mark of ['>', '<', '=']) expect(reads(`cat /Users/me/shop/a ${mark}\u0338b`), mark).toBe(false)
  })

  it('링크를 따라간 곳이 밖이거나 막는 곳이면 막는다', () => {
    const realPath = (path: string): string | null =>
      path.startsWith('/Users/me/shop/link') ? path.replace('/Users/me/shop/link', '/etc') : path.startsWith('/Users/me/shop/conf') ? path.replace('/shop/conf', '/shop/.codex') : path
    const linked = (command: string): boolean => isMacReadOnlyCommand(command, { root: PROJECT, cwd: PROJECT, realPath })
    expect(['cat /Users/me/shop/a', 'cat /Users/me/shop/link/hosts', 'cat /Users/me/shop/conf/config.toml'].map(linked)).toEqual([true, false, false])
  })
})

describe('Codex의 파일 고치기 (맥)', () => {
  const context: HookContext = { platform: 'darwin', root: PROJECT }
  const decide = (header: string, cwd: unknown = PROJECT, extra: Partial<HookContext> = {}): string =>
    codexHookVerdict(JSON.stringify({ tool_name: 'apply_patch', tool_input: { command: ['*** Begin Patch', header, '+x', '*** End Patch'].join('\n') }, cwd }), { ...context, ...extra })?.decision ?? 'none'

  it('프로젝트 안의 보통 파일과 지휘 폴더는 판정하지 않는다', () => {
    for (const path of ['a.md', 'src/가게.ts', '/Users/me/shop/docs/x.md', '.multiterm/runs/r-1/T1.md']) expect(decide(`*** Add File: ${path}`), path).toBe('none')
  })

  it.each(['../a', '/etc/x', '/Users/me/shop2/a', '//Users/me/shop/a', '.codex/hooks.json', '.CODEX/a', 'sub/.git/config', '.g\u200cit/config', '.multiterm/mailbox/a', '.multiterm/.gitignore', 'a\\..\\b', 'C:\\x', 'a:b', '~/x/../..', '/Users/me/SHOP/a', '.git./config'])(
    '막는다: %s',
    (path) => expect(decide(`*** Add File: ${path}`)).toBe('deny')
  )

  it('풀어 쓴 한글 이름의 프로젝트에서도 파일을 고칠 수 있다', () => {
    const [joined, split] = ['NFC', 'NFD'].map((form) => '/Users/me/가게'.normalize(form))
    for (const root of [joined, split]) for (const path of [joined, split]) expect(decide(`*** Add File: ${path}/a.md`, root, { root })).toBe('none')
    expect(decide(`*** Add File: ${joined}/.codex/a`, split, { root: split })).toBe('deny')
  })

  it('돌 폴더나 프로젝트 폴더가 이상하거나, 링크를 따라가면 밖이면 막는다', () => {
    expect([decide('*** Add File: a', '/'), decide('*** Add File: a', PROJECT, { root: undefined }), decide('*** Add File: a', PROJECT, { root: 'C:\\proj' })]).toEqual(['deny', 'deny', 'deny'])
    const realPath = (path: string): string | null => (path === '/Users/me/shop/link' ? '/etc' : path === PROJECT ? path : null)
    expect([decide('*** Add File: link/a', PROJECT, { realPath }), decide('*** Add File: new/a', PROJECT, { realPath })]).toEqual(['deny', 'none'])
  })
})

describe('package.json의 실행 내용 (맥은 sh로 실행한다)', () => {
  const files = (definition: string): string[] => definitionActions(definition).flatMap((action) => (action.kind === 'file' && !/\.(com|exe|bat|cmd)$/.test(action.path) ? [action.path] : []))
  it.runIf(isMac)('폴더를 적은 프로그램과 . 으로 부르는 파일도 스크립트로 본다', () => {
    expect([files('./gen'), files('A=1 B=2 tools/gen --all'), files('. ./env.sh && vite'), files('source env.sh'), files('A=1 ./gen.sh')]).toEqual([['./gen'], ['tools/gen'], ['./env.sh'], ['env.sh'], ['./gen.sh']])
    expect(files('vite build')).toEqual([])
  })
})

describe('hook을 띄우는 명령', () => {
  it('Codex에 줄 경로는 빈칸 앞에 역슬래시를 넣고, 다른 특수 글자는 받지 않는다', async () => {
    const path = '/Users/me/Library/Application Support/Grizz/bin/grizz-codex-hook'
    expect(await resolveHookCommand(path, '/bin/zsh', 'darwin')).toBe('/Users/me/Library/Application\\ Support/Grizz/bin/grizz-codex-hook')
    expect(codexHooksConfig(macHookCommand(path) ?? '')).toContain(`command='/Users/me/Library/Application\\ Support/Grizz/bin/grizz-codex-hook'`)
    for (const bad of ["/a'b", '/a$b', '/a;b', '/a\\ b', '/a"b', '/가/b', 'a/b', `/${'a'.repeat(170)}`]) expect(macHookCommand(bad), bad).toBeNull()
    for (const bad of ['/a b', '/a\\;b', '/a\\', '/a\nb']) expect(codexHooksConfig(bad), bad).toBeNull()
  })

  it('판정 프로그램이 죽으면 지휘자는 막고, 일꾼은 아무 결정도 하지 않는다', () => {
    const paths = { executable: '/A b/Grizz', script: '/A b/claudeHook.js' }
    expect(macClaudeHookArgs(paths, 'orchestrator', 'auto')).toEqual(['-c', expect.stringMatching(/NODE_OPTIONS= "\$0" "\$@" \|\| exit 2$/), paths.executable, paths.script, 'orchestrator', 'auto'])
    expect(macClaudeHookArgs(paths, 'worker', 'ask')[1]).toMatch(/exit 0$/)
  })
})

// 빌드된 hook(out/main)을 앱 실행 파일(Electron)로 돌린다
const ELECTRON = resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
const CLAUDE_HOOK = resolve('out/main/claudeHook.js')
const CODEX_HOOK = resolve('out/main/codexHook.js')
const canRun = isMac && [ELECTRON, CLAUDE_HOOK, CODEX_HOOK].every((file) => existsSync(file))

describe.runIf(canRun)('실제로 돌린 hook', () => {
  let root = ''
  let project = ''
  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'grizz hook ')))
    project = join(root, 'shop')
    mkdirSync(join(project, 'src'), { recursive: true })
    writeFileSync(join(project, 'README.md'), 'hi')
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  describe('Codex', () => {
    const guardWith = (home: string): CodexOrchestratorGuard =>
      new CodexOrchestratorGuard({ binDir: join(home, 'bin'), paths: { executable: ELECTRON, script: CODEX_HOOK }, codexHomes: [join(homedir(), '.codex')], comspec: '/bin/zsh' })
    const judge = (command: string, tool = 'Bash', hook = `${join(root, 'home', 'bin', 'grizz-codex-hook').replaceAll(' ', '\\ ')}`) =>
      runCodexHookOnce(hook, JSON.stringify({ tool_name: tool, tool_input: { command }, cwd: project }), { comspec: '/bin/zsh', cwd: project, env: { ...process.env, ...codexTabEnv(project) } })

    it('준비를 통과하고, 표본을 제대로 판정한다', async () => {
      const ready = await guardWith(join(root, 'home')).prepare(project)
      expect(ready).toMatchObject({ ok: true, data: { root: project } })
      expect(await Promise.all([judge('mterm status'), judge('pwd'), judge('rm README.md'), judge('cat README.md'), judge('x', 'web_search')])).toEqual(['none', 'none', 'deny', 'deny', 'deny'])
    }, 60_000)

    it('판정 프로그램이 없거나, 도중에 죽거나, 아무 말 없이 끝나면 막음 판정을 대신 낸다', async () => {
      const launcher = join(root, 'broken')
      const half = join(root, 'half.sh')
      writeFileSync(half, '#!/bin/sh\nprintf half\nexit 3\n')
      chmodSync(half, 0o755)
      for (const executable of [join(root, "no'such"), half, '/usr/bin/true']) {
        writeFileSync(launcher, macCodexHookLauncher({ executable, script: 'x' }, CODEX_HOOK_FALLBACK_DENY))
        chmodSync(launcher, 0o755)
        expect(await judge('rm x', 'Bash', launcher.replaceAll(' ', '\\ '))).toBe('deny')
      }
    }, 30_000)

    it('셸 설정이 글을 찍는 컴퓨터에서는 띄우지 않는다 (Codex가 막음 판정을 읽지 못한다)', async () => {
      const noisy = join(root, 'noisy')
      mkdirSync(noisy)
      writeFileSync(join(noisy, '.zshenv'), 'echo 안녕\n')
      const before = process.env.ZDOTDIR
      process.env.ZDOTDIR = noisy
      try {
        expect(await guardWith(join(root, 'home2')).prepare(project)).toMatchObject({ ok: false })
      } finally {
        if (before === undefined) delete process.env.ZDOTDIR
        else process.env.ZDOTDIR = before
      }
    }, 60_000)

    it('프로젝트와 그 위 폴더의 .codex를 찾고, 사용자 홈의 것은 뺀다', async () => {
      const home = join(root, 'me')
      mkdirSync(join(home, '.codex'), { recursive: true })
      mkdirSync(join(home, 'app'))
      symlinkSync(join(home, 'app'), join(root, 'link'))
      const homes = [join(home, '.codex'), join(homedir(), '.codex')]
      expect(await findProjectCodexConfig(join(home, 'app'), homes)).toBeNull()
      expect(await findProjectCodexConfig(join(root, 'link'), [join(homedir(), '.codex')])).toBe(join(home, '.codex'))
    })
  })

  describe('Claude', () => {
    let server: ControlServer | null = null
    let isWaiting = false
    let withdrawn: () => void = () => {}
    const before = { pipe: process.env.MULTITERM_PIPE, token: process.env.MULTITERM_TOKEN }
    beforeEach(async () => {
      const tokens = new ControlTokens()
      const workspace: WorkspaceState = {
        version: 1,
        projects: [{ id: 'p1', name: 'shop', path: project }],
        tabs: [{ id: 't1', projectId: 'p1', title: '지휘', kind: 'claude', role: 'orchestrator', runId: 'r-0000abcd', autoAccept: 'auto' }],
        activeProjectId: 'p1',
        activeTabIds: {}
      }
      const approval = new ScriptApproval({
        scripts: { check: async (_run, { command }) => (/changed|waiting/.test(command) ? { reason: '바뀐 스크립트예요', keys: [] } : null), allow: async () => {} },
        prompter: {
          ask: async (request) => {
            if (request.kind !== 'command' || !/waiting|denied/.test(request.command)) return 'timeout'
            if (request.command.includes('denied')) return 'declined'
            isWaiting = true
            return new Promise((done) => (withdrawn = () => done('unavailable')))
          },
          cancelGroup: () => withdrawn()
        },
        workspace: () => workspace
      })
      const answer = createControlAnswerer(tokens, () => ({ workspace, runningTabIds: new Set(), appVersion: '0', orchestration: null, checkHook: (grant, args, caller) => approval.answerHook(grant, args, caller) }))
      server = await startControlServer({ pipePath: newPipePath(), answer })
      process.env.MULTITERM_PIPE = server.pipePath
      process.env.MULTITERM_TOKEN = tokens.issue({ tabId: 't1', role: 'orchestrator', runId: 'r-0000abcd' })
    })
    afterEach(async () => {
      await server?.close()
      for (const [name, value] of [['MULTITERM_PIPE', before.pipe], ['MULTITERM_TOKEN', before.token]] as const) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    })

    const paths = { executable: ELECTRON, script: CLAUDE_HOOK }
    const run = (role: 'orchestrator' | 'worker', mode: 'ask' | 'auto' | 'all', input: string): Promise<string | null> => runHookOnce(MAC_HOOK_SHELL, macClaudeHookArgs(paths, role, mode), input)
    const call = (command: unknown, tool = 'Bash', cwd = project): string => JSON.stringify({ hook_event_name: 'PreToolUse', cwd, tool_name: tool, tool_input: { command } })

    it('설정 파일을 쓰고 자체 확인을 통과한다', async () => {
      const hook = new OrchestratorHook({ dir: join(root, 'data'), powershellPath: '', mac: paths })
      const ready = await Promise.all([hook.prepare(), hook.prepare('orchestrator', 'auto'), hook.prepare('orchestrator', 'all'), hook.prepare('worker')])
      expect(ready.map(({ ok }) => ok)).toEqual([true, true, true, true])
      const settings = JSON.parse(readFileSync(join(root, 'data', 'orchestrator-settings.json'), 'utf8'))
      expect(settings.hooks.PreToolUse[0].hooks[0]).toEqual({ type: 'command', command: '/bin/sh', args: macClaudeHookArgs(paths, 'orchestrator', 'ask') })
    }, 60_000)

    it('부른 셸만 꺼져도 판정 프로그램이 따라 끝나 앱이 물음을 거둔다', async () => {
      const shell = spawn(MAC_HOOK_SHELL, macClaudeHookArgs(paths, 'orchestrator', 'auto'), { stdio: ['pipe', 'ignore', 'ignore'] })
      shell.stdin.end(call('node waiting.js'))
      await vi.waitFor(() => expect(isWaiting).toBe(true), { timeout: 10_000 })
      const isWithdrawn = new Promise<void>((done) => {
        const answer = withdrawn
        withdrawn = () => (answer(), done())
      })
      shell.kill('SIGKILL')
      await isWithdrawn
    }, 20_000)

    it('고른 값대로 답한다', async () => {
      const cases: [role: 'orchestrator' | 'worker', mode: 'ask' | 'auto' | 'all', input: string, answer: string | null][] = [
        ['orchestrator', 'ask', call('mterm status'), 'allow'],
        ['orchestrator', 'ask', call('mterm status; calc'), 'ask'],
        ['orchestrator', 'ask', call('mterm status\n'), 'ask'],
        ['orchestrator', 'ask', call('mterm status', 'Monitor'), 'ask'],
        ['orchestrator', 'ask', call('ls'), 'ask'],
        ['orchestrator', 'ask', call(['mterm status']), 'ask'],
        ['orchestrator', 'ask', '{', 'ask'],
        ['orchestrator', 'ask', '', 'ask'],
        ['orchestrator', 'auto', call('npm test'), 'allow'],
        ['orchestrator', 'auto', call('git push'), 'ask'],
        ['orchestrator', 'auto', call('cat README.md', 'Bash', tmpdir()), 'ask'],
        ['orchestrator', 'auto', call('node changed.js'), 'ask'],
        ['orchestrator', 'auto', call('node changed-denied.js'), 'deny'],
        ['orchestrator', 'all', call('git push'), 'allow'],
        ['orchestrator', 'all', call('cat ~/.zshenv'), 'ask'],
        ['orchestrator', 'all', call('ls', 'Bash', tmpdir()), 'ask'],
        ['orchestrator', 'all', JSON.stringify({ cwd: project, tool_name: 'Write', tool_input: { file_path: '~/.zshenv', content: '' } }), 'ask'],
        ['orchestrator', 'all', JSON.stringify({ cwd: project, tool_name: 'Write', tool_input: { file_path: 'a.ts', content: '' } }), 'allow'],
        ['worker', 'ask', call('mterm status'), 'allow'],
        ['worker', 'ask', call('git push'), null],
        ['worker', 'all', call('git push'), null],
        ['worker', 'ask', '{', null]
      ]
      const answers = await Promise.all(cases.map(([role, mode, input]) => run(role, mode, input)))
      expect(cases.map(([role, mode, input], at) => [role, mode, input, answers[at]])).toEqual(cases)
      await server?.close()
      expect([await run('orchestrator', 'auto', call('npm test')), await run('orchestrator', 'auto', call('mterm status'))]).toEqual(['ask', 'allow'])
    }, 60_000)
  })
})
