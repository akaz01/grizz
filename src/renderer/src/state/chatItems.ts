// 채팅 사건을 화면에 그릴 말풍선·카드 목록으로 바꾼다. (원래 목록은 건드리지 않고 새 목록을 돌려준다)
import type { ChatDecision, ChatEvent, ChatPermission, ChatStatus } from '../../../shared/chat'
import { IS_MAC } from '../../../shared/platform'
import { t, type TextKey } from '../../../shared/i18n'

export type ChatItem =
  | { kind: 'user'; id: number; text: string }
  | { kind: 'assistant'; id: number; text: string; isStreaming: boolean }
  | { kind: 'tool'; id: number; toolUseId: string; name: string; summary: string; result?: { isError: boolean; preview: string }; isAccepted?: boolean }
  | { kind: 'permission'; id: number; permission: ChatPermission; decision?: ChatDecision | 'cancelled' }
  | { kind: 'notice'; id: number; text: string; tone: 'info' | 'error'; needsLogin?: boolean }

type AssistantItem = Extract<ChatItem, { kind: 'assistant' }>

export interface ChatTabState {
  status: ChatStatus
  statusMessage: string | null
  /** Claude가 알려 준 지금 모델 이름 */
  model: string | null
  items: ChatItem[]
  nextId: number
  /** 마지막으로 시킨 일(사용자의 말이나 앱이 깨운 것) 뒤의 첫 번호 */
  turnStartId: number
}

/** 화면에 남겨 두는 말풍선 수 (너무 길면 앞부분부터 버린다: 렉 방지) */
export const MAX_ITEMS = 800

export const EMPTY_CHAT: ChatTabState = { status: 'off', statusMessage: null, model: null, items: [], nextId: 1, turnStartId: 1 }

const LOGIN_HELP: TextKey = IS_MAC
  ? '로그인이 필요해 보여요. 왼쪽 목록 아래의 터미널에서 claude 를 실행해 로그인한 뒤 [다시 켜기]를 눌러 주세요.'
  : '로그인이 필요해 보여요. 왼쪽 목록 아래의 PowerShell에서 claude 를 실행해 로그인한 뒤 [다시 켜기]를 눌러 주세요.'

type NewItem = ChatItem extends infer Item ? (Item extends ChatItem ? Omit<Item, 'id'> : never) : never

function push(state: ChatTabState, item: NewItem): ChatTabState {
  const items = [...state.items, { ...item, id: state.nextId } as ChatItem]
  return { ...state, items: items.length > MAX_ITEMS ? items.slice(items.length - MAX_ITEMS) : items, nextId: state.nextId + 1 }
}

function replaceLast(state: ChatTabState, item: ChatItem): ChatTabState {
  return { ...state, items: [...state.items.slice(0, -1), item] }
}

function lastStreaming(state: ChatTabState): AssistantItem | null {
  const last = state.items.at(-1)
  return last?.kind === 'assistant' && last.isStreaming ? last : null
}

/** 흘러나오던 답을 마무리한다. (도중에 멈춰도 받은 데까지는 남긴다) */
function settleStreaming(state: ChatTabState): ChatTabState {
  const streaming = lastStreaming(state)
  return streaming ? replaceLast(state, { ...streaming, isStreaming: false }) : state
}

const startTurn = (state: ChatTabState): ChatTabState => ({ ...state, turnStartId: state.nextId })

function mapItems(state: ChatTabState, change: (item: ChatItem) => ChatItem): ChatTabState {
  return { ...state, items: state.items.map(change) }
}

/** 묻지 않고 수락한 일: 그 일의 줄에 표시하고, 줄이 없으면(확인 막대의 질문) 한 줄로 남긴다. */
function markAccepted(state: ChatTabState, summary: string): ChatTabState {
  const tool = state.items.findLast((item) => item.kind === 'tool' && !item.result && !item.isAccepted && item.summary === summary)
  if (!tool) return push(state, { kind: 'notice', tone: 'info', text: t('✓ 자동으로 수락 · {0}', summary) })
  return mapItems(state, (item) => (item === tool ? { ...tool, isAccepted: true } : item))
}

function errorNotice(state: ChatTabState, text: string, needsLogin?: boolean): ChatTabState {
  return push(state, { kind: 'notice', tone: 'error', text: needsLogin ? `${text}\n${t(LOGIN_HELP)}` : text, needsLogin })
}

export function applyChatEvent(state: ChatTabState, event: ChatEvent): ChatTabState {
  switch (event.type) {
    case 'status': {
      const next = { ...state, status: event.status, statusMessage: event.message ?? null }
      if (event.status === 'error' && event.message) return errorNotice(settleStreaming(next), event.message, event.needsLogin)
      return event.status === 'busy' || event.status === 'starting' ? next : settleStreaming(next)
    }
    case 'ready':
      return event.model ? { ...state, model: event.model } : state
    case 'model':
      return push({ ...state, model: event.model }, { kind: 'notice', tone: 'info', text: t('모델을 {0}(으)로 바꿨어요.', event.model) })
    case 'user':
      return startTurn(push(settleStreaming(state), { kind: 'user', text: event.text }))
    case 'wake':
      return startTurn(settleStreaming(state))
    case 'delta': {
      const streaming = lastStreaming(state)
      if (streaming) return replaceLast(state, { ...streaming, text: streaming.text + event.text })
      return push(state, { kind: 'assistant', text: event.text, isStreaming: true })
    }
    case 'text': {
      // 흘러나오던 글을 완성된 글로 바꾼다. (조각이 안 왔으면 새 말풍선)
      const streaming = lastStreaming(state)
      if (streaming) return replaceLast(state, { ...streaming, text: event.text, isStreaming: false })
      return push(state, { kind: 'assistant', text: event.text, isStreaming: false })
    }
    case 'tool':
      return push(settleStreaming(state), { kind: 'tool', toolUseId: event.id, name: event.name, summary: event.summary })
    case 'tool-result':
      return mapItems(state, (item) =>
        item.kind === 'tool' && item.toolUseId === event.toolUseId
          ? { ...item, result: { isError: event.isError, preview: event.preview } }
          : item
      )
    case 'permission':
      return push(settleStreaming(state), { kind: 'permission', permission: event.permission })
    case 'auto-accepted':
      return markAccepted(state, event.summary)
    case 'permission-done':
      return mapItems(state, (item) =>
        item.kind === 'permission' && item.permission.requestId === event.requestId && !item.decision
          ? { ...item, decision: event.decision }
          : item
      )
    case 'turn-end': {
      const settled = settleStreaming(state)
      return event.isError && event.errorText ? errorNotice(settled, event.errorText, event.needsLogin) : settled
    }
    case 'notice':
      return push(state, { kind: 'notice', tone: 'info', text: event.text })
  }
}

/** 아직 답하지 않은 허락 요청이 있는지 */
export function hasPendingPermission(state: ChatTabState): boolean {
  return state.items.some((item) => item.kind === 'permission' && !item.decision)
}

export interface TurnEnd {
  isError: boolean
  /** AI가 마지막에 쓴 글이나 오류 글 (없으면 null) */
  text: string | null
}

/** 마지막으로 시킨 일의 끝: 오류가 있었으면 그 오류, 아니면 마지막 답. crash: 프로그램이 멈춘 까닭 */
export function turnEndOf(state: ChatTabState, crash?: string): TurnEnd {
  if (crash !== undefined) return { isError: true, text: crash || null }
  const turn = state.items.filter((item) => item.id >= state.turnStartId)
  const error = turn.findLast((item) => item.kind === 'notice' && item.tone === 'error')
  if (error?.kind === 'notice') return { isError: true, text: error.text }
  const answer = turn.findLast((item) => item.kind === 'assistant')
  return { isError: false, text: answer?.kind === 'assistant' ? answer.text : null }
}

/** 처음 열 때: 메인이 기억하는 사건들로 목록을 다시 만든다. */
export function chatFromHistory(status: ChatStatus, events: readonly ChatEvent[]): ChatTabState {
  const rebuilt = events.reduce(applyChatEvent, EMPTY_CHAT)
  return { ...rebuilt, status }
}
