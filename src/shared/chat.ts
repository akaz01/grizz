// 지휘 채팅창: 메인이 Claude Code를 대화 방식(stream-json)으로 돌리고, 화면에는 정리한 사건만 보낸다.
import { t } from './i18n'

/** 채팅창에서 고를 수 있는 Claude 모델 (Claude Code의 --model / /model 이 알아듣는 이름) */
export const CHAT_MODELS = [
  { value: 'default', label: null },
  { value: 'fable', label: 'Fable' },
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' }
] as const

export type ChatModel = (typeof CHAT_MODELS)[number]['value']

/** 화면에 보일 모델 이름 (모르는 값이면 그대로) */
export function chatModelLabel(value: string): string {
  if (value === 'default') return t('기본')
  return CHAT_MODELS.find((model) => model.value === value)?.label ?? value
}

/** Claude Code 대화 번호 (앱을 다시 켜거나 터미널 보기로 바꿀 때 같은 대화를 이어 간다) */
export const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isChatModel(value: unknown): value is ChatModel {
  return CHAT_MODELS.some((model) => model.value === value)
}

/** off: 아직 안 켬 · starting: 켜는 중 · idle: 기다리는 중 · busy: 일하는 중 · exited/error: 꺼짐 */
export type ChatStatus = 'off' | 'starting' | 'idle' | 'busy' | 'exited' | 'error'

/** 허락 버튼: 이번만 허락 · 이번 대화 동안 같은 요청 허락 · 거절 */
export type ChatDecision = 'allow' | 'allow-always' | 'deny'

export interface ChatPermission {
  requestId: string
  toolName: string
  /** 무엇을 하려는지 한 줄 (명령, 파일 경로 등) */
  summary: string
  /** 자세한 내용 (명령 전체, 쓸 내용 일부 등) */
  detail: string
  /** "이번 대화 동안 허락"을 보여 줄지 (Claude가 제안한 규칙이 있을 때만) */
  canAllowAlways: boolean
  /** 여러 줄·잘림·다른 설정이 있어 자세한 내용을 펼쳐 보여 줘야 하는지 */
  isDetailImportant: boolean
  /** 자동 수락인데도 묻는 까닭 (대화를 시작한 뒤 바뀐 스크립트) */
  concern?: string
}

/** 화면에 보내는 채팅 사건 */
export type ChatEvent =
  | { type: 'status'; status: ChatStatus; message?: string; needsLogin?: boolean }
  | { type: 'ready'; sessionId: string; model: string | null }
  | { type: 'user'; text: string }
  /** 앱이 일꾼 소식을 읽으라고 깨웠다 (사용자의 말이 아니라 말풍선은 없고, 새 답이 시작될 뿐이다) */
  | { type: 'wake' }
  /** 답이 흘러나오는 중의 글자 조각 (다 오면 'text'로 바뀐다) */
  | { type: 'delta'; text: string }
  | { type: 'text'; text: string }
  | { type: 'tool'; id: string; name: string; summary: string }
  | { type: 'tool-result'; toolUseId: string; isError: boolean; preview: string }
  | { type: 'permission'; permission: ChatPermission }
  /** 자동 수락이 켜져 있어 묻지 않고 허락했다 (무엇을 허락했는지 한 줄로 남긴다) */
  | { type: 'auto-accepted'; summary: string }
  | { type: 'permission-done'; requestId: string; decision: ChatDecision | 'cancelled' }
  | { type: 'model'; model: string }
  | { type: 'turn-end'; isError: boolean; errorText?: string; needsLogin?: boolean }
  | { type: 'notice'; text: string }

export interface ChatEventMessage {
  tabId: string
  event: ChatEvent
}

/** 화면이 지휘 탭을 열었을 때 받는 지금까지의 대화 */
export interface ChatHistory {
  status: ChatStatus
  events: ChatEvent[]
}

export type ChatResult = { ok: true } | { ok: false; error: string }

export interface ChatApi {
  /** 꺼져 있으면 켠다. (이미 켜져 있으면 그대로) */
  start(tabId: string, model: ChatModel): Promise<ChatResult>
  send(tabId: string, text: string): Promise<ChatResult>
  decide(tabId: string, requestId: string, decision: ChatDecision): void
  setModel(tabId: string, model: ChatModel): Promise<ChatResult>
  interrupt(tabId: string): void
  stop(tabId: string): void
  history(tabId: string): Promise<ChatHistory>
  onEvent(listener: (message: ChatEventMessage) => void): () => void
}
