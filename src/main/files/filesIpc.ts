// 파일 기능의 IPC: 전문가형의 파일 목록 · 한 파일 보기 · 폴더에서 보기, 입력칸에 붙여넣은 그림 저장.
// 경로는 화면이 보낸 것이 아니라 저장된 프로젝트의 폴더에서 찾는다. (화면은 프로젝트 번호와 그 안의 상대 경로만 보낸다)
import { app, ipcMain, shell, type WebContents } from 'electron'
import { FolderWatch } from './folderWatch'
import { IPC, type ChangedFiles, type FileView, type FolderList, type Result } from '../../shared/ipc'
import { canOpenOutside, type PreviewInfo } from '../../shared/previewKind'
import { isShortcutFile } from '../../shared/unsafeText'
import { fromMainFrame } from '../ipcGuards'
import { isEntityId } from '../ipcValidation'
import type { WorkspaceStore } from '../workspace/workspaceStore'
import { listChangedFiles, listFolder } from './folderList'
import { savePastedImage } from './pastedImage'
import type { PreviewFiles, PreviewScope } from './previewProtocol'
import { existingFiles, listProjectFiles, readFileView, resolveOpenTarget } from './projectFiles'
import { t } from '../../shared/i18n'
import { hasCustomOpener } from './customOpener'
import { IS_MAC } from '../../shared/platform'

const REVEAL_COOLDOWN_MS = 800

const SCOPES: readonly PreviewScope[] = ['file', 'page', 'live-page']

export function registerFilesIpc(store: WorkspaceStore, previews: PreviewFiles): void {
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

  ipcMain.handle(IPC.filesFolder, async (event, projectId: unknown, path: unknown): Promise<Result<FolderList>> => {
    const root = fromMainFrame(event) ? projectPath(projectId) : null
    return root ? listFolder(root, path) : { ok: false, error: t('프로젝트를 찾을 수 없어요.') }
  })

  ipcMain.handle(IPC.filesPreview, async (event, projectId: unknown, path: unknown, scope: unknown): Promise<Result<PreviewInfo>> => {
    const root = fromMainFrame(event) ? projectPath(projectId) : null
    if (!root || !SCOPES.includes(scope as PreviewScope)) return { ok: false, error: t('프로젝트를 찾을 수 없어요.') }
    return previews.grant(root, path, scope as PreviewScope)
  })

  // 파일을 보고 있는 화면이 있을 때만 그 폴더를 지켜본다
  let watching: { projectId: string; screen: WebContents } | null = null
  const watcher = new FolderWatch((_root, paths) => {
    if (!watching || watching.screen.isDestroyed()) return watcher.stop()
    watching.screen.send(IPC.filesTouched, { projectId: watching.projectId, paths })
  })
  app.on('will-quit', () => watcher.stop())
  ipcMain.on(IPC.filesWatch, (event, projectId: unknown) => {
    if (!fromMainFrame(event)) return
    const root = projectPath(projectId)
    watching = root ? { projectId: projectId as string, screen: event.sender } : null
    watcher.follow(root)
  })

  ipcMain.handle(IPC.filesChanged, async (event, projectId: unknown): Promise<ChangedFiles> => {
    const root = fromMainFrame(event) ? projectPath(projectId) : null
    return root ? listChangedFiles(root) : {}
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

  // 원래 프로그램으로 열기: 문서·그림·영상만. 링크를 따라간 실제 파일의 종류로도 다시 본다. (문서 이름을 단 링크가 실행 파일을 가리킬 수 있다)
  let lastOpenAt = 0
  ipcMain.handle(IPC.filesOpen, async (event, projectId: unknown, path: unknown): Promise<Result<null>> => {
    const root = fromMainFrame(event) ? projectPath(projectId) : null
    const target = root && typeof path === 'string' && canOpenOutside(path) ? await resolveOpenTarget(root, path) : null
    if (!target || !canOpenOutside(target)) return { ok: false, error: t('이 파일은 안전을 위해 여기서 열지 않아요. [폴더에서 보기]로 열어 보세요.') }
    if (IS_MAC && (await hasCustomOpener(target))) return { ok: false, error: t('이 파일은 안전을 위해 여기서 열지 않아요. [폴더에서 보기]로 열어 보세요.') }
    const now = Date.now()
    if (now - lastOpenAt < REVEAL_COOLDOWN_MS) return { ok: true, data: null }
    lastOpenAt = now
    const problem = await shell.openPath(target)
    return problem ? { ok: false, error: t('이 파일을 여는 프로그램을 찾지 못했어요.') } : { ok: true, data: null }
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
