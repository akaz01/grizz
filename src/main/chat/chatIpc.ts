// 화면의 채팅 요청을 검사해 ChatHub에 넘기고, 채팅 사건을 화면에 보낸다.
import { BrowserWindow, ipcMain } from 'electron'
import { isChatModel, type ChatDecision, type ChatEventMessage, type ChatHistory, type ChatResult } from '../../shared/chat'
import { IPC } from '../../shared/ipc'
import { fromMainFrame } from '../ipcGuards'
import { isEntityId } from '../ipcValidation'
import { MAX_CHAT_TEXT, type ChatHub } from './chatHub'
import { t } from '../../shared/i18n'

const DECISIONS: readonly ChatDecision[] = ['allow', 'allow-always', 'deny']
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/
const notAllowed = (): ChatResult => ({ ok: false, error: t('허용되지 않은 요청이에요.') })

/** 채팅 사건을 모든 창에 보낸다. */
export function broadcastChat(message: ChatEventMessage): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC.chatEvent, message)
  }
}

export function registerChatIpc(hub: ChatHub): void {
  ipcMain.handle(IPC.chatStart, (event, tabId: unknown, model: unknown): Promise<ChatResult> | ChatResult => {
    if (!fromMainFrame(event) || !isEntityId(tabId) || !isChatModel(model)) return notAllowed()
    return hub.start(tabId, model)
  })

  ipcMain.handle(IPC.chatSend, (event, tabId: unknown, text: unknown): ChatResult => {
    if (!fromMainFrame(event) || !isEntityId(tabId) || typeof text !== 'string' || text.length > MAX_CHAT_TEXT) return notAllowed()
    return hub.send(tabId, text)
  })

  ipcMain.on(IPC.chatDecide, (event, tabId: unknown, requestId: unknown, decision: unknown) => {
    if (!fromMainFrame(event) || !isEntityId(tabId) || typeof requestId !== 'string' || !REQUEST_ID_PATTERN.test(requestId)) return
    if (!DECISIONS.includes(decision as ChatDecision)) return
    hub.decide(tabId, requestId, decision as ChatDecision)
  })

  ipcMain.handle(IPC.chatSetModel, (event, tabId: unknown, model: unknown): Promise<ChatResult> | ChatResult => {
    if (!fromMainFrame(event) || !isEntityId(tabId) || !isChatModel(model)) return notAllowed()
    return hub.setModel(tabId, model)
  })

  ipcMain.on(IPC.chatInterrupt, (event, tabId: unknown) => {
    if (fromMainFrame(event) && isEntityId(tabId)) hub.interrupt(tabId)
  })

  ipcMain.on(IPC.chatStop, (event, tabId: unknown) => {
    if (fromMainFrame(event) && isEntityId(tabId)) hub.stop(tabId)
  })

  ipcMain.handle(IPC.chatHistory, (event, tabId: unknown): ChatHistory => {
    if (!fromMainFrame(event) || !isEntityId(tabId)) return { status: 'off', events: [] }
    return hub.history(tabId)
  })
}
