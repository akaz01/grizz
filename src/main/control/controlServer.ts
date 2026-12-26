// 탭 안의 `mterm` 명령이 접속하는 통로(Windows named pipe, 맥은 Unix 소켓). 요청 한 줄을 받고 응답 한 줄을 돌려준 뒤 닫는다.
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { rm, utimes } from 'node:fs/promises'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  CONTROL_PIPE_PREFIX,
  CONTROL_SOCKET_DIR_PREFIX,
  CONTROL_SOCKET_NAME,
  isControlPipe,
  MAX_CONTROL_REQUEST_BYTES,
  APPROVAL_WAIT_SECONDS,
  clientTimeoutMs,
  toAsciiJson,
  WAIT_MAX_SECONDS,
  type ControlResponse
} from '../../shared/control'
import { IS_MAC } from '../../shared/platform'
import type { ControlContext } from './controlCommands'
import { runControlCommand } from './controlCommands'
import { parseControlRequest } from './controlProtocol'
import { RateLimiter, type ControlTokens } from './controlTokens'

const IDLE_TIMEOUT_MS = 10_000
const CONNECTION_DEADLINE_MS = 15_000
// 요청을 받은 뒤 답할 때까지 (`mterm wait` 최대 기다림, 처음 일꾼 허용을 묻는 시간 중 긴 쪽 + 여유)
const ANSWER_DEADLINE_MS = (Math.max(WAIT_MAX_SECONDS, APPROVAL_WAIT_SECONDS) + 20) * 1000
/** mterm이 스스로 포기하는 때보다 이만큼 더 기다린다 (답을 받기 전에 앱이 먼저 끊지 않게) */
const ANSWER_MARGIN_MS = 10_000
const MAX_CONNECTIONS = 32
const LONG_COMMANDS: ReadonlySet<string> = new Set(['wait', 'worker-start', 'worker-adopt'])
/** 요청을 받은 뒤 답을 기다려 주는 시간: 명령마다 mterm이 기다리는 만큼보다 조금 길게 (exec는 확인과 실행까지 십여 분이 될 수 있다) */
export function answerDeadlineMs(line: string): number {
  const request = parseControlRequest(line)
  return request.ok ? Math.max(ANSWER_DEADLINE_MS, clientTimeoutMs(request.data.command, request.data.args) + ANSWER_MARGIN_MS) : ANSWER_DEADLINE_MS
}
const MAX_LONG_REQUESTS_PER_TOKEN = 2
// 탭 하나가 10초에 보낼 수 있는 요청 수
const REQUESTS_PER_WINDOW = 50
const RATE_WINDOW_MS = 10_000

export interface ControlServer {
  readonly pipePath: string
  close(): Promise<void>
}

/** 맥의 소켓 경로는 이보다 짧아야 한다 (끝의 0까지 104바이트) */
const MAX_SOCKET_PATH_BYTES = 103
const SOCKET_PATH_TAIL = `/${CONTROL_SOCKET_DIR_PREFIX}XXXXXX/${CONTROL_SOCKET_NAME}`

/** 본인만 드나드는 새 폴더(권한 700) 안의 소켓 경로. 다른 사용자는 소켓에 닿을 수 없다. */
function newSocketPath(): string {
  const base = Buffer.byteLength(tmpdir() + SOCKET_PATH_TAIL) <= MAX_SOCKET_PATH_BYTES ? tmpdir() : '/tmp'
  return join(mkdtempSync(join(base, CONTROL_SOCKET_DIR_PREFIX)), CONTROL_SOCKET_NAME)
}

/** 다른 실행(개발 중 여러 개 등)과 겹치지 않는 통로 이름 */
export function newPipePath(): string {
  if (IS_MAC) return newSocketPath()
  return `${CONTROL_PIPE_PREFIX}${process.pid}-${randomBytes(8).toString('hex')}`
}

/**
 * 요청 한 줄 → 응답. 통로(pipe)와 우편함(파일)이 같은 검사·속도 제한을 함께 쓴다.
 * caller: 답하기 전에 부른 쪽이 끊기면 알려 주는 신호 (우편함은 끊긴 것을 알 수 없어 주지 않는다)
 */
export type ControlAnswerer = (line: string, caller?: AbortSignal) => Promise<ControlResponse>

export function createControlAnswerer(tokens: ControlTokens, context: () => ControlContext): ControlAnswerer {
  const limiter = new RateLimiter(REQUESTS_PER_WINDOW, RATE_WINDOW_MS)
  // 오래 기다리는 요청(wait, worker-start)은 토큰마다 동시에 몇 개까지만. (연결을 다 붙잡아 다른 탭을 막지 않게)
  const longRequests = new Map<string, number>()
  return async (line, caller) => {
    const parsed = parseControlRequest(line)
    if (!parsed.ok) return parsed
    const { token, command, args } = parsed.data
    const grant = tokens.lookup(token)
    if (!grant) return { ok: false, error: 'unknown or expired token (is this tab still open?)' }
    if (!limiter.allow(token)) return { ok: false, error: 'too many requests; slow down' }
    const isLong = LONG_COMMANDS.has(command)
    const inFlight = longRequests.get(token) ?? 0
    if (isLong && inFlight >= MAX_LONG_REQUESTS_PER_TOKEN) {
      return { ok: false, error: `only ${MAX_LONG_REQUESTS_PER_TOKEN} waiting requests at once per tab` }
    }
    if (isLong) longRequests.set(token, inFlight + 1)
    try {
      return await runControlCommand(command, args, grant, context(), caller)
    } catch {
      return { ok: false, error: 'internal error' }
    } finally {
      if (isLong) {
        const left = (longRequests.get(token) ?? 1) - 1
        if (left > 0) longRequests.set(token, left)
        else longRequests.delete(token)
      }
    }
  }
}

/** 맥은 임시 폴더에서 며칠 동안 쓰지 않은 것을 지운다. 앱을 오래 켜 두어도 통로가 남게 이만큼마다 쓴 것으로 표시한다. */
const SOCKET_REFRESH_MS = 6 * 60 * 60_000

function keepSocket(pipePath: string): () => void {
  if (!IS_MAC) return () => {}
  const refresh = (): void => {
    const now = new Date()
    for (const path of [dirname(pipePath), pipePath]) utimes(path, now, now).catch(() => {})
  }
  const timer = setInterval(refresh, SOCKET_REFRESH_MS)
  timer.unref()
  return () => clearInterval(timer)
}

/** 맥: 닫은 소켓의 임시 폴더를 지운다. (우리가 만든 모양의 경로만) */
async function removeSocketDir(pipePath: string): Promise<void> {
  if (IS_MAC && isControlPipe(pipePath)) await rm(dirname(pipePath), { recursive: true, force: true }).catch(() => {})
}

/** 새 통로를 연다. 통로를 만들 폴더를 얻지 못한 것도 예외가 아니라 거절된 약속으로 알린다. (앱은 통로 없이도 켜져야 한다) */
export async function openControlServer(answer: ControlAnswerer): Promise<ControlServer> {
  return startControlServer({ pipePath: newPipePath(), answer })
}

export function startControlServer(options: { pipePath: string; answer: ControlAnswerer }): Promise<ControlServer> {
  const { answer } = options
  const sockets = new Set<Socket>()

  function handle(socket: Socket): void {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    let received = ''
    let isDone = false
    // 조금씩 보내며 연결을 붙잡아 두는 것을 막는다. (요청 한 줄은 이 시간 안에 와야 한다)
    let deadline = setTimeout(() => socket.destroy(), CONNECTION_DEADLINE_MS)
    socket.once('close', () => clearTimeout(deadline))
    socket.setEncoding('utf8')
    socket.setTimeout(IDLE_TIMEOUT_MS, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    socket.on('data', (chunk: string) => {
      if (isDone) return
      received += chunk
      const newline = received.indexOf('\n')
      if (newline === -1 && received.length <= MAX_CONTROL_REQUEST_BYTES) return
      isDone = true
      // 요청을 다 받았으면 답을 기다린다. (`mterm wait`은 최대 110초 기다린다)
      socket.setTimeout(0)
      clearTimeout(deadline)
      const line = newline === -1 ? received : received.slice(0, newline)
      deadline = setTimeout(() => socket.destroy(), answerDeadlineMs(line))
      const caller = new AbortController()
      const onGone = (): void => caller.abort()
      socket.once('close', onGone)
      const reply: Promise<ControlResponse> =
        newline === -1 ? Promise.resolve({ ok: false, error: 'request too large' }) : answer(line, caller.signal)
      void reply.then((response) => {
        socket.off('close', onGone)
        // 답을 다 보내면 상대가 계속 보내더라도 연결을 확실히 닫는다.
        if (!socket.destroyed) socket.end(`${toAsciiJson(response)}\n`, () => socket.destroy())
      })
    })
  }

  return new Promise((resolve, reject) => {
    const server: Server = createServer(handle)
    server.maxConnections = MAX_CONNECTIONS
    const fail = (error: Error): void => void removeSocketDir(options.pipePath).then(() => reject(error))
    server.once('error', fail)
    server.listen(options.pipePath, () => {
      server.off('error', fail)
      // 열린 뒤에 생기는 오류로 앱 전체가 멈추지 않게 받아 둔다. (통로만 못 쓰게 될 뿐)
      server.on('error', () => {})
      const stopKeeping = keepSocket(options.pipePath)
      resolve({
        pipePath: options.pipePath,
        // 답을 기다리는 연결까지 끊는다. (그대로 두면 앱을 끌 때 답이 올 때까지 몇 분을 붙잡힌다)
        close: () =>
          new Promise<void>((done) => {
            stopKeeping()
            server.close(() => void removeSocketDir(options.pipePath).then(done))
            for (const socket of sockets) socket.destroy()
          })
      })
    })
  })
}
