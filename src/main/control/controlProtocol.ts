// `mterm` 명령이 보낸 요청 한 줄을 검사한다. (탭 안의 프로그램이 보낸 값은 믿지 않는다)
import type { Result } from '../../shared/ipc'
import {
  CONTROL_COMMANDS,
  CONTROL_TOKEN_PATTERN,
  MAX_CONTROL_REQUEST_BYTES,
  HOOK_CHECK_COMMAND,
  type ControlArgs,
  type ControlCommand,
  type ControlRequest
} from '../../shared/control'

const MAX_ARGS = 20
const MAX_ARG_VALUE_LENGTH = 4096
/** hook이 보내는 도구 입력은 길 수 있다 (긴 명령). 요청 전체의 한도는 같다 */
const MAX_HOOK_INPUT_LENGTH = MAX_CONTROL_REQUEST_BYTES
const ARG_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/

type Fields = Record<string, unknown>

const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isCommand = (value: unknown): value is ControlCommand => value === HOOK_CHECK_COMMAND || (CONTROL_COMMANDS as readonly unknown[]).includes(value)

function parseArgs(value: unknown, maxLength: number): ControlArgs | null {
  if (value === undefined) return {}
  if (!isRecord(value)) return null
  const entries = Object.entries(value)
  if (entries.length > MAX_ARGS) return null
  const args: ControlArgs = {}
  for (const [name, arg] of entries) {
    if (!ARG_NAME_PATTERN.test(name)) return null
    if (typeof arg === 'boolean') args[name] = arg
    else if (typeof arg === 'string' && arg.length <= maxLength) args[name] = arg
    else return null
  }
  return args
}

export function parseControlRequest(line: string): Result<ControlRequest> {
  if (Buffer.byteLength(line, 'utf8') > MAX_CONTROL_REQUEST_BYTES) {
    return { ok: false, error: 'request too large' }
  }
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return { ok: false, error: 'request is not valid JSON' }
  }
  if (!isRecord(raw) || typeof raw.token !== 'string' || !CONTROL_TOKEN_PATTERN.test(raw.token)) {
    return { ok: false, error: 'missing or malformed token' }
  }
  if (!isCommand(raw.command)) {
    return { ok: false, error: `unknown command. available: ${CONTROL_COMMANDS.join(', ')}` }
  }
  const args = parseArgs(raw.args, raw.command === HOOK_CHECK_COMMAND ? MAX_HOOK_INPUT_LENGTH : MAX_ARG_VALUE_LENGTH)
  if (!args) return { ok: false, error: 'malformed arguments' }
  return { ok: true, data: { token: raw.token, command: raw.command, args } }
}
