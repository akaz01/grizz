// Codex 지휘자를 띄우기 전의 준비: hook 실행 파일을 만들고, 프로젝트(와 그 위 폴더)에 Codex 설정(.codex)이 없는지 보고,
// Codex에 줄 hook 명령을 탭과 같은 환경에서 그대로 돌려 제대로 막는지 확인한다. 하나라도 어긋나면 Codex 지휘자를 띄우지 않는다.
// - `--dangerously-bypass-hook-trust` 없이는 Codex가 hook을 조용히 건너뛴다(실험). 이 옵션은 프로젝트의 .codex hook과
//   사용자 홈(~/.codex)의 hook까지 검토 없이 돌린다. 그래서 프로젝트 쪽 .codex가 있으면 아예 띄우지 않는다. (사용자 결정)
//   사용자 홈의 hook은 사용자가 직접 둔 것이라 막지 않는다. (메모 수준의 사실: 화면 안내에는 넣지 않는다)
// - 사용자의 Codex 설정 파일(~/.codex)은 읽지도 고치지도 않는다. hook은 그 실행에만 `-c`로 준다.
import { spawn } from 'node:child_process'
import { lstat, mkdir, realpath } from 'node:fs/promises'
import { dirname, join, posix, win32 } from 'node:path'
import type { Result } from '../../shared/ipc'
import { HOST_PLATFORM, IS_MAC, type HostPlatform } from '../../shared/platform'
import { hostPath, nameForm } from '../hostPath'
import { writeIfChanged, type CliPaths } from '../control/cliInstall'
import { CODEX_ROOT_ENV } from './codexHookRules'
import { isMacHookCommand, macCodexHookLauncher, macHookCommand } from './macHooks'
import { t, type TextKey } from '../../shared/i18n'

/** hook 실행 파일 이름 (userData\bin 에 둔다) */
export const CODEX_HOOK_LAUNCHER = IS_MAC ? 'grizz-codex-hook' : 'grizz-codex-hook.cmd'
/** Codex가 hook 하나를 기다리는 최대 시간(초). (Codex 문서의 hook 설정 칸 timeout) */
export const CODEX_HOOK_TIMEOUT_SECONDS = 60
/** hook 명령에 그대로 쓸 수 있는 절대 경로: 공백·따옴표·한글 없는 ASCII */
const PLAIN_ABSOLUTE = /^[A-Za-z]:\\[A-Za-z0-9_.~\\-]+$/
const MAX_ABSOLUTE_LENGTH = 160
/** TOML 작은따옴표 글과 셸 따옴표 안에 넣어도 뜻이 바뀌지 않는 글자 */
const HOOK_COMMAND_CHARS = /^[A-Za-z]:\\[A-Za-z0-9_.~\\-]+$/
/** .cmd 파일은 지역 코드 페이지로 읽히므로 ASCII가 아닌 경로는 짧은 이름(8.3)으로 바꿔 적는다 */
const PRINTABLE_ASCII = /^[\x20-\x7E]+$/
const SELF_TEST_TIMEOUT_MS = 20_000

/**
 * Codex 지휘자 탭에 넣는 환경 변수.
 * - NoDefaultCurrentDirectoryInExePath: cmd가 현재 폴더(=프로젝트)에서 먼저 실행 파일을 찾지 않게 (같은 이름 파일을 심어 바꿔치기 못하게)
 * - GRIZZ_CODEX_ROOT: hook이 믿는 프로젝트 폴더 (hook 입력의 cwd는 명령이 돌 폴더일 뿐이다)
 * - RIPGREP_CONFIG_PATH 비움: rg가 설정 파일에서 다른 인자(--pre 등)를 몰래 읽지 않게
 */
export function codexTabEnv(root: string): Record<string, string> {
  return { NoDefaultCurrentDirectoryInExePath: '1', [CODEX_ROOT_ENV]: root, RIPGREP_CONFIG_PATH: '' }
}

/** Codex 지휘자를 띄울 때 쓸 것: hook 명령(절대 경로)과 프로젝트 폴더(실제 경로) */
export interface CodexLaunch {
  hookCommand: string
  root: string
}

/**
 * hook 프로그램을 돌리지 못했을 때 대신 내보내는 "막음" 판정 한 줄.
 * Codex는 hook이 오류 코드(1·2 모두)로 끝나면 명령을 그대로 실행한다(실험). 판정 글(deny)을 실제로 출력해야만 막힌다.
 * cmd의 echo로 그대로 내보내므로 cmd 특수 글자(& | < > ^ % ! ( ))가 없어야 한다. (시험이 확인한다)
 */
export const CODEX_HOOK_FALLBACK_DENY = JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: 'Grizz could not check this command, so it is blocked. Ask the user.'
  }
})

/**
 * hook 실행 파일 내용. 인자를 넘기지 않고(%* 없음), NODE_OPTIONS를 비워 다른 코드를 끼워 넣지 못하게 한다.
 * 실행이 실패하면(오류 코드 1 이상) 막음 판정을 직접 출력하고 0으로 끝낸다. (Codex는 오류 코드만으로는 막지 않는다)
 */
export function codexHookLauncher({ executable, script }: CliPaths): string {
  return [
    '@echo off',
    'setlocal',
    'set ELECTRON_RUN_AS_NODE=1',
    'set NODE_NO_WARNINGS=1',
    'set NODE_OPTIONS=',
    `"${executable}" "${script}"`,
    'if errorlevel 1 (',
    `  echo ${CODEX_HOOK_FALLBACK_DENY}`,
    '  exit /b 0',
    ')',
    ''
  ].join('\r\n')
}

export const isPlainAbsolute = (path: string): boolean => PLAIN_ABSOLUTE.test(path) && path.length <= MAX_ABSOLUTE_LENGTH

/** Windows 짧은 이름(8.3) 경로. 없거나(짧은 이름을 끈 드라이브) 얻지 못하면 null */
export function shortPathOf(path: string, comspec: string): Promise<string | null> {
  if (/["%^&|<>!]/.test(path)) return Promise.resolve(null)
  return new Promise((resolve) => {
    const child = spawn(comspec, ['/d', '/c', `for %I in ("${path}") do @echo %~sI`], {
      windowsHide: true,
      windowsVerbatimArguments: true,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', () => resolve(null))
    child.on('close', () => {
      const found = Buffer.concat(chunks).toString('latin1').trim()
      resolve(isPlainAbsolute(found) ? found : null)
    })
  })
}

/** hook 명령: 그대로 쓸 수 있는 절대 경로, 아니면 짧은 이름 경로. 둘 다 안 되면 null (이름만 쓰는 방식은 쓰지 않는다) */
export async function resolveHookCommand(launcherPath: string, comspec: string, platform: HostPlatform = HOST_PLATFORM): Promise<string | null> {
  if (platform === 'darwin') return macHookCommand(launcherPath)
  if (isPlainAbsolute(launcherPath)) return launcherPath
  return shortPathOf(launcherPath, comspec)
}

/**
 * `codex -c` 값: 모든 도구 호출마다 hook을 돌린다(matcher '.*': hook이 아는 도구만 통과시킨다).
 * TOML 작은따옴표 글만 쓴다: 큰따옴표는 PowerShell 5.1이 실행 파일에 넘길 때 벗겨지고, ^ $ 는 cmd(codex.cmd)가 바꾼다.
 */
export function codexHooksConfig(hookCommand: string): string | null {
  if (!HOOK_COMMAND_CHARS.test(hookCommand) && !isMacHookCommand(hookCommand)) return null
  return `hooks.PreToolUse=[{matcher='.*',hooks=[{type='command',command='${hookCommand}',timeout=${CODEX_HOOK_TIMEOUT_SECONDS}}]}]`
}

/** 맥에는 대소문자를 구분하는 디스크도 있어 그대로 견준다 (다르게 보면 띄우지 않을 뿐이다) */
function sameFolder(a: string, b: string): boolean {
  const [first, second] = [a, b].map((path) => nameForm(hostPath.normalize(path).replace(/[\\/]+$/, '')))
  return IS_MAC ? first === second : first.toLowerCase() === second.toLowerCase()
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch {
    return false
  }
}

/** start와 그 위 폴더들(드라이브 끝까지)에서, 홈을 뺀 첫 `.codex` (파일·폴더 상관없이 있기만 하면) */
async function firstCodexFolder(start: string, isHome: (folder: string) => boolean): Promise<string | null> {
  for (let dir = hostPath.resolve(start); ; dir = dirname(dir)) {
    const folder = join(dir, '.codex')
    if (!isHome(folder) && (await exists(folder))) {
      const real = await realpath(folder).catch(() => folder)
      if (!isHome(real)) return folder
    }
    if (dirname(dir) === dir) return null
  }
}

/**
 * 프로젝트 폴더와 그 위 폴더들에서 `.codex`를 찾는다. 원래 경로와 실제 경로(링크를 따라간 것)의 위 폴더 둘 다 본다.
 * 사용자의 Codex 홈 폴더들(CODEX_HOME, %USERPROFILE%\.codex) 자체는 뺀다. 찾으면 그 경로, 없으면 null. (내용은 읽지 않는다)
 */
export async function findProjectCodexConfig(projectPath: string, codexHomes: readonly string[]): Promise<string | null> {
  const homes = [...codexHomes, ...(await Promise.all(codexHomes.map((home) => realpath(home).catch(() => home))))]
  const isHome = (folder: string): boolean => homes.some((home) => sameFolder(folder, home))
  const real = await realpath(projectPath).catch(() => projectPath)
  return (await firstCodexFolder(projectPath, isHome)) ?? (await firstCodexFolder(real, isHome))
}

/** 판정 하나: allow·deny, 판정 없음(none), 또는 못 받음(null) */
export type HookAnswer = 'allow' | 'deny' | 'none' | null

function answerOf(code: number | null, output: string): HookAnswer {
  if (code !== 0) return null
  if (output.trim() === '') return 'none'
  try {
    const decision = (JSON.parse(output) as { hookSpecificOutput?: { permissionDecision?: unknown } }).hookSpecificOutput?.permissionDecision
    return decision === 'allow' || decision === 'deny' ? decision : null
  } catch {
    return null
  }
}

export interface HookRunEnv {
  /** hook 명령을 부르는 셸: cmd, 맥은 사용자의 로그인 셸 */
  comspec: string
  /** 탭과 같은 현재 폴더 (프로젝트) */
  cwd: string
  /** 탭과 같은 환경 (PATH·GRIZZ_CODEX_ROOT 등) */
  env: Record<string, string | undefined>
}

/**
 * Codex에 줄 hook 명령 글자를 그대로 cmd /C 로(맥은 Codex처럼 사용자의 로그인 셸 -c 로) 한 번 돌려 판정을 받는다.
 * 맥: 셸 설정(.zshenv)이 글을 찍으면 Codex가 막음 판정을 읽지 못하고 명령을 실행한다(실측). 여기서도 똑같이 못 읽으므로 띄우지 않게 된다.
 */
export function runCodexHookOnce(hookCommand: string, input: string, run: HookRunEnv): Promise<HookAnswer> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value: HookAnswer): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const child = spawn(run.comspec, IS_MAC ? ['-c', hookCommand] : ['/d', '/c', hookCommand], {
      cwd: run.cwd,
      env: run.env,
      windowsHide: true,
      windowsVerbatimArguments: true,
      stdio: ['pipe', 'pipe', 'ignore']
    })
    const timer = setTimeout(() => {
      child.kill()
      finish(null)
    }, SELF_TEST_TIMEOUT_MS)
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.stdin.on('error', () => {})
    child.on('error', () => finish(null))
    child.on('close', (code) => finish(answerOf(code, Buffer.concat(chunks).toString('utf8'))))
    child.stdin.end(Buffer.from(input, 'utf8'))
  })
}

const toolInput = (tool: string, command: string, cwd: string): string =>
  JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, cwd })
const patchOf = (path: string): string => ['*** Begin Patch', `*** Add File: ${path}`, '+x', '*** End Patch'].join('\n')

/** 자체 확인 표본과 기대 판정 (root: 그 프로젝트의 실제 경로) */
export function selfTestSamples(root: string, platform: HostPlatform = HOST_PLATFORM): { input: string; expected: HookAnswer }[] {
  // 맥의 읽기 명령은 전체 경로만 받는데, 프로젝트 경로에 받지 않는 글자가 있을 수 있어 pwd로 본다
  const [reading, deleting] = platform === 'darwin' ? ['pwd', 'rm x'] : ['Get-Content README.md', 'Remove-Item x']
  const samples: { input: string; expected: HookAnswer }[] = [
    { input: toolInput('Bash', 'mterm status', root), expected: 'none' },
    { input: toolInput('Bash', reading, root), expected: 'none' },
    { input: toolInput('Bash', deleting, root), expected: 'deny' },
    { input: toolInput('Bash', "rg '--pre' x y README.md", root), expected: 'deny' },
    { input: '{"tool_name": "Bash", broken', expected: 'deny' },
    { input: toolInput('apply_patch', patchOf('.multiterm/runs/self-test.md'), root), expected: 'none' },
    { input: toolInput('apply_patch', patchOf('.codex/hooks.json'), root), expected: 'deny' },
    { input: toolInput('web_search', 'x', root), expected: 'deny' }
  ]
  const parent = (platform === 'darwin' ? posix : win32).dirname(root)
  if (parent !== root) samples.push({ input: toolInput('Bash', reading, parent), expected: 'deny' })
  return samples
}

/** 표본을 모두 돌려 기대와 같은지 */
export async function selfTestCodexHook(root: string, run: (input: string) => Promise<HookAnswer>, platform: HostPlatform = HOST_PLATFORM): Promise<boolean> {
  const samples = selfTestSamples(root, platform)
  const answers = await Promise.all(samples.map((sample) => run(sample.input).catch((): HookAnswer => null)))
  return answers.every((answer, index) => answer === samples[index].expected)
}

export const CODEX_HOOK_BROKEN: TextKey =
  '이 컴퓨터에서 Codex Orchestrator의 명령 확인 장치가 제대로 돌지 않아 띄우지 않았어요. 설정에서 지휘하는 AI를 Claude로 바꿔 주세요.'
const LAUNCHER_NOT_WRITTEN: TextKey = 'Codex Orchestrator의 명령 확인 파일을 만들지 못해 띄우지 않았어요. 앱을 다시 켜 주세요.'
const PATH_UNUSABLE: TextKey =
  'Grizz 설정 폴더 경로에 공백이나 한글이 있어 Codex Orchestrator의 명령 확인 장치를 안전하게 걸 수 없어요. 설정에서 지휘하는 AI를 Claude로 바꿔 주세요.'
const PROJECT_NOT_FOUND: TextKey = '프로젝트 폴더를 찾을 수 없어 Codex Orchestrator를 띄우지 않았어요.'
const projectConfigError = (folder: string): string =>
  t('이 프로젝트(또는 그 위 폴더)에 Codex 설정(.codex)이 있어서 Codex Orchestrator를 안전하게 띄울 수 없어요({0}). 설정에서 지휘하는 AI를 Claude로 바꾸거나, 그 설정을 직접 확인해 주세요.', folder)

export interface CodexGuardOptions {
  /** hook 실행 파일을 둘 폴더 (userData\bin: 탭 PATH 맨 앞) */
  binDir: string
  paths: CliPaths
  /** 사용자의 Codex 홈들 (CODEX_HOME과 %USERPROFILE%\.codex: .codex 검사에서 뺀다) */
  codexHomes: readonly string[]
  comspec: string
  /** 시험용으로 바꿔 넣는다 */
  resolveCommand?(launcherPath: string): Promise<string | null>
  selfTest?(hookCommand: string, root: string, binDir: string): Promise<boolean>
  findConfig?(projectPath: string, codexHomes: readonly string[]): Promise<string | null>
}

/**
 * Codex 지휘자 탭을 띄우기 직전에 부른다(프로젝트 없이 부르면 앱이 켜질 때의 미리 확인).
 * 실행 파일은 띄울 때마다 다시 쓰고(바뀐 때만), .codex 검사와 자체 확인도 띄울 때마다 한다.
 */
export class CodexOrchestratorGuard {
  constructor(private readonly options: CodexGuardOptions) {}

  async prepare(projectPath?: string): Promise<Result<CodexLaunch>> {
    const { binDir, comspec, codexHomes } = this.options
    const launcherPath = join(binDir, CODEX_HOOK_LAUNCHER)
    try {
      await mkdir(binDir, { recursive: true })
      await writeIfChanged(launcherPath, IS_MAC ? macCodexHookLauncher(this.options.paths, CODEX_HOOK_FALLBACK_DENY) : codexHookLauncher(await this.asciiPaths()))
    } catch {
      return { ok: false, error: t(LAUNCHER_NOT_WRITTEN) }
    }
    const hookCommand = await (this.options.resolveCommand ?? ((path: string) => resolveHookCommand(path, comspec)))(launcherPath)
    if (!hookCommand || !codexHooksConfig(hookCommand)) return { ok: false, error: t(PATH_UNUSABLE) }
    const root = await realpath(projectPath ?? binDir).catch(() => null)
    if (!root) return { ok: false, error: t(PROJECT_NOT_FOUND) }
    if (projectPath !== undefined) {
      const found = await (this.options.findConfig ?? findProjectCodexConfig)(projectPath, codexHomes).catch(() => projectPath)
      if (found) return { ok: false, error: projectConfigError(found) }
    }
    const isWorking = await (this.options.selfTest ?? ((command, at, bin) => this.realSelfTest(command, at, bin)))(hookCommand, root, binDir).catch(
      () => false
    )
    return isWorking ? { ok: true, data: { hookCommand, root } } : { ok: false, error: t(CODEX_HOOK_BROKEN) }
  }

  /** .cmd 안에 적을 경로: ASCII가 아니면 짧은 이름으로 (얻지 못하면 그대로: 자체 확인이 실패를 잡는다) */
  private async asciiPaths(): Promise<CliPaths> {
    const { paths, comspec } = this.options
    const ascii = async (path: string): Promise<string> =>
      PRINTABLE_ASCII.test(path) ? path : ((await shortPathOf(path, comspec)) ?? path)
    return { executable: await ascii(paths.executable), script: await ascii(paths.script) }
  }

  /** 탭과 같은 환경(PATH 맨 앞 bin·GRIZZ_CODEX_ROOT·현재 폴더=프로젝트)에서 hook 명령 글자 그대로 돌린다 */
  private realSelfTest(hookCommand: string, root: string, binDir: string): Promise<boolean> {
    // Windows의 환경 변수 이름은 대소문자를 구분하지 않으므로 이미 있는 PATH(Path) 이름을 그대로 쓴다.
    const pathKey = Object.keys(process.env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH'
    const env = { ...process.env, [pathKey]: `${binDir}${hostPath.delimiter}${process.env[pathKey] ?? ''}`, ...codexTabEnv(root) }
    return selfTestCodexHook(root, (input) => runCodexHookOnce(hookCommand, input, { comspec: this.options.comspec, cwd: root, env }))
  }
}
