// Windows 알림: 다른 창을 보는 동안 Claude 등이 일을 끝내거나 허락을 기다리면 알려 준다.
import { BrowserWindow, ipcMain, Notification } from 'electron'
import { IPC } from '../shared/ipc'
import { fromMainFrame } from './ipcGuards'
import { isEntityId } from './ipcValidation'

const MAX_TITLE = 120
const MAX_BODY = 300

/** @param record 자동 시험에서만: 알림을 실제로 띄우지 않고 글만 적어 둔다 (시험 중에 사용자의 화면을 방해하지 않게) */
export function registerNotifyIpc(record?: (title: string, body: string) => void): void {
  // 알림 객체가 사라지면 누름 처리도 사라지므로, 닫힐 때까지 붙잡아 둔다.
  const alive = new Set<Notification>()

  ipcMain.on(IPC.notifyShow, (event, payload: unknown) => {
    if (!fromMainFrame(event) || typeof payload !== 'object' || payload === null) return
    const { tabId, title, body } = payload as Record<string, unknown>
    if ((tabId !== null && !isEntityId(tabId)) || typeof title !== 'string' || typeof body !== 'string') return
    if (record) return record(title, body)
    if (!Notification.isSupported()) return

    const notification = new Notification({ title: title.slice(0, MAX_TITLE), body: body.slice(0, MAX_BODY) })
    alive.add(notification)
    const release = (): void => void alive.delete(notification)
    notification.on('close', release)
    notification.on('click', () => {
      release()
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
      }
      if (tabId !== null && !event.sender.isDestroyed()) event.sender.send(IPC.notifyClicked, tabId)
    })
    notification.show()
  })
}
