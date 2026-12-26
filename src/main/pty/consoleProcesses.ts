// 터미널 속에서 도는 프로그램 알아보기 (운영체제마다 다른 부분을 여기에 모아 둔다. 맥은 모두 ps로 본다)
import { execFile, fork, type ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'
import { SESSION_ID_PATTERN } from '../../shared/chat'
import { IS_MAC } from '../../shared/platform'
import type { CliKind, CliRun } from '../chat/tabAgentFinder'

const TIMEOUT_MS = 5_000
const EXIT_GRACE_MS = 200
/** AI마다 실행 파일 이름 */
const CLI_EXE: Readonly<Record<CliKind, string>> = { codex: 'codex.exe', agy: 'agy.exe' }

/** 맥의 ps를 한 번 부른다. 실패하면 null */
function ps(args: readonly string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('/bin/ps', [...args], { timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : stdout))
  })
}

/** `ps -axo pid=,tty=` 에서 그 셸과 같은 터미널에 붙은 프로그램 번호들 (셸 자신은 뺀다). 셸이 없거나 터미널이 없으면 null */
export function sameTerminal(output: string, shellPid: number): readonly number[] | null {
  const rows = [...output.matchAll(/^\s*(\d+)\s+(\S+)/gm)].map((match) => ({ pid: Number(match[1]), tty: match[2] }))
  const tty = rows.find(({ pid }) => pid === shellPid)?.tty
  if (!tty || tty.startsWith('?')) return null
  return rows.filter((row) => row.tty === tty && row.pid !== shellPid).map(({ pid }) => pid)
}

/** 맥의 실행 파일 이름 → AI. (Homebrew의 agy는 antigravity라는 실행 파일을 켠다) */
const MAC_CLI: ReadonlyMap<string, CliKind> = new Map([['codex', 'codex'], ['agy', 'agy'], ['antigravity', 'agy']])

/** `ps -axo pid=,comm=` 에서 Codex·agy의 프로그램 번호들 (comm은 실행 파일의 전체 경로다) */
export function parseCliList(output: string): ReadonlyMap<number, CliKind> {
  const rows = [...output.matchAll(/^\s*(\d+)\s+(.+?)\s*$/gm)]
  return new Map(
    rows.flatMap((match) => {
      const kind = MAC_CLI.get(basename(match[2]))
      return kind ? [[Number(match[1]), kind] as const] : []
    })
  )
}

/** node-pty에 들어 있는 "콘솔 목록" 도우미. (설치된 앱에서는 압축 파일 밖에 있다) */
function listAgentPath(): string {
  return createRequire(__filename).resolve('node-pty/lib/conpty_console_list_agent.js').replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked')
}

/**
 * 그 셸의 콘솔에 붙어 있는 프로그램 번호들 (셸 자신은 뺀다). 알 수 없으면 null
 * 콘솔 하나에는 프로그램이 하나만 붙어 볼 수 있어서, 잠깐 켜지는 도우미가 대신 본다. (실측 0.05초)
 */
export async function consoleProcesses(shellPid: number): Promise<readonly number[] | null> {
  if (IS_MAC) {
    const output = await ps(['-axo', 'pid=,tty='])
    return output === null ? null : sameTerminal(output, shellPid)
  }
  return new Promise((resolve) => {
    let agent: ChildProcess
    try {
      agent = fork(listAgentPath(), [String(shellPid)], { silent: true })
    } catch {
      return resolve(null) // 도우미 파일이 없거나 켤 수 없다
    }
    const finish = (pids: readonly number[] | null): void => {
      clearTimeout(timer)
      agent.kill()
      resolve(pids)
    }
    const timer = setTimeout(() => finish(null), TIMEOUT_MS)
    agent.on('message', (message: { consoleProcessList?: unknown }) => {
      const list = message.consoleProcessList
      const isList = Array.isArray(list) && list.every((pid) => typeof pid === 'number') && list.includes(shellPid)
      finish(isList ? list.filter((pid) => pid !== shellPid && pid !== agent.pid) : null)
    })
    agent.once('error', () => finish(null))
    // 끝났다는 소식이 답보다 먼저 올 수 있어 잠깐 기다린다. 답을 준 뒤라면 아무 일도 하지 않는다. (약속은 한 번만 풀린다)
    agent.once('exit', () => setTimeout(() => finish(null), EXIT_GRACE_MS))
  })
}

/** `tasklist /fo csv` 의 줄들에서 프로그램 번호만 */
export function parseTasklist(csv: string): ReadonlySet<number> {
  return new Set([...csv.matchAll(/^"[^"]+","(\d+)"/gm)].map((match) => Number(match[1])))
}

/** 이 컴퓨터에서 그 이름으로 도는 프로그램 번호들. 알 수 없으면 null */
function processesNamed(exe: string): Promise<ReadonlySet<number> | null> {
  const tasklist = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tasklist.exe')
  return new Promise((resolve) => {
    execFile(tasklist, ['/fi', `IMAGENAME eq ${exe}`, '/fo', 'csv', '/nh'], { windowsHide: true, timeout: TIMEOUT_MS }, (error, stdout) =>
      resolve(error ? null : parseTasklist(stdout))
    )
  })
}

/** 이 컴퓨터에서 도는 Codex·agy의 프로그램 번호들. 알 수 없으면 null (이름으로 거르면 전체를 보는 것보다 빨라서 나눠서 함께 본다) */
export async function cliProcesses(): Promise<ReadonlyMap<number, CliKind> | null> {
  if (IS_MAC) {
    const output = await ps(['-axo', 'pid=,comm='])
    return output === null ? null : parseCliList(output)
  }
  const [codexes, agys] = await Promise.all([processesNamed(CLI_EXE.codex), processesNamed(CLI_EXE.agy)])
  if (!codexes || !agys) return null
  return new Map<number, CliKind>([...[...codexes].map((pid) => [pid, 'codex'] as const), ...[...agys].map((pid) => [pid, 'agy'] as const)])
}

/** 사람과 대화하지 않고 한 번 일하거나 뒤에서 도는 Codex 명령들 (codex exec 등) */
const CODEX_BACKGROUND = new Set(['exec', 'e', 'review', 'mcp', 'mcp-server', 'app-server', 'exec-server', 'proto', 'sandbox', 'login', 'logout'])

/** 다음 칸이 값인 옵션들 (codex -p review 의 review는 명령이 아니라 설정 이름이다) */
const CODEX_VALUE_OPTIONS = new Set(['-c', '--config', '-m', '--model', '-p', '--profile', '-C', '--cd', '-s', '--sandbox', '-a', '--ask-for-approval', '-i', '--image', '--add-dir', '--enable', '--disable', '--local-provider'])

/** 명령줄을 인자로 나눈다. (따옴표로 묶은 첫 말은 한 덩어리로 본다. 맨 앞 프로그램 이름은 뺀다) */
const argsOf = (commandLine: string): string[] => (commandLine.match(/(?:"[^"]*"|[^\s"])+/g) ?? []).slice(1)

/** 명령줄을 보고, 사람과 대화하는 Codex인지와 이어 연 대화의 번호를 읽는다. */
export function readCodexCommand(commandLine: string): CliRun {
  const args = argsOf(commandLine)
  const words = args.filter((arg, index) => !arg.startsWith('-') && !CODEX_VALUE_OPTIONS.has(args[index - 1]))
  if (CODEX_BACKGROUND.has(words[0])) return { isChat: false }
  const isResumed = words[0] === 'resume' && SESSION_ID_PATTERN.test(words[1] ?? '')
  return { isChat: true, ...(isResumed ? { sessionId: words[1] } : {}) }
}

/** 화면을 띄우고 사람과 대화하는 agy 하위 명령 (그 밖의 하위 명령은 한 번 일하고 끝나거나 뒤에서 돈다) */
const AGY_CHAT_COMMANDS = new Set(['agentview'])
/** 한 번 답하고 끝나거나(-p), 터미널 대신 웹 화면을 여는(--hub) agy 옵션 */
const AGY_BACKGROUND_OPTIONS = new Set(['-p', '--print', '--prompt', '--hub'])
const AGY_RESUME_OPTIONS = new Set(['--conversation', '-r', '--resume'])

/** 명령줄을 보고, 사람과 대화하는 agy인지와 이어 연 대화의 번호를 읽는다. (하위 명령은 맨 앞에만 온다) */
export function readAgyCommand(commandLine: string): CliRun {
  const args = argsOf(commandLine).flatMap((arg) => {
    const parts = /^(-[^=]+)=(.*)$/.exec(arg)
    return parts ? [parts[1], parts[2]] : [arg]
  })
  const isSubcommand = args[0] !== undefined && !args[0].startsWith('-') && !AGY_CHAT_COMMANDS.has(args[0])
  if (isSubcommand || args.some((arg) => AGY_BACKGROUND_OPTIONS.has(arg))) return { isChat: false }
  const sessionId = args.find((_, index) => AGY_RESUME_OPTIONS.has(args[index - 1]))
  return { isChat: true, ...(sessionId && SESSION_ID_PATTERN.test(sessionId) ? { sessionId } : {}) }
}

const READ_COMMAND: Readonly<Record<CliKind, (commandLine: string) => CliRun>> = { codex: readCodexCommand, agy: readAgyCommand }

/** 그 번호의 AI가 무엇을 하는지. 알 수 없으면 null (PowerShell을 켜서 느리므로 새 AI를 처음 볼 때만 부른다) */
export async function cliRunOf(pid: number, kind: CliKind): Promise<CliRun | null> {
  if (IS_MAC) {
    const line = (await ps(['-ww', '-o', 'command=', '-p', String(Math.trunc(pid))]))?.trim()
    return line ? READ_COMMAND[kind](line) : null
  }
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const query = `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Math.trunc(pid)}').CommandLine`
  return new Promise((resolve) => {
    execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', query], { windowsHide: true, timeout: TIMEOUT_MS }, (error, stdout) =>
      resolve(error || !stdout.trim() ? null : READ_COMMAND[kind](stdout.trim()))
    )
  })
}
