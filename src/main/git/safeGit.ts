// 읽기 전용 git 실행. 남이 준 프로젝트의 .git/config에 숨은 명령이 실행되지 않게 막는다.
// (core.fsmonitor, filter.<이름>.clean/smudge/process, diff.<이름>.textconv/command 는 git이 그대로 실행한다)
import { execFile } from 'node:child_process'
import { gitPath } from './gitPath'

const CONFIG_TIMEOUT_MS = 4000
/** 설정에서 미리 읽을 키: 명령을 실행하는 filter·diff, 그리고 원격에서 몰래 받아 오는 부분 복제 표시 */
const CONFIG_KEYS_PATTERN = '^(filter\\.|diff\\.|extensions\\.partialclone$|remote\\..*\\.promisor$)'
/** 이 이름의 설정은 명령을 실행한다 → 빈 값으로 덮어써 끈다 */
const DRIVER_KEY = /^(filter|diff)\.(.+)\.(clean|smudge|process|textconv|command)$/i
const PARTIAL_CLONE_KEY = /^(extensions\.partialclone|remote\..*\.promisor)$/i
/** -c 로 덮어쓸 수 없는 이름 (=, 줄바꿈이 들어가면 git이 잘못 읽는다) */
const UNSAFE_NAME = /[=\r\n\0]/
/** GIT_NO_LAZY_FETCH(몰래 받아 오기 금지)를 아는 git (2.44부터) */
const LAZY_FETCH_GUARD_VERSION: readonly [number, number] = [2, 44]

/** 모든 git 실행에 붙는 환경 변수: 원격에서 몰래 받아 오기(partial clone) 금지, 글로 묻는 창 금지 */
export const SAFE_GIT_ENV: NodeJS.ProcessEnv = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' }

/** 모든 git 실행에 붙이는 기본 인자 */
export const BASE_GIT_ARGS = ['-c', 'core.quotepath=false', '-c', 'core.fsmonitor=false']

export interface GitRunOptions {
  timeoutMs: number
  maxBuffer: number
  /** 이 신호가 오면 git을 바로 끈다 (기다리기만 멈추고 git은 뒤에서 계속 도는 일이 없게) */
  signal?: AbortSignal
  /** 적은 경로가 git의 무늬(*.ts, :!파일)일 수 있는지. 보통은 글자 그대로의 이름으로 읽는다 */
  hasPathPatterns?: boolean
  /** 1로 끝나면 "맞는 것이 없다"는 뜻인 명령(grep, check-ignore)인지: 실패가 아니라 빈 글로 돌려준다 */
  isOneEmpty?: boolean
}

export interface RawResult {
  code: number
  stdout: Buffer
}

/** git을 그대로 실행해 바이트로 받는다 (기본 인자는 붙이지 않는다. 읽기 전용 명령에만 쓴다) */
export function runGitRaw(cwd: string, args: string[], options: GitRunOptions): Promise<RawResult> {
  return new Promise((resolve) => {
    const child = execFile(
      gitPath(),
      args,
      {
        cwd,
        timeout: options.timeoutMs,
        windowsHide: true,
        maxBuffer: options.maxBuffer,
        encoding: 'buffer',
        env: SAFE_GIT_ENV,
        signal: options.signal
      },
      (error, stdout) => {
        const code = error ? (typeof error.code === 'number' ? error.code : -1) : 0
        const done = (): void => resolve({ code, stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.alloc(0) })
        // 멈춤 신호로 끈 경우: git이 실제로 끝날 때까지 기다린 뒤 돌려준다. (폴더를 붙잡은 채로 끝났다고 하지 않게)
        if (error?.name === 'AbortError' && child.exitCode === null && child.signalCode === null) child.once('exit', done)
        else done()
      }
    )
  })
}

/** 깨진 바이트가 바뀌어 들어가는 글자 (U+FFFD) */
const REPLACEMENT_CHAR = String.fromCharCode(0xfffd)

/** UTF-8로 깨끗하게 풀리지 않으면 null (깨진 글자로 바뀐 이름은 덮어쓰기가 빗나가므로 믿지 않는다) */
export function decodeStrict(bytes: Buffer): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return text.includes(REPLACEMENT_CHAR) ? null : text
  } catch {
    return null
  }
}

/** 설정 키 목록에서, 명령을 실행하는 filter·diff 설정을 끄는 -c 인자를 만든다. 덮어쓸 수 없는 이름이면 null */
export function neutralizeDrivers(configKeys: readonly string[]): string[] | null {
  const args: string[] = []
  const seen = new Set<string>()
  const add = (key: string, value: string): void => {
    if (seen.has(key)) return
    seen.add(key)
    args.push('-c', `${key}=${value}`)
  }
  for (const key of configKeys) {
    const match = DRIVER_KEY.exec(key)
    if (!match) continue
    if (UNSAFE_NAME.test(match[2])) return null
    const section = match[1].toLowerCase()
    add(`${section}.${match[2]}.${match[3].toLowerCase()}`, '')
    if (section === 'filter') add(`filter.${match[2]}.required`, 'false')
  }
  return args
}

/** "git version 2.55.0.windows.3" → [2, 55] */
export function parseGitVersion(output: string): [number, number] | null {
  const match = /git version (\d+)\.(\d+)/.exec(output)
  return match ? [Number(match[1]), Number(match[2])] : null
}

let lazyFetchGuarded: Promise<boolean> | null = null

/** 이 컴퓨터의 git이 GIT_NO_LAZY_FETCH를 아는지 (한 번만 확인) */
function hasLazyFetchGuard(cwd: string): Promise<boolean> {
  lazyFetchGuarded ??= runGitRaw(cwd, ['--version'], { timeoutMs: CONFIG_TIMEOUT_MS, maxBuffer: 4096 }).then((result) => {
    const version = parseGitVersion(result.stdout.toString('utf8'))
    if (!version) return false
    const [major, minor] = version
    return major > LAZY_FETCH_GUARD_VERSION[0] || (major === LAZY_FETCH_GUARD_VERSION[0] && minor >= LAZY_FETCH_GUARD_VERSION[1])
  })
  return lazyFetchGuarded
}

/**
 * 읽기 전용 git 명령을 안전하게 실행한다. 실패하거나 안전한지 알 수 없으면 null.
 * 먼저 설정에 있는 filter·diff 이름을 읽고(이 읽기는 아무것도 실행하지 않는다) 모두 꺼 둔 채로 실행한다.
 * status는 하위 모듈 안쪽을 들여다보지 않는다 (하위 모듈 자신의 설정은 여기서 끌 수 없으므로).
 */
export async function runSafeGit(cwd: string, args: string[], options: GitRunOptions): Promise<string | null> {
  const config = await runGitRaw(cwd, [...BASE_GIT_ARGS, 'config', '-z', '--name-only', '--get-regexp', CONFIG_KEYS_PATTERN], {
    timeoutMs: CONFIG_TIMEOUT_MS,
    maxBuffer: 1024 * 1024
  })
  // 1 = 맞는 설정이 없음(또는 git 저장소가 아님). 그 밖의 실패는 안전한지 알 수 없으니 실행하지 않는다.
  if (config.code !== 0 && config.code !== 1) return null
  const keysText = config.code === 0 ? decodeStrict(config.stdout) : ''
  if (keysText === null) return null
  const keys = keysText.split('\0').filter(Boolean)
  const neutral = neutralizeDrivers(keys)
  if (neutral === null) return null
  if (keys.some((key) => PARTIAL_CLONE_KEY.test(key)) && !(await hasLazyFetchGuard(cwd))) return null

  const command = args[0] === 'status' ? ['status', '--ignore-submodules=dirty', ...args.slice(1)] : args
  const result = await runGitRaw(cwd, ['--no-optional-locks', ...(options.hasPathPatterns ? [] : ['--literal-pathspecs']), ...BASE_GIT_ARGS, ...neutral, ...command], options)
  if (options.isOneEmpty && result.code === 1) return ''
  return result.code === 0 ? result.stdout.toString('utf8') : null
}
