// 실제 셸(터미널 속 프로그램)들을 만들고, 입력·출력·크기·종료를 관리한다.
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, posix, win32 } from 'node:path'
import type { PtyCreated, Result, ShellKind } from '../../shared/ipc'
import { resolveShellLaunch, type ShellEnvironment } from './shell'
import { getLanguage, t, type Language } from '../../shared/i18n'
import { HOST_PLATFORM, IS_MAC, type HostPlatform } from '../../shared/platform'
import { DEFAULT_SETTINGS } from '../../shared/settings'

/** 메인 내부용: 실제로 셸을 띄울 때 필요한 값 (화면에서 직접 받지 않는다) */
export interface PtyLaunchRequest {
  cwd: string
  cols: number
  rows: number
  shell?: ShellKind
  /** 셸이 뜬 뒤 바로 실행할 명령 (예: "claude"). 끝나도 셸은 남는다. */
  command?: string
  /** 이 셸에만 더 넣을 환경 변수 (예: mterm 통로 토큰) */
  env?: Record<string, string>
  /** PATH 맨 앞에 붙일 폴더 (예: mterm 명령이 있는 곳) */
  prependPath?: string
  /** false면 명령이 끝날 때 셸도 끝난다. (기본: 셸이 남는다) */
  stayOpen?: boolean
}

interface Disposable {
  dispose(): void
}

/** node-pty의 IPty 중 실제로 쓰는 부분만 (테스트에서 가짜로 바꿔 끼우기 쉽게) */
export interface PtyLike {
  readonly pid: number
  onData(listener: (data: string) => void): Disposable
  onExit(listener: (event: { exitCode: number }) => void): Disposable
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(): void
  pause(): void
  resume(): void
}

/** 화면이 아직 처리하지 못한 출력이 이만큼 쌓이면 셸을 잠깐 멈춘다. (화면이 얼지 않게) */
export const OUTPUT_HIGH_WATER = 256 * 1024
/** 이 아래로 줄어들면 다시 푼다. */
export const OUTPUT_LOW_WATER = 64 * 1024

export interface SpawnOptions {
  name: string
  cols: number
  rows: number
  cwd: string
  env: Record<string, string>
}

export type SpawnFn = (file: string, args: string[] | string, options: SpawnOptions) => PtyLike

export interface PtyManagerOptions {
  spawn: SpawnFn
  shellEnv: ShellEnvironment
  isDirectory(path: string): Promise<boolean>
  /** 맥: 셸을 끄기 직전에 부른다. 돌려준 함수는 끈 뒤에도 남은 그 터미널의 프로그램을 끈다. */
  trackTerminal?(shellPid: number): Promise<() => Promise<void>>
  onData(id: string, data: string): void
  onExit(id: string, exitCode: number): void
  /** 잘게 나뉜 출력을 모아 보내는 간격. 화면 갱신이 너무 잦아지는 것을 막는다. */
  flushIntervalMs?: number
}

interface Session {
  pty: PtyLike
  buffer: string
  timer: ReturnType<typeof setTimeout> | null
  dataSubscription: Disposable
  /** 셸 프로세스가 실제로 끝나면 풀리는 약속 */
  exited: Promise<void>
  /** 끄기 시작했으면: 셸과 남은 프로그램이 모두 끝날 때 풀리는 약속 */
  ended?: Promise<void>
  /** 화면으로 보냈지만 아직 처리했다는 알림이 오지 않은 글자 수 */
  unacked: number
  paused: boolean
}

const DEFAULT_FLUSH_MS = 8
const DEFAULT_KILL_TIMEOUT_MS = 2000
// 출력이 이만큼 쌓이면 기다리지 않고 바로 보낸다.
const MAX_BUFFER_CHARS = 64 * 1024
// 앱 내부에서만 쓰는 환경 변수는 사용자 셸로 넘기지 않는다.
const PRIVATE_ENV = /^(MULTITERM_|ELECTRON_RENDERER_URL$|ELECTRON_RUN_AS_NODE$)/

/** Windows는 환경 변수 이름의 대소문자를 구분하지 않으므로, 이미 있는 PATH(Path) 이름을 그대로 쓴다. */
function pathKey(env: Record<string, string>, platform: HostPlatform): string {
  if (platform !== 'win32') return 'PATH'
  return Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH'
}

function withPrependedPath(env: Record<string, string>, dir: string | undefined): Record<string, string> {
  if (!dir) return env
  const key = pathKey(env, HOST_PLATFORM)
  const current = env[key]
  return { ...env, [key]: current ? `${dir}${delimiter}${current}` : dir }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * Claude Code 공식 설치 프로그램은 ~/.local/bin 에 claude.exe(맥은 claude)를 두는데, 그 폴더가 PATH에 빠져 있을 때가 있다.
 * (npm 설치에서 자동으로 옮겨 간 직후 등) 그러면 Claude 탭에서 `claude`를 찾지 못하므로,
 * Grizz가 띄우는 셸에만 그 폴더를 PATH 맨 뒤에 붙인다. 컴퓨터의 PATH 설정은 바꾸지 않는다.
 * 맨 뒤라서 PATH에 이미 있는 다른 프로그램을 가리지 않는다.
 */
export function withClaudeInstallDir(
  env: Record<string, string>,
  home = homedir(),
  fileExists: (path: string) => boolean = isFile,
  platform: HostPlatform = HOST_PLATFORM
): Record<string, string> {
  const isWindows = platform === 'win32'
  const path = isWindows ? win32 : posix
  const dir = path.join(home, '.local', 'bin')
  if (!fileExists(path.join(dir, isWindows ? 'claude.exe' : 'claude'))) return env
  const key = pathKey(env, platform)
  const current = env[key] ?? ''
  const plain = (entry: string): string => (isWindows ? path.resolve(entry).toLowerCase() : path.resolve(entry))
  if (current.split(path.delimiter).filter(Boolean).some((entry) => plain(entry) === plain(dir))) return env
  return { ...env, [key]: current ? `${current}${path.delimiter}${dir}` : dir }
}

/** Dock에서 켠 맥 앱에는 글자 설정(LANG)이 없어 셸에서 한글이 깨진다. 아무것도 정해지지 않았을 때만 UTF-8로 정한다. */
export function withTextLocale(
  env: Record<string, string>,
  language: Language = getLanguage(),
  platform: HostPlatform = HOST_PLATFORM
): Record<string, string> {
  if (platform === 'win32' || env.LANG || env.LC_ALL || env.LC_CTYPE) return env
  return { ...env, LANG: language === 'ko' ? 'ko_KR.UTF-8' : 'en_US.UTF-8' }
}

export function buildShellEnv(
  extra: Record<string, string> | undefined,
  prependPath?: string
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !PRIVATE_ENV.test(key)) env[key] = value
  }
  const base = withClaudeInstallDir({ ...withTextLocale(env), COLORTERM: 'truecolor', TERM_PROGRAM: 'grizz', ...extra })
  // 맥의 로그인 셸은 PATH를 다시 짜면서 앞에 붙인 폴더를 뒤로 보낸다. 셸 설정을 다 읽은 뒤 다시 앞에 붙이게 알려 준다. (shell.ts)
  const hint: Record<string, string> = IS_MAC && prependPath ? { GRIZZ_BIN: prependPath } : {}
  return withPrependedPath({ ...base, ...hint }, prependPath)
}

export class PtyManager {
  private readonly sessions = new Map<string, Session>()
  private readonly closing = new Set<Promise<void>>()
  private nextId = 1
  private readonly flushMs: number

  constructor(private readonly options: PtyManagerOptions) {
    this.flushMs = options.flushIntervalMs ?? DEFAULT_FLUSH_MS
  }

  get size(): number {
    return this.sessions.size
  }

  async create(request: PtyLaunchRequest): Promise<Result<PtyCreated>> {
    if (!(await this.options.isDirectory(request.cwd))) {
      return { ok: false, error: t('폴더를 찾을 수 없어요: {0}', request.cwd) }
    }
    const launch = resolveShellLaunch(request.shell ?? DEFAULT_SETTINGS.defaultShell, request.command, this.options.shellEnv, request.stayOpen ?? true)
    if (!launch.ok) return launch

    let pty: PtyLike
    try {
      pty = this.options.spawn(launch.data.file, launch.data.args, {
        name: 'xterm-256color',
        cols: request.cols,
        rows: request.rows,
        cwd: request.cwd,
        env: buildShellEnv({ ...launch.data.env, ...request.env }, request.prependPath)
      })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      return { ok: false, error: t('셸을 시작하지 못했어요. ({0}) 자세한 내용: {1}', launch.data.file, detail) }
    }

    const id = `pty-${this.nextId++}`
    let markExited: () => void = () => {}
    const exited = new Promise<void>((resolve) => (markExited = resolve))
    const session: Session = {
      pty,
      buffer: '',
      timer: null,
      exited,
      unacked: 0,
      paused: false,
      dataSubscription: pty.onData((data) => this.enqueue(id, session, data))
    }
    this.sessions.set(id, session)

    pty.onExit(({ exitCode }) => {
      markExited()
      // 직접 종료한 셸(이미 목록에서 빠짐)은 알리지 않는다.
      if (this.sessions.get(id) !== session) return
      this.flush(id, session)
      this.sessions.delete(id)
      session.dataSubscription.dispose()
      this.options.onExit(id, exitCode)
    })

    return { ok: true, data: { id, pid: pty.pid } }
  }

  /** 그 셸의 프로그램 번호 */
  pidOf(id: string): number | undefined {
    return this.sessions.get(id)?.pty.pid
  }

  write(id: string, data: string): boolean {
    const session = this.sessions.get(id)
    if (!session) return false
    session.pty.write(data)
    return true
  }

  resize(id: string, cols: number, rows: number): boolean {
    const session = this.sessions.get(id)
    if (!session) return false
    try {
      session.pty.resize(cols, rows)
    } catch {
      // 이미 끝나 가는 셸의 크기 변경 실패는 무시해도 안전하다.
      return false
    }
    return true
  }

  /** 화면이 출력을 처리했다고 알려 오면, 밀린 양을 줄이고 충분히 줄었으면 셸을 다시 푼다. */
  ack(id: string, chars: number): boolean {
    const session = this.sessions.get(id)
    if (!session) return false
    session.unacked = Math.max(0, session.unacked - chars)
    if (session.paused && session.unacked < OUTPUT_LOW_WATER) {
      session.paused = false
      session.pty.resume()
    }
    return true
  }

  /** 셸을 끝낸다. 남은 출력과 종료 알림은 보내지 않는다. */
  kill(id: string): void {
    const session = this.sessions.get(id)
    if (!session) return
    this.sessions.delete(id)
    this.clearTimer(session)
    session.buffer = ''
    session.dataSubscription.dispose()
    const ended = this.end(session)
    session.ended = ended
    this.closing.add(ended)
    void ended.then(() => this.closing.delete(ended))
  }

  /** 셸을 끄고, 셸과 (맥에서는) 그 터미널에 남은 프로그램이 모두 끝나면 풀린다. */
  private async end(session: Session): Promise<void> {
    const { trackTerminal } = this.options
    const finish = trackTerminal ? await trackTerminal(session.pty.pid).catch(() => null) : null
    try {
      session.pty.kill()
    } catch {
      // 이미 종료된 셸
    }
    await Promise.all([session.exited, finish?.()])
  }

  /** 셸 하나를 끝내고, 실제로 끝나거나 시간 제한이 지날 때까지 기다린다. (같은 대화의 Claude를 이어서 켜기 전) */
  async killAndWait(id: string, timeoutMs = DEFAULT_KILL_TIMEOUT_MS): Promise<void> {
    const session = this.sessions.get(id)
    this.kill(id)
    if (!session?.ended) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs)))
    await Promise.race([session.ended, timeout])
    clearTimeout(timer)
  }

  /** 모든 셸을 끝내고, 실제로 끝나거나 시간 제한이 지날 때까지 기다린다. */
  async killAll(timeoutMs = DEFAULT_KILL_TIMEOUT_MS): Promise<void> {
    for (const id of [...this.sessions.keys()]) this.kill(id)
    if (this.closing.size === 0) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs)))
    await Promise.race([Promise.all([...this.closing]), timeout])
    clearTimeout(timer)
  }

  private enqueue(id: string, session: Session, data: string): void {
    session.buffer += data
    if (session.buffer.length >= MAX_BUFFER_CHARS) {
      this.flush(id, session)
      return
    }
    if (!session.timer) {
      session.timer = setTimeout(() => this.flush(id, session), this.flushMs)
    }
  }

  private flush(id: string, session: Session): void {
    this.clearTimer(session)
    if (session.buffer.length === 0) return
    const chunk = session.buffer
    session.buffer = ''
    this.options.onData(id, chunk)
    session.unacked += chunk.length
    if (!session.paused && session.unacked > OUTPUT_HIGH_WATER) {
      session.paused = true
      session.pty.pause()
    }
  }

  private clearTimer(session: Session): void {
    if (session.timer) {
      clearTimeout(session.timer)
      session.timer = null
    }
  }
}
