// 화면의 진행 칩과 지휘 담당을 잇는다: 지휘 상황 보내기, [모두 멈춤] 받기.
import { BrowserWindow, ipcMain } from 'electron'
import { IPC, type Result, type RunSummary } from '../../shared/ipc'
import { fromMainFrame } from '../ipcGuards'
import { isEntityId } from '../ipcValidation'
import type { Orchestrator } from './orchestrator'
import { t } from '../../shared/i18n'

/** 지휘 상황이 바뀌면 모든 창에 알린다. */
export function publishRuns(runs: RunSummary[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC.runsChanged, runs)
  }
}

export function registerOrchestrationIpc(orchestrator: Pick<Orchestrator, 'runSummaries' | 'stopAllByUser'>): void {
  ipcMain.handle(IPC.runsGet, (event) => (fromMainFrame(event) ? orchestrator.runSummaries() : []))

  ipcMain.handle(IPC.runStopAll, (event, runId: unknown): Result<null> => {
    if (!fromMainFrame(event) || !isEntityId(runId)) return { ok: false, error: t('요청이 올바르지 않아요.') }
    return orchestrator.stopAllByUser(runId)
  })
}
