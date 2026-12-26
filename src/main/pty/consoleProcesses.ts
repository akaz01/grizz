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
function ps(args: readonly string[], env?: NodeJS.ProcessEnv): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('/bin/ps', [...args], { timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, ...(env ? { env } : {}) }, (error, stdout) => resolve(error ? null : stdout))
  })
}

/** 켜진 때는 컴퓨터의 언어에 따라 다르게 적히므로, 읽을 때는 늘 같은 모양으로 받는다. */
const PLAIN_DATES = { LC_ALL: 'C' }

/**
 * `ps -axo pid=,tty=,lstart=` 에서 그 셸과 같은 터미널에 붙은 프로그램 번호들 (셸 자신은 뺀다). 셸이 없거나 터미널이 없으면 null
 * Windows의 콘솔 목록처럼 나중에 켠 것이 앞에 온다. (tabAgentFinder가 이 순서로 사용자가 켠 AI를 고른다)
 */
export function sameTerminal(output: string, shellPid: number): readonly number[] | null {
  const rows = [...output.matchAll(/^\s*(\d+)\s+(\S+)(.*)$/gm)].map((match) => ({ pid: Number(match[1]), tty: match[2], startedAt: Date.parse(match[3]) || 0 }))
  const tty = rows.find(({ pid }) => pid === shellPid)?.tty
  if (!tty || tty.startsWith('?')) return null
  return rows
    .filter((row) => row.tty === tty && row.pid !== shellPid)
    .sort((a, b) => b.startedAt - a.startedAt || b.pid - a.pid)
    .map(({ pid }) => pid)
}

/** 맥의 실행 파일 이름 → AI. (Homebrew의 agy는 antigravity라는 실행 파일을 켠다) */
const MAC_CLI: ReadonlyMap<string, CliKind> = new Map([['codex', 'codex'], ['agy', 'agy'], ['antigravity', 'agy']])

const GRACE_MS = 1_000
const GRACE_POLL_MS = 200

/** 프로그램 번호 → 켜진 때. (번호는 다시 쓰일 수 있어 켜진 때까지 같아야 같은 프로그램이다) */
async function startTimes(): Promise<ReadonlyMap<number, string>> {
  const output = (await ps(['-axo', 'pid=,lstart='], PLAIN_DATES)) ?? ''
  return new Map([...output.matchAll(/^\s*(\d+)\s+(.+?)\s*$/gm)].map((match) => [Number(match[1]), match[2]] as const))
}

/**
 * 맥: 셸을 끄기 직전에 그 터미널의 프로그램을 적어 두고, 끈 뒤 잠깐 기다렸다가 남은 것을 끄는 함수를 돌려준다.
 * 맥은 셸에만 끝내라고 알려서, nohup으로 켜거나 그 신호를 무시하는 프로그램이 보이지 않게 남는다. (Windows는 함께 꺼진다)
 */
export async function trackTerminal(shellPid: number): Promise<() => Promise<void>> {
  const [attached, times] = await Promise.all([consoleProcesses(shellPid), startTimes()])
  return endLeft([shellPid, ...(attached ?? [])], times)
}

/** `ps -axo pid=,ppid=` 에서 그 프로그램이 띄운 것들과, 그것들이 띄운 것들 */
export function descendantsOf(output: string, root: number): number[] {
  const rows = [...output.matchAll(/^\s*(\d+)\s+(\d+)\s*$/gm)].map((match) => ({ pid: Number(match[1]), parent: Number(match[2]) }))
  const found = [root]
  // found가 도는 동안 뒤에 붙으므로 자손의 자손까지 간다
  for (const parent of found) found.push(...rows.filter((row) => row.parent === parent && !found.includes(row.pid)).map(({ pid }) => pid))
  return found.slice(1)
}

/** 맥: trackTerminal과 같지만, 터미널 없이 켠 프로그램과 그 자손을 끈다. (채팅의 Claude) */
export async function trackChildren(root: number): Promise<() => Promise<void>> {
  const [output, times] = await Promise.all([ps(['-axo', 'pid=,ppid=']), startTimes()])
  return endLeft([root, ...descendantsOf(output ?? '', root)], times)
}

/** 그 프로그램들이 스스로 끝나기를 잠깐 기다렸다가 남은 것을 끄는 함수 */
function endLeft(pids: readonly number[], times: ReadonlyMap<number, string>): () => Promise<void> {
  const targets = pids.filter((pid) => times.has(pid))
  const left = async (): Promise<number[]> => {
    const now = await startTimes()
    return targets.filter((pid) => now.get(pid) === times.get(pid))
  }
  /** 모두 끝나거나 시간이 다 될 때까지 기다리고, 그때까지 남은 것을 돌려준다. */
  const waitForEnd = async (timeoutMs: number): Promise<number[]> => {
    const deadline = Date.now() + timeoutMs
    let remaining = await left()
    while (remaining.length > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, GRACE_POLL_MS))
      remaining = await left()
    }
    return remaining
  }
  return async () => {
    const remaining = await waitForEnd(GRACE_MS)
    for (const pid of remaining) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // 그사이 끝났다
      }
    }
    if (remaining.length > 0) await waitForEnd(GRACE_POLL_MS * 2)
  }
}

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
    const output = await ps(['-axo', 'pid=,tty=,lstart='], PLAIN_DATES)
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

/**
 * 맥의 ps는 따옴표 없이 보여 주므로, 빈칸이 든 설치 경로가 인자로 쪼개지지 않게 실행 파일 경로를 짧은 이름으로 바꾼다.
 * (`codex "review this"` 와 `codex review this` 는 ps로 가릴 수 없다: 그때는 터미널을 쓰는 방식을 본다. hasRawScreen)
 */
export function withShortName(commandLine: string, executable: string, kind: CliKind): string {
  return executable && commandLine.startsWith(executable) ? `${kind}${commandLine.slice(executable.length)}` : commandLine
}

/** `stty -a` 를 보고, 글자를 하나씩 받는 화면(대화하는 AI)이 그 터미널을 쓰고 있는지 */
export const hasRawScreen = (output: string): boolean => /(?:^|\s)-icanon(?:\s|$)/.test(output)

/** `ps -o etime=` 이 5초가 안 되었는지: 화면을 아직 못 띄웠을 수 있다 */
export const isYoung = (elapsed: string): boolean => /^\s*00:0[0-4]\s*$/.test(elapsed)

/** 맥: 한 번 일하는 명령처럼 보이는 codex가 사실은 첫 말을 그 낱말로 시작한 대화인지. 아직 모르면 null */
async function isCodexScreen(pid: number): Promise<boolean | null> {
  const [tty, elapsed] = await Promise.all([ps(['-o', 'tty=', '-p', String(pid)]), ps(['-o', 'etime=', '-p', String(pid)])])
  const name = tty?.trim() ?? ''
  if (!/^ttys?\d+$/.test(name)) return false
  const isRaw = await new Promise<boolean>((resolve) => {
    execFile('/bin/stty', ['-a', '-f', `/dev/${name}`], { timeout: TIMEOUT_MS }, (error, stdout) => resolve(!error && hasRawScreen(stdout)))
  })
  if (isRaw) return true
  return elapsed === null || isYoung(elapsed) ? null : false
}

const READ_COMMAND: Readonly<Record<CliKind, (commandLine: string) => CliRun>> = { codex: readCodexCommand, agy: readAgyCommand }

/** 그 번호의 AI가 무엇을 하는지. 알 수 없으면 null (PowerShell을 켜서 느리므로 새 AI를 처음 볼 때만 부른다) */
export async function cliRunOf(pid: number, kind: CliKind): Promise<CliRun | null> {
  if (IS_MAC) {
    const read = (column: string): Promise<string | null> => ps(['-ww', '-o', `${column}=`, '-p', String(Math.trunc(pid))])
    const [line, executable] = await Promise.all([read('command'), read('comm')])
    if (!line?.trim()) return null
    const run = READ_COMMAND[kind](withShortName(line.trim(), executable?.trim() ?? '', kind))
    if (run.isChat || kind !== 'codex') return run
    const isScreen = await isCodexScreen(Math.trunc(pid))
    return isScreen === null ? null : { isChat: isScreen }
  }
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const query = `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Math.trunc(pid)}').CommandLine`
  return new Promise((resolve) => {
    execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', query], { windowsHide: true, timeout: TIMEOUT_MS }, (error, stdout) =>
      resolve(error || !stdout.trim() ? null : READ_COMMAND[kind](stdout.trim()))
    )
  })
}
