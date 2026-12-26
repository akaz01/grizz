// 화면의 프로젝트·탭 요청을 받아 규칙대로 바꾸고 저장한다.
import { randomUUID } from 'node:crypto'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { IPC, type Result, type WorkspaceChangedEvent, type WorkspaceCommand, type WorkspaceNotice } from '../../shared/ipc'
import type { Orchestrator } from '../orchestration/orchestrator'
import type { WorkspaceState } from '../../shared/workspace'
import { fromMainFrame } from '../ipcGuards'
import { parseWorkspaceCommand } from '../ipcValidation'
import { isDirectory } from '../pty/shell'
import * as model from './workspaceModel'
import type { WorkspaceStore } from './workspaceStore'
import { IS_AUTO_ACCEPT_READY, IS_MAC } from '../../shared/platform'
import { t } from '../../shared/i18n'
import { hostPath } from '../hostPath'

interface WorkspaceIpcDeps {
  store: WorkspaceStore
  /** 탭이 사라질 때 그 탭의 셸을 끝낸다. */
  killTab(tabId: string): void
  /** 지휘 담당 (지휘자 탭 열기, 닫힌 탭 알림) */
  orchestrator: Pick<Orchestrator, 'startOrchestrator' | 'tabGone'>
}

/** 메인이 탭 목록을 바꿨을 때 모든 창에 알린다. */
export function broadcastWorkspace(state: WorkspaceState, startTabIds: string[], notice?: WorkspaceNotice): void {
  const event: WorkspaceChangedEvent = { state, startTabIds, ...(notice ? { notice } : {}) }
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC.workspaceChanged, event)
  }
}

const notAllowed = (): Result<WorkspaceState> => ({ ok: false, error: t('허용되지 않은 요청이에요.') })

export function registerWorkspaceIpc({ store, killTab, orchestrator }: WorkspaceIpcDeps): void {
  async function addFolder(rawPath: string): Promise<Result<WorkspaceState>> {
    // 상대 경로는 앱을 켠 위치에 따라 뜻이 바뀌므로 받지 않는다.
    if (!hostPath.isAbsolute(rawPath)) return { ok: false, error: IS_MAC ? t('폴더의 전체 경로가 필요해요. (예: /Users/me/shop)') : t('폴더의 전체 경로가 필요해요. (예: C:\\projects\\shop)') }
    const path = hostPath.resolve(rawPath)
    // 네트워크 폴더는 확인만 해도 접속이 일어나고 오래 멈출 수 있어 막는다.
    if (path.startsWith('\\\\')) return { ok: false, error: t('네트워크 폴더는 아직 지원하지 않아요. 내 컴퓨터의 폴더를 골라 주세요.') }
    if (!(await isDirectory(path))) return { ok: false, error: t('폴더를 찾을 수 없어요: {0}', path) }
    return store.update((state) => model.addProject(state, { id: `p-${randomUUID()}`, path }))
  }

  /** 성공했을 때만 셸을 끝내도록, 먼저 상태를 바꾼 뒤 사라진 탭을 정리한다. */
  function updateAndKill(change: (state: WorkspaceState) => Result<WorkspaceState>, tabIds: string[]): Result<WorkspaceState> {
    const result = store.update(change)
    if (!result.ok) return result
    for (const tabId of tabIds) {
      killTab(tabId)
      orchestrator.tabGone(tabId, 'closed')
    }
    return result
  }

  async function run(command: WorkspaceCommand): Promise<Result<WorkspaceState>> {
    switch (command.type) {
      case 'addProject':
        return addFolder(command.path)
      case 'renameProject':
        return store.update((state) => model.renameProject(state, command.projectId, command.name))
      case 'removeProject': {
        const tabIds = store.get().tabs.filter((tab) => tab.projectId === command.projectId).map((tab) => tab.id)
        return updateAndKill((state) => model.removeProject(state, command.projectId), tabIds)
      }
      case 'reorderProjects':
        return store.update((state) => model.reorderProjects(state, command.projectIds))
      case 'createTab':
        return store.update((state) => model.createTab(state, command.projectId, command.kind, `t-${randomUUID()}`))
      case 'closeTab':
        return updateAndKill((state) => model.closeTab(state, command.tabId), [command.tabId])
      case 'renameTab':
        return store.update((state) => model.renameTab(state, command.tabId, command.title))
      case 'reorderTabs':
        return store.update((state) => model.reorderTabs(state, command.projectId, command.tabIds))
      case 'setActive':
        return store.update((state) => model.setActive(state, command.projectId, command.tabId))
      case 'setAutoAccept':
        if (!IS_AUTO_ACCEPT_READY && command.mode !== 'ask') return { ok: false, error: t('맥에서는 아직 매번 물어봐요. 안전 확인이 준비되면 열려요.') }
        return store.update((state) => model.setAutoAccept(state, command.tabId, command.mode, command.isKept))
      case 'startOrchestrator':
        return orchestrator.startOrchestrator(command.projectId)
    }
  }

  ipcMain.handle(IPC.workspaceGet, (event) => (fromMainFrame(event) ? store.get() : null))

  ipcMain.handle(IPC.workspaceRun, async (event, input: unknown) => {
    if (!fromMainFrame(event)) return notAllowed()
    const parsed = parseWorkspaceCommand(input)
    return parsed.ok ? run(parsed.data) : parsed
  })

  ipcMain.handle(IPC.workspacePickFolder, async (event): Promise<Result<WorkspaceState>> => {
    if (!fromMainFrame(event)) return notAllowed()
    const owner = BrowserWindow.fromWebContents(event.sender)
    const options = { title: t('프로젝트 폴더 선택'), properties: ['openDirectory' as const] }
    const picked = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    const path = picked.filePaths[0]
    if (picked.canceled || !path) return { ok: true, data: store.get() }
    return addFolder(path)
  })
}
