// Claude Code 대화 방식(stream-json)의 한 줄을 읽고, 보낼 한 줄을 만든다. (실행·화면과 무관한 순수 함수)
import { SESSION_ID_PATTERN, type ChatEvent, type ChatModel } from '../../shared/chat'
import { CLAUDE_COMMAND_TOOLS, CLAUDE_SHELL_FIELDS, CLAUDE_SHELL_TOOLS, isControlCommandLine } from '../../shared/controlCommandLine'
import { t, type TextKey } from '../../shared/i18n'

export { SESSION_ID_PATTERN }

const MAX_SUMMARY = 200
const MAX_DETAIL = 20_000
const MAX_PREVIEW = 1500
// 터미널 색 등 제어 문자 (줄바꿈·탭은 남긴다)
const CONTROL_CHARS = /\u001b\[[0-9;?]*[A-Za-z]|[\u0000-\u0008\u000b-\u001f\u007f]/g
const LOGIN_HINT = /\/login|not logged in|log ?in|authenticat|invalid api key|oauth|credential/i

export interface ClaudeArgsOptions {
  model: ChatModel
  /** 이어서 할 대화 번호 */
  resumeSessionId?: string
  /** Claude의 기본 지시에 덧붙일 글 (지휘자 사용법) */
  systemPrompt?: string
  /**
   * 지휘 채팅만: 명령을 실행하는 도구(PowerShell·Bash·Monitor·REPL)는 사용자가 미리 허용해 둔 규칙이 있어도 늘 이 앱에 묻게 하고,
   * 사용자의 기본 권한 모드(자동·건너뛰기 등)와 상관없이 묻는 모드(manual)로 띄운다. (일꾼과 같은 모드)
   * 앱은 엄격한 모양의 mterm 명령만 바로 허락하고 나머지는 사용자 카드로 묻는다: isAutoAllowedShellCall
   */
  askBeforeShell?: boolean
}

/** 그 실행에만 덧붙이는 설정 (사용자의 Claude 설정 파일은 건드리지 않는다) */
export const ASK_SHELL_SETTINGS = JSON.stringify({ permissions: { ask: CLAUDE_COMMAND_TOOLS } })
/** 지휘자를 띄우는 권한 모드 (이 PC의 Claude Code 모드 이름: 일꾼 WORKER_SAFE_FLAGS 와 같다) */
export const ORCHESTRATOR_PERMISSION_MODE = 'manual'
/** 지휘 채팅의 "이번 대화 동안 허락"으로 바꿀 수 있는 모드 (셸 확인을 끄는 모드로는 못 바꾸게) */
export const ORCHESTRATOR_SESSION_MODES: readonly string[] = ['acceptEdits']

/**
 * 지휘자의 셸 도구 요청을 사용자에게 묻지 않고 바로 허락해도 되는지:
 * PowerShell·Bash 도구이고, 명령이 `mterm <명령> [--이름 값]...` 하나뿐일 때만. (controlCommandLine.ts)
 */
export function isAutoAllowedShellCall(toolName: string, input: unknown): boolean {
  if (!CLAUDE_SHELL_TOOLS.includes(toolName) || !isRecord(input)) return false
  if (!Object.keys(input).every((key) => CLAUDE_SHELL_FIELDS.includes(key))) return false
  return isControlCommandLine(input.command)
}

/** 채팅창용 Claude Code 실행 인자. 허락 요청은 이 앱(표준 입출력)이 받는다. */
export function claudeChatArgs({ model, resumeSessionId, systemPrompt, askBeforeShell }: ClaudeArgsOptions): string[] {
  const args = [
    '-p',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-prompt-tool',
    'stdio',
    // 채팅창에는 선택지 화면이 없으므로, 질문은 보통 글로 하게 한다.
    '--disallowedTools',
    'AskUserQuestion'
  ]
  if (model !== 'default') args.push('--model', model)
  if (resumeSessionId && SESSION_ID_PATTERN.test(resumeSessionId)) args.push('--resume', resumeSessionId)
  if (askBeforeShell) args.push('--permission-mode', ORCHESTRATOR_PERMISSION_MODE, '--settings', ASK_SHELL_SETTINGS)
  if (systemPrompt) args.push('--append-system-prompt', systemPrompt)
  return args
}

export function needsLogin(text: string): boolean {
  return LOGIN_HINT.test(text)
}

export function cleanText(text: string, max: number): string {
  const cleaned = text.replace(CONTROL_CHARS, '')
  return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/** 한 줄 요약에 이미 보이는 값 (나머지 값은 "다른 설정"으로 모두 보여 준다) */
const SHOWN_FIELDS = new Set([
  'command',
  'description',
  'file_path',
  'notebook_path',
  'path',
  'content',
  'new_string',
  'new_source',
  'pattern',
  'url',
  'query',
  'prompt'
])
const MAX_EXTRA_VALUE = 500
export const TRUNCATED_WARNING: TextKey = '⚠ 내용이 너무 길어 앞부분만 보여요. 전체를 확인할 수 없으니, 잘 모르겠으면 거절해 주세요.'

export interface ToolDescription {
  summary: string
  detail: string
  /** 여러 줄·잘림·다른 설정이 있어 자세한 내용을 펼쳐 보여야 하는지 (첫 줄만 보고 허락하지 않게) */
  isDetailImportant: boolean
}

/** 첫 줄과, 줄이 더 있으면 "(+N줄 더)" */
function summaryOf(text: string): string {
  const lines = text.trim().split(/\r?\n/)
  const more = lines.length > 1 ? t(' (+{0}줄 더)', lines.length - 1) : ''
  return `${cleanText(lines[0] ?? '', MAX_SUMMARY)}${more}`
}

function mainText(name: string, fields: Record<string, unknown>): { summary: string; body: string } {
  const command = textOf(fields.command)
  if (command) return { summary: summaryOf(command), body: command }
  const path = textOf(fields.file_path) || textOf(fields.notebook_path) || textOf(fields.path)
  if (path) return { summary: cleanText(path, MAX_SUMMARY), body: textOf(fields.content) || textOf(fields.new_string) || textOf(fields.new_source) }
  const short = textOf(fields.pattern) || textOf(fields.url) || textOf(fields.query) || textOf(fields.description)
  if (short) return { summary: summaryOf(short), body: textOf(fields.prompt) || (short.includes('\n') ? short : '') }
  return { summary: cleanText(name, MAX_SUMMARY), body: '' }
}

/** 도구가 하려는 일을 사람이 읽을 한 줄(summary)과 자세한 내용(detail)으로. 허락 카드에서 숨는 값이 없게 한다. */
export function describeTool(name: string, input: unknown): ToolDescription {
  const fields = isRecord(input) ? input : {}
  const { summary, body } = mainText(name, fields)
  const extras = Object.entries(fields)
    .filter(([key]) => !SHOWN_FIELDS.has(key))
    .map(([key, value]) => `${cleanText(key, 60)}: ${cleanText(typeof value === 'string' ? value : JSON.stringify(value), MAX_EXTRA_VALUE)}`)
  const isTruncated = body.length > MAX_DETAIL
  const parts = [cleanText(body, MAX_DETAIL)]
  if (isTruncated) parts.push(t(TRUNCATED_WARNING))
  if (extras.length > 0) parts.push([t('[다른 설정]'), ...extras].join('\n'))
  return {
    summary,
    detail: parts.filter(Boolean).join('\n\n'),
    isDetailImportant: body.trim().includes('\n') || isTruncated || extras.length > 0
  }
}

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => (isRecord(part) && part.type === 'text' ? textOf(part.text) : ''))
    .filter(Boolean)
    .join('\n')
}

export type ParsedLine =
  /** shellFolder: Claude가 셸을 되돌려 놓았다고 알린 폴더 */
  | { kind: 'events'; events: ChatEvent[]; shellFolder?: string }
  | { kind: 'permission'; requestId: string; toolName: string; input: unknown; suggestions: unknown[] }
  /** 이 앱이 모르는 요청 (거절로 답해야 Claude가 멈추지 않는다) */
  | { kind: 'unknown-request'; requestId: string }
  | { kind: 'control-response'; requestId: string; isOk: boolean; response: unknown; error: string }
  /** Claude가 기다리던 요청(허락 요청 등)을 거둬들였다. (사용자가 멈추기를 눌렀을 때 등) */
  | { kind: 'cancel-request'; requestId: string }
  | { kind: 'ignore' }

const IGNORE: ParsedLine = { kind: 'ignore' }

/** Claude의 답 한 묶음(글·도구 사용)을 채팅 사건으로 */
export function assistantEvents(message: unknown): ChatEvent[] {
  const content = isRecord(message) && Array.isArray(message.content) ? message.content : []
  const events: ChatEvent[] = []
  for (const block of content) {
    if (!isRecord(block)) continue
    if (block.type === 'text' && textOf(block.text)) events.push({ type: 'text', text: cleanText(textOf(block.text), 100_000) })
    if (block.type === 'tool_use' && textOf(block.id) && textOf(block.name)) {
      const name = textOf(block.name)
      events.push({ type: 'tool', id: textOf(block.id), name, summary: describeTool(name, block.input).summary })
    }
  }
  return events
}

/** 도구 실행 결과를 채팅 사건으로 */
export function toolResultEvents(message: unknown): ChatEvent[] {
  const content = isRecord(message) && Array.isArray(message.content) ? message.content : []
  const events: ChatEvent[] = []
  for (const block of content) {
    if (!isRecord(block) || block.type !== 'tool_result' || !textOf(block.tool_use_id)) continue
    events.push({
      type: 'tool-result',
      toolUseId: textOf(block.tool_use_id),
      isError: block.is_error === true,
      preview: cleanText(toolResultText(block.content), MAX_PREVIEW)
    })
  }
  return events
}

/** Claude Code는 셸이 허용된 폴더 밖에서 끝나면 시작한 폴더로 되돌리고, 결과의 맨 끝에 알린다 */
const SHELL_RESET = /(?:^|\n)Shell cwd was reset to ([^\r\n]+?)\s*$/

function shellFolderIn(message: unknown): string | undefined {
  const content = isRecord(message) && Array.isArray(message.content) ? message.content : []
  return content.flatMap((block) => (isRecord(block) && block.type === 'tool_result' ? (SHELL_RESET.exec(toolResultText(block.content))?.[1] ?? []) : [])).at(-1)
}

function resultEvent(message: Record<string, unknown>): ChatEvent {
  const isError = message.is_error === true || (typeof message.subtype === 'string' && message.subtype !== 'success')
  if (!isError) return { type: 'turn-end', isError: false }
  const errorText = cleanText(textOf(message.result) || textOf(message.subtype) || 'error', 2000)
  return { type: 'turn-end', isError: true, errorText, needsLogin: needsLogin(errorText) }
}

function controlRequest(message: Record<string, unknown>): ParsedLine {
  const requestId = textOf(message.request_id)
  const request = isRecord(message.request) ? message.request : {}
  if (!requestId) return IGNORE
  if (request.subtype !== 'can_use_tool' || !textOf(request.tool_name)) return { kind: 'unknown-request', requestId }
  return {
    kind: 'permission',
    requestId,
    toolName: textOf(request.tool_name),
    input: request.input,
    suggestions: Array.isArray(request.permission_suggestions) ? request.permission_suggestions : []
  }
}

function controlResponse(message: Record<string, unknown>): ParsedLine {
  const response = isRecord(message.response) ? message.response : {}
  const requestId = textOf(response.request_id)
  if (!requestId) return IGNORE
  return {
    kind: 'control-response',
    requestId,
    isOk: response.subtype === 'success',
    response: response.response,
    error: textOf(response.error)
  }
}

/** Claude가 내보낸 한 줄을 읽는다. 하위 작업(서브에이전트)의 글은 채팅창에 보이지 않는다. */
export function parseClaudeLine(line: string): ParsedLine {
  let message: unknown
  try {
    message = JSON.parse(line)
  } catch {
    return IGNORE
  }
  if (!isRecord(message)) return IGNORE
  const isTopLevel = message.parent_tool_use_id === null || message.parent_tool_use_id === undefined
  switch (message.type) {
    case 'system':
      if (message.subtype !== 'init' || !SESSION_ID_PATTERN.test(textOf(message.session_id))) return IGNORE
      return {
        kind: 'events',
        events: [{ type: 'ready', sessionId: textOf(message.session_id), model: textOf(message.model) || null }]
      }
    case 'stream_event': {
      const event = isRecord(message.event) ? message.event : {}
      const delta = isRecord(event.delta) ? event.delta : {}
      if (!isTopLevel || event.type !== 'content_block_delta' || delta.type !== 'text_delta' || !textOf(delta.text)) return IGNORE
      return { kind: 'events', events: [{ type: 'delta', text: cleanText(textOf(delta.text), 100_000) }] }
    }
    case 'assistant':
      return isTopLevel ? { kind: 'events', events: assistantEvents(message.message) } : IGNORE
    case 'user': {
      if (!isTopLevel || message.isReplay === true) return IGNORE
      const shellFolder = shellFolderIn(message.message)
      return { kind: 'events', events: toolResultEvents(message.message), ...(shellFolder ? { shellFolder } : {}) }
    }
    case 'result':
      return { kind: 'events', events: [resultEvent(message)] }
    case 'control_request':
      return controlRequest(message)
    case 'control_response':
      return controlResponse(message)
    case 'control_cancel_request':
      return textOf(message.request_id) ? { kind: 'cancel-request', requestId: textOf(message.request_id) } : IGNORE
    default:
      return IGNORE
  }
}

// ---------- 보내는 줄 ----------

const line = (value: unknown): string => `${JSON.stringify(value)}\n`

export function userMessageLine(text: string): string {
  return line({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })
}

export function controlRequestLine(requestId: string, request: Record<string, unknown>): string {
  return line({ type: 'control_request', request_id: requestId, request })
}

// "이번 대화 동안 허락"으로 돌려보내도 되는 제안 종류 (규칙·폴더 추가, 모드 바꾸기)
const SESSION_SUGGESTION_TYPES = new Set(['addRules', 'addDirectories', 'setMode'])

/**
 * Claude가 제안한 허락 규칙을 "이번 대화 동안"으로만 바꾼다.
 * 제안의 저장 위치(destination)가 localSettings·userSettings면 그대로 돌려보낼 때 사용자의 Claude 설정 파일에
 * 영구히 저장되므로, 저장 위치를 항상 session으로 바꾸고 아는 종류만 남긴다.
 * allowedModes가 있으면 모드 바꾸기(setMode)는 그 모드만 남긴다. (지휘 채팅: 셸 확인을 끄는 모드로 못 바꾸게)
 */
export function sessionOnlySuggestions(suggestions: readonly unknown[], allowedModes?: readonly string[]): Record<string, unknown>[] {
  const isAllowedMode = (suggestion: Record<string, unknown>): boolean =>
    !allowedModes || textOf(suggestion.type) !== 'setMode' || allowedModes.includes(textOf(suggestion.mode))
  return suggestions
    .filter((suggestion): suggestion is Record<string, unknown> => isRecord(suggestion) && SESSION_SUGGESTION_TYPES.has(textOf(suggestion.type)))
    .filter(isAllowedMode)
    .map((suggestion) => ({ ...suggestion, destination: 'session' }))
}

export function allowLine(requestId: string, input: unknown, updatedPermissions?: unknown[]): string {
  const decision: Record<string, unknown> = { behavior: 'allow', updatedInput: isRecord(input) ? input : {} }
  if (updatedPermissions && updatedPermissions.length > 0) decision.updatedPermissions = updatedPermissions
  return line({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response: decision } })
}

export function denyLine(requestId: string, message: string): string {
  return line({
    type: 'control_response',
    response: { subtype: 'success', request_id: requestId, response: { behavior: 'deny', message } }
  })
}

export function unsupportedLine(requestId: string): string {
  return line({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: 'Not supported by Grizz' } })
}
