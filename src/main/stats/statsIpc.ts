// 상태 표시줄용 정보: CPU·RAM은 주기적으로 화면에 보내고, git 정보는 요청이 오면 읽는다.
import { BrowserWindow, ipcMain } from 'electron'
import { IPC } from '../../shared/ipc'
import type { GitStatus } from '../../shared/stats'
import type { ContextReport } from '../../shared/context'
import type { ContextReader } from '../context/contextReader'
import { fromMainFrame } from '../ipcGuards'
import { isEntityId } from '../ipcValidation'
import type { WorkspaceStore } from '../workspace/workspaceStore'
import { readGitStatus } from './gitStatus'
import { SystemStatsSampler } from './systemStats'

const STATS_INTERVAL_MS = 2000
const NOT_A_REPO: GitStatus = { isRepo: false }

export function registerStatsIpc(store: WorkspaceStore, context: ContextReader): { stop(): void } {
  const sampler = new SystemStatsSampler(STATS_INTERVAL_MS, (stats) => {
    // 창이 최소화되었거나 숨겨져 있으면 보내지 않는다. (쓸데없는 화면 갱신 방지)
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && win.isVisible() && !win.isMinimized()) win.webContents.send(IPC.statsUpdate, stats)
    }
  })
  sampler.start()

  // 화면이 보낸 경로가 아니라, 저장된 프로젝트의 경로에서만 git을 실행한다.
  ipcMain.handle(IPC.gitStatus, async (event, projectId: unknown): Promise<GitStatus> => {
    if (!fromMainFrame(event) || !isEntityId(projectId)) return NOT_A_REPO
    const project = store.get().projects.find((candidate) => candidate.id === projectId)
    return project ? readGitStatus(project.path) : NOT_A_REPO
  })

  ipcMain.handle(IPC.aiContext, (event): Promise<ContextReport> | ContextReport => (fromMainFrame(event) ? context.read() : {}))

  return { stop: () => sampler.stop() }
}
