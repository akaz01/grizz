// 탭 안에서 실행하는 `mterm` 명령. 멀티텀의 통로에 요청 한 줄을 보내고 응답 한 줄을 출력한다.
// 앱 실행 파일을 Node처럼 돌려 실행된다. (ELECTRON_RUN_AS_NODE=1, mterm.cmd / mterm 이 대신 켜 준다)
import { randomBytes } from 'node:crypto'
import { connect } from 'node:net'
import {
  CLI_NAME,
  clientTimeoutMs,
  CONTROL_COMMANDS,
  CONTROL_ENV_MAILBOX,
  CONTROL_ENV_PIPE,
  CONTROL_ENV_TAB,
  CONTROL_ENV_TOKEN,
  CONTROL_PIPE_PREFIX,
  toAsciiJson,
  type ControlArgs,
  type ControlResponse,
  type MailboxEnvelope
} from '../shared/control'
import { readSignedReply, signEnvelope } from '../main/control/mailboxSignature'
import { parseArgv } from './argv'
import { sendViaMailbox } from './mailboxClient'

const EXIT_OK = 0
const EXIT_REFUSED = 1
const EXIT_UNREACHABLE = 2

/** 사람이 직접 칠 때(화면)는 한글을 그대로, AI가 받아 갈 때(파이프)는 ASCII로 출력한다. */
function print(response: ControlResponse): void {
  // 화면에 찍을 때도 터미널 제어 글자(U+007F~U+009F)는 이스케이프한다.
  const text = process.stdout.isTTY
    ? JSON.stringify(response, null, 2).replace(
        /[\u007f-\u009f]/g,
        (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
      )
    : toAsciiJson(response)
  process.stdout.write(`${text}\n`)
}

function fail(message: string, code: number): never {
  print({ ok: false, error: message })
  process.exit(code)
}

function send(pipe: string, line: string, timeoutMs: number): Promise<ControlResponse> {
  return new Promise((resolve, reject) => {
    const socket = connect(pipe)
    let received = ''
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error('timed out waiting for Grizz'))
    }, timeoutMs)
    socket.setEncoding('utf8')
    socket.on('connect', () => socket.write(`${line}\n`))
    socket.on('data', (chunk: string) => (received += chunk))
    socket.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    socket.on('close', () => {
      clearTimeout(timer)
      try {
        resolve(JSON.parse(received.trim()) as ControlResponse)
      } catch {
        reject(new Error('Grizz closed the connection without a valid answer'))
      }
    })
  })
}

interface Request {
  pipe: string
  token: string
  command: string
  args: ControlArgs
  timeoutMs: number
}

/** 우편함으로 보낼 때는 토큰을 파일에 쓰지 않고, 토큰으로 만든 서명만 쓴다. (응답 확인용 nonce도 돌려준다) */
function mailboxLine({ token, command, args }: Request): { line: string; nonce: string } {
  const tabId = process.env[CONTROL_ENV_TAB]
  if (!tabId) throw new Error('MULTITERM_TAB is missing')
  const unsigned: Omit<MailboxEnvelope, 'mac'> = {
    tabId,
    nonce: randomBytes(16).toString('hex'),
    ts: Date.now(),
    body: JSON.stringify({ command, args })
  }
  const envelope: MailboxEnvelope = { ...unsigned, mac: signEnvelope(token, unsigned) }
  return { line: JSON.stringify(envelope), nonce: unsigned.nonce }
}

/** 통로가 권한 때문에 막히면(Codex 보안 상자 등) 프로젝트 폴더의 우편함으로 보낸다. */
async function sendAnyWay(request: Request): Promise<ControlResponse> {
  const mailbox = process.env[CONTROL_ENV_MAILBOX]
  const viaMailbox = (): Promise<ControlResponse> => {
    const { line, nonce } = mailboxLine(request)
    // 응답도 서명이 맞아야 믿는다. (같은 폴더에 쓸 수 있는 다른 프로그램이 가짜 응답을 먼저 써 둘 수 있다)
    return sendViaMailbox(mailbox as string, line, request.timeoutMs, (text) => readSignedReply(text, request.token, nonce))
  }
  // 시험용: MTERM_TRANSPORT=mailbox 면 바로 우편함을 쓴다.
  if (mailbox && process.env.MTERM_TRANSPORT === 'mailbox') return viaMailbox()
  const { pipe, token, command, args, timeoutMs } = request
  try {
    return await send(pipe, JSON.stringify({ token, command, args }), timeoutMs)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (mailbox && (code === 'EPERM' || code === 'EACCES')) return viaMailbox()
    throw error
  }
}

async function main(): Promise<void> {
  const { command, args } = parseArgv(process.argv.slice(2))
  if (!command || command === 'help' || command === '--help') {
    process.stdout.write(
      `usage: ${CLI_NAME} <${CONTROL_COMMANDS.join('|')}> [--name value ...]\nrun "${CLI_NAME} guide" for details.\n`
    )
    process.exit(command ? EXIT_OK : EXIT_REFUSED)
  }
  const pipe = process.env[CONTROL_ENV_PIPE]
  const token = process.env[CONTROL_ENV_TOKEN]
  if (!pipe || !token) fail('not inside a Grizz tab (MULTITERM_PIPE / MULTITERM_TOKEN missing)', EXIT_UNREACHABLE)
  // 엉뚱한 곳(다른 컴퓨터의 통로 등)으로 토큰을 보내지 않는다.
  if (!pipe.startsWith(CONTROL_PIPE_PREFIX)) fail('MULTITERM_PIPE is not a Grizz pipe address', EXIT_UNREACHABLE)

  try {
    const response = await sendAnyWay({ pipe, token, command, args, timeoutMs: clientTimeoutMs(command, args) })
    print(response)
    process.exit(response.ok ? EXIT_OK : EXIT_REFUSED)
  } catch (error) {
    fail(`cannot reach Grizz: ${error instanceof Error ? error.message : String(error)}`, EXIT_UNREACHABLE)
  }
}

void main()
