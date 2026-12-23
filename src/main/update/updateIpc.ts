// 화면의 업데이트 요청을 받고, 상태가 바뀌면 알린다.
import { BrowserWindow, ipcMain } from 'electron'
import { IPC } from '../../shared/ipc'
import type { UpdateState } from '../../shared/update'
import { fromMainFrame } from '../ipcGuards'
import type { UpdateManager } from './updateManager'

export function broadcastUpdate(state: UpdateState): void {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(IPC.updateChanged, state)
}

export function registerUpdateIpc(updates: UpdateManager): void {
  ipcMain.handle(IPC.updateGet, (event) => (fromMainFrame(event) ? updates.get() : null))
  ipcMain.on(IPC.updateCheck, (event) => {
    if (fromMainFrame(event)) void updates.check()
  })
  ipcMain.on(IPC.updateInstall, (event) => {
    if (fromMainFrame(event)) updates.install()
  })
}
