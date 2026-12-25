// 메인 → 화면 부탁: "이 탭 화면의 마지막 몇 줄을 읽어 줘(peek)", "이 탭에 글을 보내 줘(send)".
// 터미널 화면(xterm)은 화면 쪽에만 있으므로 화면에 부탁하고 답을 기다린다. 답은 믿지 않고 모양을 검사한다.
import { randomUUID } from 'node:crypto'
import { BrowserWindow, ipcMain } from 'electron'
import { APPROVAL_QUEUE_SECONDS, APPROVAL_WAIT_SECONDS } from '../../shared/control'
import { IPC, TAB_BUSY, type Result, type TabReply, type TabRequest } from '../../shared/ipc'
import { fromMainFrame } from '../ipcGuards'
import { isEntityId } from '../ipcValidation'
import { ApprovalQueue, type ApprovalAnswer, type ApprovalRequest } from './approvalQueue'
import type { WakeResult } from './orchestratorWaker'
import type { TabSignal } from './workerWatch'

const REPLY_TIMEOUT_MS = 5000
export const MAX_PEEK_LINES = 200
const MAX_LINE_LENGTH = 1000
// 터미널 제어 글자는 지휘자에게 넘기기 전에 지운다. (지휘자 화면을 어지럽히지 않게)
const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

/** 지휘 담당이 쓰는 기능 (시험에서는 가짜로 바꿔 끼운다) */
export interface TabAccess {
  peek(tabId: string, lines: number): Promise<Result<string[]>>
  send(tabId: string, text: string): Promise<Result<null>>
  /** 지금 하던 응답만 멈춘다 (사용자가 맡긴 탭의 작업을 멈출 때) */
  interrupt(tabId: string): Promise<Result<null>>
}

function parseReply(raw: unknown): TabReply | null {
  if (typeof raw !== 'object' || raw === null) return null
  const reply = raw as Record<string, unknown>
  if (typeof reply.requestId !== 'string') return null
  if (reply.ok === false) {
    return { requestId: reply.requestId, ok: false, error: typeof reply.error === 'string' ? reply.error.slice(0, 300) : 'failed' }
  }
  if (reply.ok !== true) return null
  const lines = Array.isArray(reply.lines)
    ? reply.lines
        .filter((line): line is string => typeof line === 'string')
        .slice(-MAX_PEEK_LINES)
        .map((line) => line.replace(CONTROL_CHARS, '').slice(0, MAX_LINE_LENGTH))
    : undefined
  return { requestId: reply.requestId, ok: true, ...(lines ? { lines } : {}) }
}

/** 화면이 알려 온 탭 상태를 검사해서 넘긴다. (모양이 틀리면 버린다) */
export function registerTabStateIpc(onState: (tabId: string, signal: TabSignal) => void): void {
  ipcMain.on(IPC.tabState, (event, raw: unknown) => {
    if (!fromMainFrame(event) || typeof raw !== 'object' || raw === null) return
    const report = raw as Record<string, unknown>
    if (!isEntityId(report.tabId) || typeof report.isRunning !== 'boolean' || typeof report.isAwaitingApproval !== 'boolean') return
    if (report.activity !== 'busy' && report.activity !== 'quiet') return
    onState(report.tabId, {
      isRunning: report.isRunning,
      activity: report.activity,
      isAwaitingApproval: report.isAwaitingApproval,
      userTurn: report.userTurn === 'held' || report.userTurn === 'sent' ? report.userTurn : null
    })
  })
}

/** 확인 막대: 묻기(ask)와 한 지휘의 질문 거두기(cancelGroup) */
export interface ApprovalPrompter {
  ask(request: ApprovalRequest, runId?: string): Promise<ApprovalAnswer>
  cancelGroup(runId: string): void
}

/**
 * 화면의 확인 막대에 묻고 사용자의 답을 기다린다. (일꾼 띄우기·탭 맡기기·보조 터미널 명령 실행)
 * 앱 전체에서 한 줄로 세워 한 번에 하나만 보낸다. 정해진 시간 안에 답이 없거나 창이 없으면 "거절"로 본다.
 * 한 번만 만들어 함께 쓴다. (답 받는 곳이 하나여야 한다)
 */
export function createApprovalPrompt(): ApprovalPrompter {
  const windowOf = (): BrowserWindow | null => {
    const [win] = BrowserWindow.getAllWindows()
    return win && !win.isDestroyed() ? win : null
  }
  const queue = new ApprovalQueue({
    show: (prompt) => {
      const win = windowOf()
      if (!win) return false
      win.webContents.send(IPC.approvalRequest, prompt)
      // 다른 창을 보고 있어도 알 수 있게 창을 깜빡인다.
      if (!win.isFocused()) win.flashFrame(true)
      return true
    },
    withdraw: (requestId) => windowOf()?.webContents.send(IPC.approvalCancel, requestId),
    newId: () => randomUUID(),
    answerTimeoutMs: APPROVAL_WAIT_SECONDS * 1000,
    queueTimeoutMs: APPROVAL_QUEUE_SECONDS * 1000
  })
  ipcMain.on(IPC.approvalReply, (event, requestId: unknown, reply: unknown) => {
    if (!fromMainFrame(event) || typeof requestId !== 'string' || (typeof reply !== 'boolean' && reply !== 'always')) return
    queue.answer(requestId, reply)
  })
  // 화면을 새로 고치면 막대가 사라지므로, 화면이 다시 뜰 때 지금 질문을 다시 받아 간다.
  ipcMain.handle(IPC.approvalCurrent, (event) => (fromMainFrame(event) ? queue.currentPrompt() : null))
  return { ask: (request, runId) => queue.ask(request, runId), cancelGroup: (runId) => queue.cancelGroup(runId) }
}

/** 터미널로 보는 지휘자 깨우기 */
export interface TabWaker {
  wake(tabId: string, text: string): Promise<WakeResult>
}

export function createTabBridge(): TabAccess & TabWaker {
  const pending = new Map<string, (reply: TabReply) => void>()

  ipcMain.on(IPC.tabReply, (event, raw: unknown) => {
    if (!fromMainFrame(event)) return
    const reply = parseReply(raw)
    if (reply) pending.get(reply.requestId)?.(reply)
  })

  function ask(request: Omit<TabRequest, 'requestId'>): Promise<TabReply> {
    const requestId = randomUUID()
    const [win] = BrowserWindow.getAllWindows()
    if (!win || win.isDestroyed()) return Promise.resolve({ requestId, ok: false, error: 'Grizz window is not open' })
    return new Promise((resolve) => {
      const finish = (reply: TabReply): void => {
        clearTimeout(timer)
        pending.delete(requestId)
        resolve(reply)
      }
      const timer = setTimeout(() => finish({ requestId, ok: false, error: 'the screen did not answer in time' }), REPLY_TIMEOUT_MS)
      pending.set(requestId, finish)
      const message: TabRequest = { ...request, requestId }
      win.webContents.send(IPC.tabRequest, message)
    })
  }

  return {
    async peek(tabId, lines) {
      const reply = await ask({ kind: 'peek', tabId, lines: Math.min(MAX_PEEK_LINES, Math.max(1, Math.floor(lines))) })
      return reply.ok ? { ok: true, data: reply.lines ?? [] } : { ok: false, error: reply.error }
    },
    async send(tabId, text) {
      const reply = await ask({ kind: 'send', tabId, text })
      return reply.ok ? { ok: true, data: null } : { ok: false, error: reply.error }
    },
    async interrupt(tabId) {
      const reply = await ask({ kind: 'interrupt', tabId })
      return reply.ok ? { ok: true, data: null } : { ok: false, error: reply.error }
    },
    async wake(tabId, text) {
      const reply = await ask({ kind: 'wake', tabId, text })
      if (reply.ok) return 'sent'
      return reply.error === TAB_BUSY ? 'busy' : 'unavailable'
    }
  }
}
