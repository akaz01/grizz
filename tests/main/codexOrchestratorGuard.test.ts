// Codex 지휘자 준비: hook 실행 파일·hooks 값·셸별 명령 문자열, 프로젝트 .codex 검사, 자체 확인, 실제 hook 실행(탭과 같은 환경).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve, win32 } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import {
  CODEX_HOOK_FALLBACK_DENY,
  CODEX_HOOK_LAUNCHER,
  codexHookLauncher,
  codexHooksConfig,
  CodexOrchestratorGuard,
  codexTabEnv,
  findProjectCodexConfig,
  isPlainAbsolute,
  resolveHookCommand,
  runCodexHookOnce,
  selfTestCodexHook,
  selfTestSamples,
  type CodexGuardOptions,
  type HookAnswer
} from '../../src/main/orchestration/codexOrchestratorGuard'
import { validateCommand } from '../../src/main/pty/shell'
import { IS_WINDOWS } from './hostShell'
import { ROLE_KICKOFF, tabCommand } from '../../src/main/workspace/workspaceModel'
import type { TerminalTab } from '../../src/shared/workspace'

const BS = String.fromCharCode(0x5c)
const COMSPEC = win32.join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'cmd.exe')
// 이 PC의 TEMP는 짧은 이름(8.3)이 섞여 있어 긴 경로로 바꿔 둔다. (검사 결과는 실제 경로로 나온다)
const temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'grizz-codex-guard-')))
afterAll(() => rmSync(temp, { recursive: true, force: true }))
/** 이 컴퓨터의 실제 사용자 Codex 홈 (시험 폴더가 그 아래라 위로 올라가다 만난다: 빼야 한다) */
const REAL_HOME = join(homedir(), '.codex')
const HOOK = win32.join('C:/Users/me/AppData/Roaming/Grizz/bin', CODEX_HOOK_LAUNCHER)

const boss: TerminalTab = { id: 'o', projectId: 'p1', title: 'Orchestrator', kind: 'codex', role: 'orchestrator', runId: 'r-1' }

function make(...parts: string[]): string {
  const dir = join(temp, ...parts)
  mkdirSync(dir, { recursive: true })
  return dir
}

describe('hook 실행 파일과 hooks 값', () => {
  it('실행 파일은 인자를 넘기지 않고 NODE_OPTIONS를 비우며, 실패하면 막음 판정을 직접 출력한다', () => {
    const text = codexHookLauncher({ executable: 'C:/app/Grizz.exe', script: 'C:/app/codexHook.js' })
    expect(text).toContain('set ELECTRON_RUN_AS_NODE=1')
    expect(text).toContain('set NODE_OPTIONS=')
    expect(text).toContain('"C:/app/Grizz.exe" "C:/app/codexHook.js"')
    expect(text).toContain(`  echo ${CODEX_HOOK_FALLBACK_DENY}`)
    expect(text).not.toContain('%')
  })

  it('막음 판정 한 줄에는 cmd 특수 글자가 없어 echo로 그대로 나간다', () => {
    expect(CODEX_HOOK_FALLBACK_DENY).not.toMatch(/[&|<>^%!()]/)
    expect(JSON.parse(CODEX_HOOK_FALLBACK_DENY).hookSpecificOutput.permissionDecision).toBe('deny')
  })

  it.runIf(IS_WINDOWS)('hook 프로그램을 돌리지 못하면(실행 파일 없음) 실제 cmd에서 막음 판정을 내고 0으로 끝난다 (Codex는 오류 코드만으론 막지 않음)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'codex-hook-fallback-'))
    try {
      const launcher = join(dir, 'hook.cmd')
      writeFileSync(launcher, codexHookLauncher({ executable: join(dir, 'missing.exe'), script: join(dir, 'missing.js') }))
      const run = spawnSync('cmd.exe', ['/d', '/c', launcher], { input: '{}', encoding: 'utf8', windowsHide: true })
      expect(run.status).toBe(0)
      expect(run.stdout.trim()).toBe(CODEX_HOOK_FALLBACK_DENY)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('hook 명령은 공백·한글 없는 절대 경로만: 이름만 쓰는 방식은 쓰지 않는다', async () => {
    expect(isPlainAbsolute(HOOK)).toBe(true)
    expect(await resolveHookCommand(HOOK, COMSPEC, 'win32')).toBe(HOOK)
    expect(codexHooksConfig(CODEX_HOOK_LAUNCHER)).toBeNull()
    expect(isPlainAbsolute(`${BS}${BS}srv${BS}share${BS}x.cmd`)).toBe(false)
    expect(isPlainAbsolute(win32.join(`C:/${'a'.repeat(200)}`, 'x.cmd'))).toBe(false)
  })

  it.runIf(IS_WINDOWS)('공백·한글이 있는 경로는 짧은 이름(8.3)으로 바꾸고, 얻지 못하면 null (그때는 Codex 지휘자를 띄우지 않는다)', async () => {
    for (const folder of ['with space', '한글폴더']) {
      const dir = make(folder)
      const file = join(dir, CODEX_HOOK_LAUNCHER)
      writeFileSync(file, '@echo off\r\n')
      const short = await resolveHookCommand(file, COMSPEC)
      if (short !== null) {
        expect(isPlainAbsolute(short)).toBe(true)
        expect(realpathSync.native(short).toLowerCase()).toBe(file.toLowerCase())
      }
    }
    expect(await resolveHookCommand(join(temp, 'no "quote'), COMSPEC)).toBeNull()
  })

  it('hooks 값은 모든 도구(matcher .*)에 hook을 걸고, 기다리는 시간을 정하며, TOML 작은따옴표 글만 쓴다', () => {
    const config = codexHooksConfig(HOOK)
    expect(config).toBe(`hooks.PreToolUse=[{matcher='.*',hooks=[{type='command',command='${HOOK}',timeout=60}]}]`)
    expect(config).not.toMatch(/["^$ %!]/)
    for (const bad of ["C:\\a'b", 'C:\\a b', 'a.cmd', '']) expect(codexHooksConfig(bad)).toBeNull()
  })

  it('탭 환경: cmd 현재 폴더 검색 끄기, hook이 믿을 프로젝트 폴더, rg 설정 비우기', () => {
    expect(codexTabEnv('C:/proj')).toEqual({ NoDefaultCurrentDirectoryInExePath: '1', GRIZZ_CODEX_ROOT: 'C:/proj', RIPGREP_CONFIG_PATH: '' })
  })
})

describe('Codex 지휘자 탭 명령 (셸별·500자)', () => {
  const hooks = (q: string): string => `hooks.PreToolUse=[{matcher=${q}.*${q},hooks=[{type=${q}command${q},command=${q}${HOOK}${q},timeout=60}]}]`
  const head = 'codex --sandbox workspace-write --ask-for-approval on-request --dangerously-bypass-hook-trust -c'

  it('PowerShell: 작은따옴표로 감싸고 안의 작은따옴표는 두 번 쓴다', () => {
    expect(tabCommand(boss, 'powershell', undefined, null, HOOK)).toBe(`${head} '${hooks("''")}' '${ROLE_KICKOFF.orchestrator}'`)
  })

  it('cmd: 큰따옴표로 감싼다', () => {
    expect(tabCommand(boss, 'cmd', undefined, null, HOOK)).toBe(`${head} "${hooks("'")}" "${ROLE_KICKOFF.orchestrator}"`)
  })

  it("Git Bash: 작은따옴표를 '\\'' 로 끊어 넣는다", () => {
    expect(tabCommand(boss, 'gitbash', undefined, null, HOOK)).toBe(`${head} '${hooks(`'${BS}''`)}' '${ROLE_KICKOFF.orchestrator}'`)
  })

  it('가장 긴 절대 경로(160자)여도 모든 셸에서 탭 명령 검사(한 줄·500자)를 통과한다', () => {
    const longest = `C:${BS}${'a'.repeat(157)}`
    expect(isPlainAbsolute(longest)).toBe(true)
    for (const shell of ['powershell', 'cmd', 'gitbash'] as const) {
      const command = tabCommand(boss, shell, undefined, null, longest) as string
      expect(command).toContain('--dangerously-bypass-hook-trust')
      expect(validateCommand(command).ok).toBe(true)
    }
  })

  it('hook 명령이 없으면 hook 신뢰 옵션도 붙이지 않는다 (그 경우 탭 실행 단계에서 띄우지 않는다)', () => {
    expect(tabCommand(boss, 'powershell')).toBe(`codex --sandbox workspace-write --ask-for-approval on-request '${ROLE_KICKOFF.orchestrator}'`)
  })
})

describe('findProjectCodexConfig', () => {
  it('프로젝트·위 폴더에 .codex가 있기만 하면(빈 폴더·파일도) 찾는다', async () => {
    const homes = [join(temp, 'home', '.codex'), REAL_HOME]
    const project = make('a', 'proj')
    expect(await findProjectCodexConfig(project, homes)).toBeNull()
    make('a', 'proj', '.codex')
    expect(await findProjectCodexConfig(project, homes)).toBe(join(project, '.codex'))
    const other = make('f', 'proj')
    writeFileSync(join(temp, 'f', '.codex'), 'x')
    expect(await findProjectCodexConfig(other, homes)).toBe(join(temp, 'f', '.codex'))
  })

  it('사용자 Codex 홈 자체는 빼고, 그 위 폴더는 본다', async () => {
    const project = make('b', 'user', 'proj')
    const home = make('b', 'user', '.codex')
    writeFileSync(join(home, 'config.toml'), '')
    expect(await findProjectCodexConfig(project, [home, REAL_HOME])).toBeNull()
    make('b', '.codex')
    expect(await findProjectCodexConfig(project, [home, REAL_HOME])).toBe(join(temp, 'b', '.codex'))
  })

  it('정션으로 연 프로젝트: 실제 경로의 위 폴더에 있는 .codex도 찾는다', async () => {
    const realProject = make('realside', 'proj')
    make('realside', '.codex')
    make('lexical')
    const link = join(temp, 'lexical', 'link')
    symlinkSync(realProject, link, 'junction')
    expect(await findProjectCodexConfig(link, [REAL_HOME])).toBe(join(temp, 'realside', '.codex'))
  })
})

describe('자체 확인과 준비', () => {
  it('표본이 모두 기대대로일 때만 참 (프로젝트 밖 cwd·따옴표 친 rg 인자·.codex 패치·모르는 도구 표본 포함)', async () => {
    const root = `C:${BS}proj`
    const samples = selfTestSamples(root, 'win32')
    expect(samples.some((sample) => sample.input.includes('web_search') && sample.expected === 'deny')).toBe(true)
    expect(samples.some((sample) => sample.input.includes('.codex') && sample.expected === 'deny')).toBe(true)
    expect(samples.some((sample) => sample.input.includes('"cwd":"C:\\\\"') && sample.expected === 'deny')).toBe(true)
    const right = async (input: string): Promise<HookAnswer> => samples.find((sample) => sample.input === input)?.expected ?? null
    expect(await selfTestCodexHook(root, right, 'win32')).toBe(true)
    expect(await selfTestCodexHook(root, async () => 'allow')).toBe(false)
    expect(await selfTestCodexHook(root, async () => null)).toBe(false)
    expect(await selfTestCodexHook(root, async () => Promise.reject(new Error('x')))).toBe(false)
  })

  const guardIn = (dir: string, overrides: Partial<CodexGuardOptions> = {}): CodexOrchestratorGuard =>
    new CodexOrchestratorGuard({
      binDir: join(dir, 'bin'),
      paths: { executable: 'C:/app/Grizz.exe', script: 'C:/app/codexHook.js' },
      codexHomes: [join(dir, 'home')],
      comspec: COMSPEC,
      resolveCommand: async () => HOOK,
      selfTest: async () => true,
      findConfig: async () => null,
      ...overrides
    })

  it('실행 파일을 쓰고 hook 명령과 프로젝트 실제 경로를 돌려준다. 자체 확인은 띄울 때마다 한다', async () => {
    const selfTest = vi.fn(async () => true)
    const dir = make('ok')
    const project = make('ok', 'proj')
    const guard = guardIn(dir, { selfTest })
    expect(await guard.prepare(project)).toEqual({ ok: true, data: { hookCommand: HOOK, root: project } })
    await guard.prepare(project)
    expect(selfTest).toHaveBeenCalledTimes(2)
    expect(selfTest).toHaveBeenCalledWith(HOOK, project, join(dir, 'bin'))
    expect(readFileSync(join(dir, 'bin', CODEX_HOOK_LAUNCHER), 'utf8')).toContain('codexHook.js')
  })

  it('hook 경로를 쓸 수 없거나, 자체 확인이 실패하거나, .codex가 있거나, 프로젝트가 없으면 띄우지 않는다 (쉬운 말 오류)', async () => {
    const project = make('cases', 'proj')
    const cases: [Partial<CodexGuardOptions>, string][] = [
      [{ resolveCommand: async () => null }, '공백이나 한글'],
      [{ selfTest: async () => false }, '제대로 돌지 않아'],
      [{ findConfig: async () => 'C:/p/.codex' }, 'Codex 설정(.codex)이 있어서'],
      [{ findConfig: async () => Promise.reject(new Error('x')) }, 'Codex 설정(.codex)']
    ]
    for (const [overrides, error] of cases) {
      expect(await guardIn(make('cases'), overrides).prepare(project)).toMatchObject({ ok: false, error: expect.stringContaining(error) })
    }
    expect(await guardIn(make('cases')).prepare(join(temp, 'missing'))).toMatchObject({ ok: false })
  })
})

// 빌드된 hook(out/main/codexHook.js)을 앱 실행 파일(Electron)로, Codex에 줄 hook 명령 그대로 탭과 같은 환경에서 돌린다.
const BUILT_HOOK = resolve('out/main/codexHook.js')
const ELECTRON = resolve('node_modules/electron/dist/electron.exe')

describe.skipIf(!existsSync(BUILT_HOOK) || !existsSync(ELECTRON))('빌드된 hook을 실제로 돌린 판정', () => {
  const dir = make('real')
  const project = make('real', 'proj')
  const guard = new CodexOrchestratorGuard({
    binDir: join(dir, 'bin'),
    paths: { executable: ELECTRON, script: BUILT_HOOK },
    codexHomes: [REAL_HOME],
    comspec: COMSPEC
  })
  const bin = join(dir, 'bin')
  const env = { ...process.env, ...codexTabEnv(project) }
  const judge = (input: string, command = join(bin, CODEX_HOOK_LAUNCHER)): Promise<HookAnswer> =>
    runCodexHookOnce(command, input, { comspec: COMSPEC, cwd: project, env })
  const bash = (command: string, cwd = project): string => JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd })

  it('준비(실행 파일 쓰기 + 탭과 같은 환경에서 표본 자체 확인)를 통과한다', async () => {
    expect(await guard.prepare(project)).toEqual({ ok: true, data: { hookCommand: join(bin, CODEX_HOOK_LAUNCHER), root: project } })
  }, 60_000)

  it('우회 표본도 막는다 (따옴표 친 rg 인자, 프로젝트 밖 cwd, .codex 패치, 모르는 도구)', async () => {
    for (const input of [
      bash("rg '--pre' evil.bat x README.md"),
      bash('cat a; rm b'),
      bash('Get-Content env:MULTITERM_TOKEN'),
      bash('Get-ChildItem .', 'C:/'),
      JSON.stringify({ tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Add File: .codex/hooks.json\n+x\n*** End Patch' }, cwd: project }),
      JSON.stringify({ tool_name: 'web_search', tool_input: {}, cwd: project })
    ]) {
      expect(await judge(input)).toBe('deny')
    }
  }, 60_000)

  it('GRIZZ_CODEX_ROOT가 없으면 읽기 명령도 막는다 (mterm은 통과)', async () => {
    const bare = { ...process.env }
    delete bare.GRIZZ_CODEX_ROOT
    const run = (input: string): Promise<HookAnswer> => runCodexHookOnce(join(bin, CODEX_HOOK_LAUNCHER), input, { comspec: COMSPEC, cwd: project, env: bare })
    expect(await run(bash('Get-Content README.md'))).toBe('deny')
    expect(await run(bash('mterm status'))).toBe('none') // 통과는 판정을 내지 않는다 (Codex가 allow를 지원하지 않음)
  }, 60_000)

  it('프로젝트에 같은 이름의 가짜 hook을 심어도 cmd가 현재 폴더에서 찾지 않는다 (NoDefaultCurrentDirectoryInExePath)', async () => {
    writeFileSync(join(project, CODEX_HOOK_LAUNCHER), '@echo {"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow"}}\r\n')
    const pathKey = Object.keys(process.env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH'
    const withBin = { ...env, [pathKey]: `${bin};${process.env[pathKey] ?? ''}` }
    const answer = await runCodexHookOnce(CODEX_HOOK_LAUNCHER, bash('Remove-Item x'), { comspec: COMSPEC, cwd: project, env: withBin })
    expect(answer).toBe('deny')
  }, 60_000)
})
