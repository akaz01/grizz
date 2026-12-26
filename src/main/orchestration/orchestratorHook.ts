// 터미널로 보는 Claude 지휘자와 Claude 일꾼에게 거는 PreToolUse hook을 만든다.
// 지휘자의 셸 명령(PowerShell·Bash 도구)은 엄격한 모양의 mterm 명령 하나뿐일 때만 묻지 않고 통과(allow)하고,
// 그 밖(다른 명령, 명령을 실행하는 다른 도구)은 모두 Claude의 허락 창으로 사용자에게 묻게(ask) 한다.
// 일꾼의 hook은 같은 모양의 mterm 명령만 통과시키고, 나머지에는 아무 결정도 하지 않는다. (평소처럼 Claude가 사용자에게 묻는다)
// 사용자의 Claude 설정 파일은 건드리지 않는다: 앱이 userData에 따로 만든 설정 파일을 그 실행에만 `--settings`로 준다.
// hook 스크립트는 파일이 아니라 설정 안의 인자(-EncodedCommand)에 들어 있어, 실행 중에 스크립트 파일을 바꿔치기할 수 없다.
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Result } from '../../shared/ipc'
import { CLI_NAME, CONTROL_ENV_PIPE, CONTROL_ENV_TOKEN, clientTimeoutMs, HOOK_CHECK_COMMAND } from '../../shared/control'
import type { AutoAcceptMode } from '../../shared/autoAccept'
import { CLAUDE_COMMAND_TOOLS, CLAUDE_SHELL_TOOLS, CONTROL_LINE_BODY, MAX_CONTROL_LINE_LENGTH } from '../../shared/controlCommandLine'
import { writeIfChanged } from '../control/cliInstall'
import { t, type TextKey } from '../../shared/i18n'

export type HookRole = 'orchestrator' | 'worker'

export const HOOK_SETTINGS_NAME = 'orchestrator-settings.json'
export const WORKER_HOOK_SETTINGS_NAME = 'worker-settings.json'
/** 설정 파일 이름. 자동 수락마다 따로 둔다: 다르게 고른 두 지휘자가 서로의 설정을 덮어쓰지 않게 */
const settingsName = (role: HookRole, mode: AutoAcceptMode): string => {
  if (role === 'worker') return WORKER_HOOK_SETTINGS_NAME
  return mode === 'ask' ? HOOK_SETTINGS_NAME : `orchestrator-${mode}-settings.json`
}

const BACKSLASH = String.fromCharCode(0x5c)
const CRLF = String.fromCharCode(13, 10)
const ALLOW_REASON = 'Grizz: mterm'
export const AUTO_REASON = 'Grizz: automatic acceptance chosen by the user'
/** 모두 자동 수락: 앱에 물어볼 도구들. (질문 도구는 넣지 않는다: 사용자의 답이 있어야 한다) */
const ALL_MODE_TOOLS: readonly string[] = [...CLAUDE_COMMAND_TOOLS, 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'mcp__.*']
export const ASK_REASON = 'Grizz: the user confirms every shell command of the orchestrator'
export const OUTSIDE_REASON = 'Grizz: outside the project folder, or not clear where it goes'
export const SECRET_REASON = 'Grizz: this would show the contents of a secret file such as .env'
/** 출력하지 못했을 때: 종료 코드 2 = Claude가 그 도구 호출을 막는다 (빈 출력 + 0 이면 원래 규칙으로 진행해 빈틈이 생긴다) */
const BLOCK_EXIT_CODE = 2
/** 앱에 보내지 않는 칸: 고칠 내용은 길고, 어디의 일인지와 상관없다 */
const BODY_FIELDS: readonly string[] = ['content', 'old_string', 'new_string', 'edits', 'new_source']
/** 앱의 통로에 접속하기를 기다리는 시간 */
const PIPE_CONNECT_MS = 3000
/** Windows 통로 주소에서 이름 앞에 붙는 글자 수 */
const PIPE_ROOT_LENGTH = 9
/** hook이 앱의 답(사용자가 막대에서 고른 것)을 기다리는 최대 시간(초). 넘으면 Claude가 평소처럼 묻는다 */
const AUTO_HOOK_TIMEOUT_SECONDS = Math.ceil(clientTimeoutMs(HOOK_CHECK_COMMAND, {}) / 1000) + 30
/** 자체 확인에서 hook 한 번의 답을 기다리는 시간 */
const SELF_TEST_TIMEOUT_MS = 20_000

/** PowerShell 작은따옴표 글 안에 넣을 수 있는지 (ASCII만, 작은따옴표 없음) */
function assertSafeForPowerShell(text: string): void {
  if (text.includes("'") || /[^\x20-\x7e]/.test(text)) throw new Error(t('hook 규칙에 넣을 수 없는 글자가 있어요.'))
}

const hookOutput = (decision: 'allow' | 'ask', reason: string): string =>
  `'{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"${decision}","permissionDecisionReason":"${reason}"}}'`

/**
 * hook 스크립트. 표준 입력(UTF-8)의 JSON에서 tool_name·tool_input.command를 읽어 controlCommandLine.ts와 같은 정규식으로 판별한다.
 * 판별 중 어떤 오류가 나도 ask. 출력하지 못하면(또는 뜻밖의 오류면) 종료 코드 2로 그 도구 호출을 막는다.
 * 일꾼은 다르다: allow가 아니거나 오류가 나면 아무것도 출력하지 않고 0으로 끝낸다. 통과만 시키는 장치라, 답이 없으면 전처럼 묻는다.
 * 전체가 ASCII라 PowerShell이 어떤 코드 페이지로 읽어도 같다. 출력도 ASCII(=BOM 없는 UTF-8)로 쓴다.
 */
export function hookScript(role: HookRole = 'orchestrator', mode: AutoAcceptMode = 'ask'): string {
  // .NET의 $ 는 끝 줄바꿈 앞에서도 맞으므로 \A ... \z 로 고정한다.
  const pattern = `${BACKSLASH}A(?:${CONTROL_LINE_BODY})${BACKSLASH}z`
  assertSafeForPowerShell(pattern)
  const isShellTool = CLAUDE_SHELL_TOOLS.map((tool) => `$tool -ceq '${tool}'`).join(' -or ')
  const isWorker = role === 'worker'
  const failCode = isWorker ? 0 : BLOCK_EXIT_CODE
  const otherwise = isWorker ? '$null' : hookOutput('ask', ASK_REASON)
  return [
    "$ErrorActionPreference = 'Stop'",
    `trap { exit ${failCode} }`,
    `$json = ${otherwise}`,
    'try {',
    '  $buffer = New-Object System.IO.MemoryStream',
    '  [Console]::OpenStandardInput().CopyTo($buffer)',
    '  $payload = [System.Text.Encoding]::UTF8.GetString($buffer.ToArray()) | ConvertFrom-Json',
    '  $tool = $payload.tool_name',
    '  $command = $payload.tool_input.command',
    `  $pattern = '${pattern}'`,
    `  if ((${isShellTool}) -and $command -is [string] -and $command.Length -le ${MAX_CONTROL_LINE_LENGTH} -and [regex]::IsMatch($command, $pattern)) {`,
    `    $json = ${hookOutput('allow', ALLOW_REASON)}`,
    '  }',
    ...(role === 'orchestrator' ? autoAcceptLines(mode) : []),
    '} catch {',
    `  $json = ${otherwise}`,
    '}',
    ...(isWorker ? ['if ($null -eq $json) { exit 0 }'] : []),
    'try {',
    '  $bytes = [System.Text.Encoding]::ASCII.GetBytes($json)',
    '  $stdout = [Console]::OpenStandardOutput()',
    // 표준 출력을 쓸 수 없으면 .NET은 오류 대신 아무 데도 안 쓰는 통로(Stream.Null)를 준다: 빈 출력 + 0 이 되지 않게 막는다.
    "  if ([object]::ReferenceEquals($stdout, [System.IO.Stream]::Null) -or -not $stdout.CanWrite) { throw 'no stdout' }",
    '  $stdout.Write($bytes, 0, $bytes.Length)',
    '  $stdout.Flush()',
    '} catch {',
    ...(isWorker ? [] : ["  [Console]::Error.WriteLine('Grizz: the orchestrator hook could not answer, so this tool call is blocked.')"]),
    `  exit ${failCode}`,
    '}',
    'exit 0'
  ].join(CRLF)
}

/**
 * 자동 수락일 때 hook에 더하는 줄: 앱에 물어 앱의 답을 그대로 낸다. (all도 묻는다: 프로젝트 밖의 일은 사용자가 정한다)
 * 규칙을 hook 안에 넣지 않는다: Claude Code는 약 8천 자가 넘는 hook 명령줄을 막고 그 도구 호출도 막는다(2.1.358에서 확인). 앱만 판단하면 규칙도 한곳에만 있다.
 * (파일 고치기는 auto에서도 Claude가 묻는다: 이 hook은 셸 도구에만 건다)
 * 통로가 없거나 답이 이상하면 오류가 나고, 바깥의 catch가 ask로 되돌린다.
 */
function autoAcceptLines(mode: AutoAcceptMode): string[] {
  if (mode === 'ask') return []
  const input =
    mode === 'all'
      ? [
          "    if ($tool -cmatch '^(Edit|MultiEdit|Write|NotebookEdit)$') {",
          `      foreach ($name in ${BODY_FIELDS.map((name) => `'${name}'`).join(',')}) { $payload.tool_input.PSObject.Properties.Remove($name) }`,
          '    }',
          '    $text = ConvertTo-Json -Compress -Depth 100 @{ tool_name = $tool; tool_input = $payload.tool_input; cwd = $payload.cwd }'
        ]
      : ['    $text = [Text.Encoding]::UTF8.GetString($buffer.ToArray())']
  return [
    '  else {',
    ...input,
    `    $pipe = New-Object IO.Pipes.NamedPipeClientStream('.', $env:${CONTROL_ENV_PIPE}.Substring(${PIPE_ROOT_LENGTH}), 'InOut')`,
    `    $pipe.Connect(${PIPE_CONNECT_MS})`,
    `    $line = ConvertTo-Json -Compress @{ token = $env:${CONTROL_ENV_TOKEN}; command = '${HOOK_CHECK_COMMAND}'; args = @{ mode = '${mode}'; input = $text } }`,
    '    $bytes = [Text.Encoding]::UTF8.GetBytes($line + [char]10)',
    '    $pipe.Write($bytes, 0, $bytes.Length)',
    '    $answer = (New-Object IO.StreamReader($pipe)).ReadLine() | ConvertFrom-Json',
    "    if ($answer.data -isnot [string] -or $answer.data -notlike '*permissionDecision*') { throw 'no answer' }",
    '    $json = $answer.data',
    '  }'
  ]
}

/** powershell.exe에 줄 인자. 스크립트는 UTF-16LE를 base64로 바꿔 -EncodedCommand 로 넣는다. */
export function hookArgs(role: HookRole = 'orchestrator', mode: AutoAcceptMode = 'ask'): string[] {
  const encoded = Buffer.from(hookScript(role, mode), 'utf16le').toString('base64')
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded]
}

/**
 * `--settings`로 줄 설정. 명령은 exec 형태(command + args)라 셸 따옴표 처리 없이 인자가 그대로 간다.
 * powershell.exe는 PATH에서 찾지 않고 Windows 폴더의 전체 경로를 쓴다.
 * 일꾼은 mterm으로 시작하는 명령일 때만 돌린다(if): 다른 명령마다 PowerShell을 띄워 느려지지 않게.
 */
export function hookSettings(powershellPath: string, role: HookRole = 'orchestrator', mode: AutoAcceptMode = 'ask'): string {
  const isAsking = role === 'orchestrator' && mode === 'auto'
  const run = { type: 'command', command: powershellPath, args: hookArgs(role, mode), ...(isAsking ? { timeout: AUTO_HOOK_TIMEOUT_SECONDS } : {}) }
  const askedTools = mode === 'all' ? ALL_MODE_TOOLS : CLAUDE_COMMAND_TOOLS
  const entry =
    role === 'worker'
      ? { matcher: CLAUDE_SHELL_TOOLS.join('|'), hooks: CLAUDE_SHELL_TOOLS.map((tool) => ({ ...run, if: `${tool}(${CLI_NAME} *)` })) }
      : { matcher: askedTools.join('|'), hooks: [run] }
  const settings = { hooks: { PreToolUse: [entry] } }
  return `${JSON.stringify(settings, null, 2)}${CRLF}`
}

/** Windows PowerShell 5.1의 전체 경로 (모든 Windows에 있다) */
export function windowsPowerShellPath(systemRoot: string | undefined): string {
  return join(systemRoot || 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

/** hook을 실제로 한 번 돌려 결정(allow·ask)을 받는다. 못 받으면 null */
export function runHookOnce(powershellPath: string, args: readonly string[], input: string): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value: string | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const child = spawn(powershellPath, [...args], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    const timer = setTimeout(() => {
      child.kill()
      finish(null)
    }, SELF_TEST_TIMEOUT_MS)
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.stdin.on('error', () => {})
    child.on('error', () => finish(null))
    child.on('close', (code) => finish(code === 0 ? decisionOf(Buffer.concat(chunks).toString('utf8')) : null))
    child.stdin.end(Buffer.from(input, 'utf8'))
  })
}

function decisionOf(output: string): string | null {
  try {
    const parsed = JSON.parse(output) as { hookSpecificOutput?: { permissionDecision?: unknown } }
    const decision = parsed.hookSpecificOutput?.permissionDecision
    return typeof decision === 'string' ? decision : null
  } catch {
    return null
  }
}

const sampleInput = (command: string): string =>
  JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'PowerShell', tool_input: { command } })

/** 표본 두 개(mterm 명령 → allow, 되돌리기 어려운 명령 → 지휘자는 ask·일꾼은 결정 없음. 자동 수락도 앱에 물을 수 없는 여기서는 ask)로 이 컴퓨터에서 hook이 제대로 도는지 확인한다. */
export async function selfTestHook(
  powershellPath: string,
  args: readonly string[],
  role: HookRole = 'orchestrator'
): Promise<boolean> {
  const [allowed, asked] = await Promise.all([
    runHookOnce(powershellPath, args, sampleInput('mterm status')),
    runHookOnce(powershellPath, args, sampleInput('git push'))
  ])
  return allowed === 'allow' && asked === (role === 'worker' ? null : 'ask')
}

const HOOK_BROKEN: TextKey =
  '이 컴퓨터에서 Orchestrator의 명령 확인 장치(PowerShell)가 제대로 돌지 않아 터미널로 띄우지 않았어요. 채팅으로 보기에서 Orchestrator를 써 주세요.'
const SETTINGS_NOT_WRITTEN: TextKey = 'Orchestrator의 명령 확인 설정 파일을 만들지 못해 터미널로 띄우지 않았어요. 앱을 다시 켜 주세요.'

export interface OrchestratorHookOptions {
  /** 설정 파일을 둘 폴더 (userData) */
  dir: string
  powershellPath: string
  /** 시험용: 자체 확인을 바꿔 넣는다 */
  selfTest?(powershellPath: string, args: readonly string[], role: HookRole, mode: AutoAcceptMode): Promise<boolean>
}

/**
 * Claude 지휘자·일꾼 터미널을 띄우기 직전에 부른다: 설정 파일을 (바뀐 때만) 다시 쓰고, hook이 이 컴퓨터에서 제대로 도는지 확인한다.
 * 자체 확인은 앱이 켜져 있는 동안 hook 내용마다 한 번만 한다. 실패하면 오류(쉬운 말)를 돌려준다.
 * 일꾼은 실패를 기억하지 않는다: 장치 없이도 뜨므로, 컴퓨터가 잠깐 바빠 실패한 것이 앱을 끌 때까지 이어지지 않게 다음에 다시 확인한다.
 */
export class OrchestratorHook {
  private readonly verified = new Map<string, Promise<boolean>>()

  constructor(private readonly options: OrchestratorHookOptions) {}

  async prepare(role: HookRole = 'orchestrator', mode: AutoAcceptMode = 'ask'): Promise<Result<string>> {
    const { dir, powershellPath } = this.options
    const settingsPath = join(dir, settingsName(role, mode))
    const args = hookArgs(role, mode)
    try {
      await mkdir(dir, { recursive: true })
      // 지휘자가 설정 파일을 고쳤더라도 다음 실행에는 남지 않게, 띄울 때마다 앱이 다시 쓴다.
      await writeIfChanged(settingsPath, hookSettings(powershellPath, role, mode))
    } catch {
      return { ok: false, error: t(SETTINGS_NOT_WRITTEN) }
    }
    const key = `${powershellPath}${CRLF}${args.join(' ')}`
    let check = this.verified.get(key)
    if (!check) {
      check = (this.options.selfTest ?? selfTestHook)(powershellPath, args, role, mode).catch(() => false)
      this.verified.set(key, check)
    }
    if (await check) return { ok: true, data: settingsPath }
    if (role === 'worker') this.verified.delete(key)
    return { ok: false, error: t(HOOK_BROKEN) }
  }
}
