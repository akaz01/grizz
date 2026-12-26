// 지휘 채팅창의 상태: 탭마다 말풍선 목록, 고른 모델, 채팅/터미널 보기 중 무엇을 볼지.
import { create } from 'zustand'
import { isChatModel, type ChatDecision, type ChatEvent, type ChatEventMessage, type ChatModel, type ChatPermission } from '../../../shared/chat'
import type { TerminalTab } from '../../../shared/workspace'
import { isChatTab, type ChatViewMode } from './layout'
import { applyChatEvent, chatFromHistory, EMPTY_CHAT, hasPendingPermission, turnEndOf, type ChatTabState, type TurnEnd } from './chatItems'
import { t } from '../../../shared/i18n'

export { isChatTab, type ChatViewMode }

const VIEWS_KEY = 'multiterm.chatViews'
const MODELS_KEY = 'multiterm.chatModels'
// 글자 조각이 아주 자주 오므로 모아서 한 번에 그린다. (렉 방지)
const FLUSH_MS = 16

function readMap(key: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function writeMap(key: string, map: Record<string, string>): void {
  localStorage.setItem(key, JSON.stringify(map))
}

interface ChatStore {
  chats: Record<string, ChatTabState>
  views: Record<string, ChatViewMode>
  models: Record<string, ChatModel>
  /** 처음 열 때 지난 대화를 받아 오고, 꺼져 있으면 켠다. */
  open(tabId: string, shouldStart?: boolean): Promise<void>
  restart(tabId: string): Promise<void>
  send(tabId: string, text: string): boolean
  decide(tabId: string, requestId: string, decision: ChatDecision): void
  /** 실패하면 사용자에게 보여 줄 문장 */
  chooseModel(tabId: string, model: ChatModel): Promise<string | null>
  interrupt(tabId: string): void
  setView(tabId: string, view: ChatViewMode): void
}

const loaded = new Set<string>()
const queued = new Map<string, ChatEventMessage['event'][]>()
let flushTimer: ReturnType<typeof setTimeout> | null = null

function pushNotice(tabId: string, text: string): void {
  useChat.setState((store) => ({
    chats: { ...store.chats, [tabId]: applyChatEvent(store.chats[tabId] ?? EMPTY_CHAT, { type: 'notice', text }) }
  }))
}

function flush(): void {
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = null
  if (queued.size === 0) return
  const batches = [...queued]
  queued.clear()
  useChat.setState((store) => {
    const chats = { ...store.chats }
    for (const [tabId, events] of batches) chats[tabId] = events.reduce(applyChatEvent, chats[tabId] ?? EMPTY_CHAT)
    return { chats }
  })
}

export const useChat = create<ChatStore>((set, get) => ({
  chats: {},
  views: readMap(VIEWS_KEY) as Record<string, ChatViewMode>,
  models: Object.fromEntries(Object.entries(readMap(MODELS_KEY)).filter(([, model]) => isChatModel(model))) as Record<string, ChatModel>,

  async open(tabId, shouldStart = true) {
    if (!loaded.has(tabId)) {
      loaded.add(tabId)
      const history = await window.multiterm.chat.history(tabId)
      // 답을 기다리는 사이에 온 사건은 이 기록에 이미 들어 있다.
      queued.delete(tabId)
      set((store) => ({ chats: { ...store.chats, [tabId]: chatFromHistory(history.status, history.events) } }))
    }
    const status = get().chats[tabId]?.status ?? 'off'
    // 이미 켜져 있어도 알린다. (켜져 있으면 메인은 새로 켜지 않는다) 터미널을 켤 준비를 하던 중이면 그것을 멈추게 한다.
    if (shouldStart && status !== 'error') await get().restart(tabId)
  },

  async restart(tabId) {
    const result = await window.multiterm.chat.start(tabId, get().models[tabId] ?? 'default')
    if (result.ok) return
    // 켜지 못한 까닭이 상태로도 와서 이미 보이면 되풀이하지 않는다
    flush()
    if (get().chats[tabId]?.statusMessage !== result.error) pushNotice(tabId, result.error)
  },

  send(tabId, text) {
    if (!text.trim()) return false
    void window.multiterm.chat.send(tabId, text).then((result) => {
      if (!result.ok) pushNotice(tabId, t('보내지 못했어요: {0}', result.error))
    })
    return true
  },

  decide(tabId, requestId, decision) {
    window.multiterm.chat.decide(tabId, requestId, decision)
  },

  async chooseModel(tabId, model) {
    const models = { ...get().models, [tabId]: model }
    set({ models })
    writeMap(MODELS_KEY, models)
    const result = await window.multiterm.chat.setModel(tabId, model)
    return result.ok ? null : result.error
  },

  interrupt(tabId) {
    window.multiterm.chat.interrupt(tabId)
  },

  setView(tabId, view) {
    const views = { ...get().views, [tabId]: view }
    set({ views })
    writeMap(VIEWS_KEY, views)
  }
}))

/** 사용자에게 알릴 만한 순간: 허락 요청이 왔을 때, 하던 답을 마쳤을 때 */
export interface ChatMoments {
  onPermission(tabId: string, permission: ChatPermission): void
  /** end: 답의 끝. 답을 마치지 않고 꺼졌으면(터미널로 보기 등) null */
  onTurnEnd(tabId: string, end: TurnEnd | null): void
}
let moments: ChatMoments | null = null

export function setChatMoments(listener: ChatMoments | null): void {
  moments = listener
}

const isBusyChat = (tabId: string): boolean => useChat.getState().chats[tabId]?.status === 'busy'

/** 상태가 멈춤으로 바뀐 순간에 방금 끝난 일을 읽는다. */
function readTurnEnd(tabId: string, { status, message }: Extract<ChatEvent, { type: 'status' }>): TurnEnd | null {
  const chat = useChat.getState().chats[tabId]
  if (!chat || (status !== 'idle' && status !== 'error')) return null
  return turnEndOf(chat, status === 'error' ? (message ?? '') : undefined)
}

/** 메인이 보내는 채팅 사건을 받기 시작한다. 돌려준 함수를 부르면 그만 받는다. */
export function installChatListener(): () => void {
  return window.multiterm.chat.onEvent(({ tabId, event }) => {
    if (event.type === 'permission') moments?.onPermission(tabId, event.permission)
    const isStop = event.type === 'status' && event.status !== 'busy' && event.status !== 'starting'
    // 멈춘 것은 모으지 않고 바로 반영한다. (창이 가려져 있으면 타이머가 늦어져, 알림이 아직 일하는 줄 안다)
    if (isStop) flush()
    const wasBusy = isBusyChat(tabId)
    const list = queued.get(tabId) ?? []
    list.push(event)
    queued.set(tabId, list)
    if (!isStop) {
      flushTimer ??= setTimeout(flush, FLUSH_MS)
      return
    }
    flush()
    if (wasBusy) moments?.onTurnEnd(tabId, readTurnEnd(tabId, event))
  })
}

export function useIsChatTab(tab: Pick<TerminalTab, 'id' | 'role' | 'kind'> | null | undefined): boolean {
  return useChat((store) => isChatTab(tab, store.views))
}

export interface ChatIndicator {
  status: 'idle' | 'running' | 'exited' | 'error'
  activity: 'busy' | 'quiet'
  attention: 'none' | 'approval'
}

/** 탭 막대·격자의 상태 점과 같은 모양 (채팅 탭용) */
export function useChatIndicator(tabId: string): ChatIndicator {
  return chatIndicatorOf(useChat((store) => store.chats[tabId]))
}

/** 채팅 하나의 상태를 터미널 상태 표시와 같은 모양으로 */
export function chatIndicatorOf(chat: ChatTabState | undefined): ChatIndicator {
  const status = chat?.status ?? 'off'
  return {
    status: status === 'off' ? 'idle' : status === 'exited' || status === 'error' ? status : 'running',
    activity: status === 'busy' || status === 'starting' ? 'busy' : 'quiet',
    attention: chat && hasPendingPermission(chat) ? 'approval' : 'none'
  }
}
