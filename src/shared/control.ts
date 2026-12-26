// 탭 안의 프로그램(Claude·Codex·셸)이 `mterm` 명령으로 멀티텀에 부탁할 때 쓰는 약속.
// 메인(통로 서버)과 `mterm` 명령(src/cli/mt.ts)이 함께 쓴다.

import { HOST_PLATFORM, type HostPlatform } from './platform'

/** 탭 안에서 치는 명령 이름 */
export const CLI_NAME = 'mterm'
/** 통로 주소는 늘 이 모양이다. (mterm이 엉뚱한 곳으로 토큰을 보내지 않게 확인) */
export const CONTROL_PIPE_PREFIX = '\\\\.\\pipe\\multiterm-'
/** 맥: 본인만 열 수 있는 임시 폴더(이 이름 + 무작위 6글자) 안의 소켓 */
export const CONTROL_SOCKET_DIR_PREFIX = 'multiterm-'
export const CONTROL_SOCKET_NAME = 'pipe'
const CONTROL_SOCKET = /^\/(?:(?!\.\.?\/)[^/]+\/)*multiterm-[A-Za-z0-9]{6}\/pipe$/

/** 앱이 만든 모양의 통로 주소인지 */
export function isControlPipe(path: string, platform: HostPlatform = HOST_PLATFORM): boolean {
  return platform === 'win32' ? path.startsWith(CONTROL_PIPE_PREFIX) : CONTROL_SOCKET.test(path)
}

/** 탭의 셸에만 넣어 주는 환경 변수 이름 */
export const CONTROL_ENV_PIPE = 'MULTITERM_PIPE'
export const CONTROL_ENV_TOKEN = 'MULTITERM_TOKEN'
/** 우편함 요청에 쓰는 탭 번호 (우편함 파일에는 토큰 대신 이 번호와 서명만 적는다) */
export const CONTROL_ENV_TAB = 'MULTITERM_TAB'
/** 통로가 막힌 곳(Codex 보안 상자 등)에서 쓰는 우편함 폴더 */
export const CONTROL_ENV_MAILBOX = 'MULTITERM_MAILBOX'

/**
 * 우편함: 프로젝트 폴더 안 `.multiterm/mailbox`.
 * Codex의 Windows 보안 상자는 별도 계정으로 명령을 돌려 통로(pipe)에 접속하지 못하지만,
 * 프로젝트 폴더 안에는 파일을 쓸 수 있다. 그래서 요청·응답을 파일로 주고받는다.
 */
export const MAILBOX_PARENT = '.multiterm'
export const MAILBOX_DIR = 'mailbox'
/** 요청 파일 `<번호>.req`, 응답 파일 `<번호>.res` (쓰는 중에는 .tmp) */
export const MAILBOX_ID_PATTERN = /^[0-9a-f]{32}$/

export const CONTROL_COMMANDS = [
  // 모든 탭: 읽기 전용
  'ping',
  'status',
  'guide',
  // 지휘자 탭만
  'task-add',
  'worker-start',
  // 사용자가 이미 열어 둔 Claude·Codex 탭에 작업 맡기기 (탭마다 사용자가 허락)
  'worker-adopt',
  'worker-stop',
  // 끝났거나 멈춘 작업의 일꾼 탭 닫기
  'worker-close',
  'wait',
  'peek',
  'send',
  'finish',
  'merge',
  'discard',
  // 보조 터미널: 지휘자가 사용자 확인을 받아 명령을 돌리는 앱 안의 터미널 탭
  'term-open',
  'term-read',
  'term-list',
  'term-close',
  'term-keep',
  // 보조 터미널의 셸을 끄고 (같은 또는 새) 명령으로 다시 켜기 (매번 사용자 확인)
  'term-restart',
  // 동시에 일하는 일꾼 수 바꾸기 (늘리기는 사용자 확인)
  'worker-limit',
  // 명령 하나를 사용자 확인 뒤 창 없이 실행하고 결과를 받기 (Codex 지휘자는 막힌 셸 명령을 이것으로 청한다)
  'exec',
  // 일꾼 탭만
  'brief',
  'done',
  'fail',
  // 일꾼의 질문·다른 작업에 전할 말 (늘 지휘자를 거친다)
  'ask'
] as const
/**
 * 터미널로 보는 Claude 지휘자의 hook만 쓰는 요청: 자동 수락에서 묻지 않고 실행해도 되는지 앱에 묻는다.
 * `mterm` 명령의 목록에는 넣지 않는다. (AI가 묻지 않고 부를 수 있는 명령이 되지 않게)
 */
export const HOOK_CHECK_COMMAND = 'hook-check'
export type ControlCommand = (typeof CONTROL_COMMANDS)[number] | typeof HOOK_CHECK_COMMAND

/** 토큰의 역할: 보통 탭, 지휘자 탭, 일꾼 탭 */
export type ControlRole = 'tab' | 'orchestrator' | 'worker'

const READ_ONLY: readonly ControlCommand[] = ['ping', 'status', 'guide']

/** 역할마다 쓸 수 있는 명령. 일꾼은 일꾼을 띄울 수 없다. (깊이 1) */
export const COMMANDS_BY_ROLE: Record<ControlRole, readonly ControlCommand[]> = {
  tab: READ_ONLY,
  orchestrator: [
    ...READ_ONLY,
    'task-add',
    'worker-start',
    'worker-adopt',
    'worker-stop',
    'worker-close',
    'wait',
    'peek',
    'send',
    'finish',
    'merge',
    'discard',
    'term-open',
    'term-read',
    'term-list',
    'term-close',
    'term-keep',
    'term-restart',
    'worker-limit',
    'exec',
    HOOK_CHECK_COMMAND
  ],
  worker: [...READ_ONLY, 'brief', 'done', 'fail', 'ask']
}

/** `mterm wait` 이 기다리는 시간(초). Claude Code의 명령 기본 제한(2분) 안에 들게 잡았다. */
export const WAIT_DEFAULT_SECONDS = 100
export const WAIT_MAX_SECONDS = 110
/** 지휘자가 일꾼에게 보내는 글의 머리말 (첫 글자가 명령 문자가 되지 않게, 누가 보냈는지 알 수 있게) */
export const ORCHESTRATOR_MESSAGE_HEADER = '[Message from the Grizz orchestrator]'
/** 앱이 쉬고 있는 지휘자를 깨우는 글의 머리말 (사용자의 말과 구분되게) */
export const GRIZZ_NEWS_HEADER = '[News from Grizz]'
/** 이름을 바꾸기 전의 머리말. 지난 대화 기록에 남아 있어 읽을 때만 알아본다. */
export const LEGACY_NEWS_HEADER = '[News from Panelope]'

/** 확인 막대에 보낸 질문에 사용자의 답을 기다리는 시간(초) */
export const APPROVAL_WAIT_SECONDS = 120
/** 앞 질문이 화면에 있어 줄에서 기다리는 최대 시간(초). 넘으면 거절로 끝낸다 */
export const APPROVAL_QUEUE_SECONDS = 120

/** `mterm exec` 의 실행 시간 제한(초): 기본과 최대 */
export const EXEC_DEFAULT_SECONDS = 120
export const EXEC_MAX_SECONDS = 600

/** `mterm exec --timeout` 값 (1~600초의 정수. 없으면 기본, 틀리면 null) */
export function execTimeoutSeconds(args: ControlArgs): number | null {
  const raw = args.timeout
  if (raw === undefined) return EXEC_DEFAULT_SECONDS
  if (typeof raw !== 'string' || !/^[0-9]{1,3}$/.test(raw.trim())) return null
  const seconds = Number(raw.trim())
  return seconds >= 1 && seconds <= EXEC_MAX_SECONDS ? seconds : null
}

/** mterm이 답을 기다리는 시간: 명령마다 다르다. (오래 기다리는 명령은 그만큼 넉넉히) */
export function clientTimeoutMs(command: string, args: ControlArgs): number {
  // 확인 대기(줄 + 답) + 실행 시간 + 여유
  if (command === 'exec') {
    const seconds = execTimeoutSeconds(args) ?? EXEC_DEFAULT_SECONDS
    return (APPROVAL_QUEUE_SECONDS + APPROVAL_WAIT_SECONDS + seconds + 30) * 1000
  }
  if (command === 'wait') {
    const asked = Number(typeof args.timeout === 'string' ? args.timeout : WAIT_DEFAULT_SECONDS)
    const seconds = Number.isFinite(asked) ? Math.min(WAIT_MAX_SECONDS, Math.max(1, asked)) : WAIT_DEFAULT_SECONDS
    return (seconds + 20) * 1000
  }
  // 사용자의 확인을 기다리는 명령
  // (앞 질문이 화면에 있으면 줄에서 기다린 뒤 다시 답을 기다린다)
  const waitsForUser = ['worker-start', 'worker-adopt', 'term-open', 'term-restart', 'worker-limit', HOOK_CHECK_COMMAND]
  if (waitsForUser.includes(command)) {
    return (APPROVAL_QUEUE_SECONDS + APPROVAL_WAIT_SECONDS + 30) * 1000
  }
  // agy 작업은 모델 목록을 받아 온 뒤에 등록된다 (agyModels.ts의 AGY_LIST_TIMEOUT_MS보다 넉넉히: 먼저 포기하면 등록된 줄 모르고 또 등록한다)
  return command === 'task-add' ? 30_000 : 15_000
}

/** 우편함 요청: 토큰은 적지 않고, 토큰으로 만든 서명(HMAC-SHA256)만 적는다. */
export interface MailboxEnvelope {
  tabId: string
  /** 한 번만 쓰는 무작위 값 (같은 요청을 다시 보내지 못하게) */
  nonce: string
  /** 보낸 시각 (밀리초) */
  ts: number
  /** {"command":...,"args":...} JSON */
  body: string
  mac: string
}

/** 서명할 내용 (보내는 쪽과 받는 쪽이 똑같이 만든다) */
export function mailboxSigningText(envelope: Omit<MailboxEnvelope, 'mac'>): string {
  return [envelope.tabId, envelope.nonce, String(envelope.ts), envelope.body].join('\n')
}

export type ControlArgs = Record<string, string | boolean>

/** 한 줄짜리 JSON 요청 */
export interface ControlRequest {
  token: string
  command: ControlCommand
  args: ControlArgs
}

export type ControlResponse = { ok: true; data: unknown } | { ok: false; error: string }

/** 요청 한 줄의 최대 크기 */
export const MAX_CONTROL_REQUEST_BYTES = 64 * 1024
/** 토큰 모양: 32바이트를 16진수로 쓴 것 */
export const CONTROL_TOKEN_PATTERN = /^[0-9a-f]{64}$/

/**
 * JSON을 ASCII 글자만으로 쓴다. (한글은 \uXXXX)
 * Windows 콘솔의 코드 페이지가 무엇이든 받는 쪽(AI)이 깨지지 않게 읽을 수 있다.
 */
export function toAsciiJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u007f-￿]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
  )
}
