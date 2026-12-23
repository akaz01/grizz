// 파일 기능의 IPC: 전문가형의 파일 목록 · 한 파일 보기 · 폴더에서 보기, 입력칸에 붙여넣은 그림 저장.
// 경로는 화면이 보낸 것이 아니라 저장된 프로젝트의 폴더에서 찾는다. (화면은 프로젝트 번호와 그 안의 상대 경로만 보낸다)
import { ipcMain, shell } from 'electron'
import { IPC, type FileView, type Result } from '../../shared/ipc'
import { isShortcutFile } from '../../shared/unsafeText'
import { fromMainFrame } from '../ipcGuards'
import { isEntityId } from '../ipcValidation'
import type { WorkspaceStore } from '../workspace/workspaceStore'
import { savePastedImage } from './pastedImage'
import { existingFiles, listProjectFiles, readFileView, resolveOpenTarget } from './projectFiles'
import { t } from '../../shared/i18n'

const REVEAL_COOLDOWN_MS = 800

export function registerFilesIpc(store: WorkspaceStore): void {
  const projectPath = (projectId: unknown): string | null => {
    if (!isEntityId(projectId)) return null
    return store.get().projects.find((candidate) => candidate.id === projectId)?.path ?? null
  }

  ipcMain.handle(IPC.filesList, async (event, projectId: unknown): Promise<string[]> => {
    const root = fromMainFrame(event) ? projectPath(projectId) : null
    return root ? listProjectFiles(root) : []
  })

  ipcMain.handle(IPC.filesView, async (event, projectId: unknown, path: unknown): Promise<Result<FileView>> => {
    const root = fromMainFrame(event) ? projectPath(projectId) : null
    if (!root) return { ok: false, error: t('프로젝트를 찾을 수 없어요.') }
    return readFileView(root, path)
  })

  ipcMain.handle(IPC.filesExisting, async (event, projectId: unknown, paths: unknown): Promise<string[]> => {
    const root = fromMainFrame(event) ? projectPath(projectId) : null
    return root ? existingFiles(root, paths) : []
  })

  ipcMain.handle(IPC.filesSavePastedImage, async (event, projectId: unknown, bytes: unknown): Promise<Result<string>> => {
    const root = fromMainFrame(event) ? projectPath(projectId) : null
    if (!root) return { ok: false, error: t('프로젝트를 찾을 수 없어요.') }
    return savePastedImage(root, bytes)
  })

  // 실행하지 않고 탐색기에서 그 파일을 골라 보여 주기만 한다. (.exe·.bat 같은 파일이 실행되지 않게)
  // 바로가기류(.lnk·.url 등)는 탐색기가 아이콘을 그리기만 해도 원격 공유 폴더에 접속할 수 있어서 아예 열지 않는다. (화면도 단추를 끈다)
  // 짧은 시간에 여러 번 오면 한 번만 (탐색기 창이 줄줄이 열리지 않게)
  let lastRevealAt = 0
  ipcMain.on(IPC.filesReveal, (event, projectId: unknown, path: unknown) => {
    const root = fromMainFrame(event) ? projectPath(projectId) : null
    const now = Date.now()
    if (!root || typeof path !== 'string' || isShortcutFile(path) || now - lastRevealAt < REVEAL_COOLDOWN_MS) return
    lastRevealAt = now
    void resolveOpenTarget(root, path).then((target) => {
      if (target && !isShortcutFile(target)) shell.showItemInFolder(target)
    })
  })
}
