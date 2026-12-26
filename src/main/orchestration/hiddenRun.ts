// `mterm exec`: 사용자가 [실행]을 누른 명령 하나를 창 없이(pty가 아닌 숨은 자식 프로세스로) 한 번 실행하고 출력을 모은다.
// 출력(표준 출력·오류를 합친 것)은 끝부분 64KB만 남긴다. 시간이 다 되거나 지휘가 끝나면 우리가 만든 그 프로세스 트리만 끈다.
// 셸은 확인할 때 정한 것만 쓰고, 앱 내부 통로 환경 변수(MULTITERM_*)는 넘기지 않는다. (그 안에서 mterm을 쓰지 못하게)
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import type { Result, ShellKind } from '../../shared/ipc'
import { IS_MAC } from '../../shared/platform'

export const MAX_EXEC_OUTPUT_BYTES = 64 * 1024
/** 프로세스가 끝난 뒤 출력 통로가 닫히기를 기다리는 시간 (손자 프로세스가 통로를 쥐고 있을 수 있다) */
const EXIT_GRACE_MS = 2_000
/** 끄라고 한 뒤 끝나기를 기다리는 최대 시간 */
const KILL_GRACE_MS = 5_000
/** PowerShell 출력을 UTF-8로 받는다 (Windows PowerShell 5.1은 기본이 지역 코드 페이지라 한글이 깨진다) */
const POWERSHELL_UTF8 = '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); '
/** 앱 내부에서만 쓰는 환경 변수 (대소문자 무시: Windows) */
const PRIVATE_ENV = /^(MULTITERM_|ELECTRON_RUN_AS_NODE$|ELECTRON_RENDERER_URL$)/i
const BASH_COMMAND_ENV = 'GRIZZ_EXEC_COMMAND'
/** 자른 자리에 생기는 깨진 글자, 맨 앞 BOM (원문에 글자를 직접 쓰지 않으려고 번호로 만든다) */
const REPLACEMENT_CHAR = String.fromCharCode(0xfffd)
const BOM = String.fromCharCode(0xfeff)

export interface HiddenLaunch {
  command: string
  cwd: string
  shell: ShellKind
  timeoutMs: number
}

export interface HiddenRunResult {
  /** 프로세스의 종료 코드 (시간 초과·멈춤으로 끈 경우 null) */
  exitCode: number | null
  output: string
  /** 앞부분을 잘랐는지 */
  truncated: boolean
  timedOut: boolean
  /** 지휘가 끝나 앱이 끈 것 */
  stopped: boolean
}

export interface ShellProgram {
  file: string
  args: string[]
  /** cmd: 명령줄을 그대로 넘긴다 (cmd는 역슬래시로 감싼 따옴표를 모른다) */
  verbatim: boolean
  env?: Record<string, string>
  /** 출력이 UTF-8이 아닐 때 읽을 글자 인코딩 (cmd 내장 명령은 콘솔의 처음 코드 페이지로 쓴다) */
  legacyEncoding?: string
}

export interface ShellPrograms {
  powershell: string
  gitBash: string | null
  comspec: string
  /** cmd 출력이 UTF-8이 아닐 때 쓸 인코딩 (모르면 null) */
  cmdEncoding: string | null
}

/** 셸마다 숨은 실행 방법. Git Bash가 없으면 null */
export function hiddenShellProgram(shell: ShellKind, command: string, programs: ShellPrograms): ShellProgram | null {
  switch (shell) {
    case 'powershell':
      return { file: programs.powershell, args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', POWERSHELL_UTF8 + command], verbatim: false }
    case 'cmd':
      // /S: 맨 앞·뒤 따옴표 한 쌍만 벗긴다(보조 터미널과 같다). /D: 자동 실행(AutoRun) 명령을 돌리지 않는다.
      // (chcp 65001을 앞에 붙여도 같은 줄의 echo는 처음 코드 페이지로 쓴다: 그래서 명령은 그대로 두고 읽을 때 맞춘다)
      return {
        file: programs.comspec,
        args: ['/d', '/s', '/c', `"${command}"`],
        verbatim: true,
        ...(programs.cmdEncoding ? { legacyEncoding: programs.cmdEncoding } : {})
      }
    case 'zsh':
      return { file: '/bin/zsh', args: ['-l', '-c', `eval "$${BASH_COMMAND_ENV}"`], verbatim: false, env: { [BASH_COMMAND_ENV]: command } }
    case 'gitbash':
      if (!programs.gitBash) return null
      // 명령은 환경 변수로 넘긴다 (명령 안의 따옴표·& 가 인자 처리에 섞이지 않게: 보조 터미널과 같은 방식)
      return { file: programs.gitBash, args: ['--login', '-c', `eval "$${BASH_COMMAND_ENV}"`], verbatim: false, env: { [BASH_COMMAND_ENV]: command } }
  }
}

/** 앱 내부 환경 변수를 뺀 새 환경 */
export function publicEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined && !PRIVATE_ENV.test(entry[0]))
  )
}

/** Windows 코드 페이지 번호 → 글자 인코딩 이름 (읽을 수 없는 것은 null: 그때는 UTF-8로 읽는다) */
export function encodingForCodePage(codePage: number): string | null {
  const named: Record<number, string> = { 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 866: 'ibm866', 65001: 'utf-8' }
  if (named[codePage]) return named[codePage]
  return codePage === 874 || (codePage >= 1250 && codePage <= 1258) ? `windows-${codePage}` : null
}

/** UTF-8로 맞으면 UTF-8, 아니면 legacy 인코딩으로 읽는다. (그 인코딩을 모르면 UTF-8) */
export function decodeOutput(bytes: Buffer, legacy?: string): string {
  if (!legacy) return bytes.toString('utf8')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    try {
      return new TextDecoder(legacy).decode(bytes)
    } catch {
      return bytes.toString('utf8')
    }
  }
}

function trimStart(text: string, char: string): string {
  let start = 0
  while (text[start] === char) start++
  return text.slice(start)
}

/** 출력 끝부분만 모은다. (넘치면 앞을 버린다) */
export class OutputTail {
  private kept: Buffer = Buffer.alloc(0)
  private isCut = false

  constructor(private readonly limit: number = MAX_EXEC_OUTPUT_BYTES) {}

  push(chunk: Buffer): void {
    const joined = Buffer.concat([this.kept, chunk])
    const over = joined.length - this.limit
    this.isCut = this.isCut || over > 0
    this.kept = over > 0 ? joined.subarray(over) : joined
  }

  get truncated(): boolean {
    return this.isCut
  }

  /** 글 (자른 자리의 깨진 글자와 맨 앞 BOM은 뗀다). legacy: UTF-8이 아닐 때 읽을 인코딩 */
  text(legacy?: string): string {
    // 자른 자리가 UTF-8 글자 가운데면 그 조각(이어지는 바이트)을 먼저 버린다: UTF-8 검사가 그것 때문에 틀리지 않게.
    let start = 0
    while (this.isCut && start < 3 && start < this.kept.length && (this.kept[start] & 0xc0) === 0x80) start++
    const text = decodeOutput(this.kept.subarray(start), legacy)
    return trimStart(this.isCut ? trimStart(text, REPLACEMENT_CHAR) : text, BOM)
  }
}

/** 우리가 만든 프로세스와 그 자식들만 끈다. (taskkill /T: 그 번호 아래 트리. 맥: runHidden이 따로 묶어 띄운 프로세스 그룹) */
export function killProcessTree(pid: number, systemRoot: string = process.env.SystemRoot ?? 'C:/Windows'): void {
  if (IS_MAC) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // 이미 모두 끝났다
    }
    return
  }
  const child = spawn(join(systemRoot, 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
  child.on('error', () => {})
}

export interface HiddenRunDeps {
  program(shell: ShellKind, command: string): ShellProgram | null
  /** 넘길 환경 (publicEnv로 한 번 더 거른다) */
  env: Readonly<Record<string, string | undefined>>
  killTree(pid: number): void
}

interface Watch {
  legacy?: string
  tail: OutputTail
  timedOut: boolean
  stopped: boolean
  exitCode: number | null
}

function resultOf(watch: Watch): HiddenRunResult {
  const isKilled = watch.timedOut || watch.stopped
  return {
    exitCode: isKilled ? null : watch.exitCode,
    output: watch.tail.text(watch.legacy),
    truncated: watch.tail.truncated,
    timedOut: watch.timedOut,
    stopped: watch.stopped
  }
}

/** 명령 하나를 숨은 자식 프로세스로 실행한다. 시작하지 못하면 오류. */
export function runHidden(launch: HiddenLaunch, deps: HiddenRunDeps, signal?: AbortSignal): Promise<Result<HiddenRunResult>> {
  const program = deps.program(launch.shell, launch.command)
  if (!program) return Promise.resolve({ ok: false, error: 'Git Bash was not found on this computer; nothing was run' })
  if (signal?.aborted) return Promise.resolve({ ok: false, error: 'the run ended; nothing was run' })
  return new Promise((resolve) => {
    const child = spawn(program.file, program.args, {
      cwd: launch.cwd,
      env: publicEnv({ ...deps.env, ...program.env }),
      windowsHide: true,
      // 맥: 자식들까지 한 그룹으로 묶어야 시간이 다 됐을 때 함께 끌 수 있다
      detached: IS_MAC,
      windowsVerbatimArguments: program.verbatim,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const watch: Watch = { legacy: program.legacyEncoding, tail: new OutputTail(), timedOut: false, stopped: false, exitCode: null }
    const timers: ReturnType<typeof setTimeout>[] = []
    let settled = false
    // 끝난 뒤에는 그 번호를 끄지 않는다: Windows가 같은 번호를 다른 프로세스에 다시 줄 수 있다.
    let hasExited = false
    const finish = (result: Result<HiddenRunResult>): void => {
      if (settled) return
      settled = true
      timers.forEach(clearTimeout)
      signal?.removeEventListener('abort', onAbort)
      child.stdout.destroy()
      child.stderr.destroy()
      resolve(result)
    }
    const done = (): void => finish({ ok: true, data: resultOf(watch) })
    const stop = (): void => {
      if (child.pid !== undefined && !hasExited) deps.killTree(child.pid)
      timers.push(setTimeout(done, KILL_GRACE_MS))
    }
    // 이미 끝났으면 손대지 않는다 (출력 통로가 닫히기를 기다리는 중일 뿐)
    const onAbort = (): void => {
      if (hasExited) return
      watch.stopped = true
      stop()
    }
    const onTimeout = (): void => {
      if (hasExited) return
      watch.timedOut = true
      stop()
    }
    timers.push(setTimeout(onTimeout, launch.timeoutMs))
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', (chunk: Buffer) => watch.tail.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => watch.tail.push(chunk))
    child.on('error', (error) => finish({ ok: false, error: `could not start the shell: ${error.message}` }))
    child.on('exit', (code) => {
      hasExited = true
      watch.exitCode = code
      timers.push(setTimeout(done, EXIT_GRACE_MS))
    })
    child.on('close', done)
  })
}
