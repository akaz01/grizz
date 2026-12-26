import { useEffect, useRef, useState, type DragEvent } from 'react'
import { GLOBAL_SHELL_ID } from '../../shared/ipc'
import { globalShellName } from '../../shared/settings'
import { InputBar, type InputTarget } from './components/InputBar'
import { OrchestratorPanel } from './components/ChatView'
import { AutoAcceptChip } from './components/AutoAcceptChip'
import { ModelChip } from './components/ModelChip'
import { installAlerts } from './state/alerts'
import { installChatListener, useChat } from './state/chatStore'
import { centerTabOf, chatTabOf, sidebarOnProjectCount } from './state/layout'
import { WorkerApprovalBar } from './components/WorkerApprovalBar'
import { SettingsDialog } from './components/SettingsDialog'
import { ShortcutHelp } from './components/ShortcutHelp'
import { useSettings } from './state/settingsStore'
import { FileFinder } from './components/FileFinder'
import { FileViewPanel } from './components/FileViewPanel'
import { useCtrlHold, useShortcuts } from './shortcuts/useShortcuts'
import { usePushToTalk } from './speech/usePushToTalk'
import { Sidebar } from './components/Sidebar'
import { TabBar } from './components/TabBar'
import { TerminalArea } from './components/TerminalArea'
import { useRuns } from './state/runStore'
import { useUi } from './state/uiStore'
import { followUpdates } from './state/updateStore'
import { useWorkspace } from './state/workspaceStore'
import { existingSession, globalShellSession } from './terminal/sessionRegistry'
import { useSessionSnapshot } from './terminal/useSessionSnapshot'
import { pickTabTitle } from './terminal/terminalTitle'
import { installOrchestrationBridge } from './terminal/orchestrationBridge'
import { projectFileLinks } from './state/fileLinks'
import { setFileLinks } from './terminal/terminalSession'
import { t } from '../../shared/i18n'
import { useLanguage } from './state/language'

/** 끌어다 놓은 파일·폴더의 실제 경로 */
function droppedPaths(event: DragEvent): string[] {
  return [...event.dataTransfer.files].map((file) => window.multiterm.files.pathForFile(file)).filter(Boolean)
}

const SIDEBAR_KEY = 'multiterm.sidebarOpen'

/**
 * 프로젝트 목록을 접었는지 기억한다. (터미널을 더 넓게 쓰고 싶을 때 접는다)
 * 프로젝트가 없으면 접어 두고, 첫 폴더를 추가하면 저절로 편다. (projectCount: 불러오기 전이면 null)
 */
function useSidebarOpen(projectCount: number | null): [boolean, () => void] {
  const [isOpen, setOpen] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== 'false')
  const previousCount = useRef<number | null>(null)
  const setAndRemember = (next: boolean): void => {
    localStorage.setItem(SIDEBAR_KEY, String(next))
    setOpen(next)
  }

  useEffect(() => {
    const change = sidebarOnProjectCount(previousCount.current, projectCount)
    if (projectCount !== null) previousCount.current = projectCount
    if (change) setAndRemember(change === 'open')
  }, [projectCount])

  return [isOpen, () => setAndRemember(!isOpen)]
}

/** 왼쪽 목록(접기 가능) + 위쪽 한 줄 + 한 장의 판(터미널과 아래 한 줄 입력칸) */
export function App() {
  useLanguage()
  const workspace = useWorkspace((state) => state.workspace)
  const notice = useWorkspace((state) => state.notice)
  const isInfo = typeof notice === 'object' && notice?.tone === 'info'
  const load = useWorkspace((state) => state.load)
  const dismissNotice = useWorkspace((state) => state.dismissNotice)
  const addDroppedFolders = useWorkspace((state) => state.addDroppedFolders)
  const [isSidebarOpen, toggleSidebar] = useSidebarOpen(workspace ? workspace.projects.length : null)
  const [isDropTarget, setDropTarget] = useState(false)
  const [isHelpOpen, setHelpOpen] = useState(false)
  const [isSettingsOpen, setSettingsOpen] = useState(false)
  const isGlobalShellActive = useUi((state) => state.isGlobalShellActive)
  const loadSettings = useSettings((state) => state.load)
  // 도움말은 설정 위에 뜬다. 그래서 설정을 열 때는 도움말을 닫아 가리지 않게 한다.
  const openSettings = (): void => {
    setHelpOpen(false)
    setSettingsOpen(true)
  }
  // [파일] 목록 열고 닫기: 왼쪽 목록을 접어 두었으면 펴서 보여 준다.
  const toggleFiles = (): void => {
    const { sidebarView, setSidebarView } = useUi.getState()
    setSidebarView(sidebarView === 'files' && isSidebarOpen ? 'terminals' : 'files')
    if (!isSidebarOpen) toggleSidebar()
  }
  useShortcuts({ toggleSidebar, toggleFiles, toggleHelp: () => setHelpOpen((open) => !open), openSettings })
  useCtrlHold()
  // F2를 누른 채로 말하면 받아써서 아래 입력칸에 넣는다.
  usePushToTalk()

  useEffect(() => {
    void loadSettings()
  }, [loadSettings])

  // 지휘: 일꾼 탭 상태를 메인에 알리고, 메인의 부탁(화면 읽기·글 보내기)을 받는다. 진행 칩용 지휘 상황도 받는다.
  useEffect(() => installOrchestrationBridge(), [])
  // 지휘 채팅: 메인이 보내는 채팅 사건을 받는다.
  useEffect(() => installChatListener(), [])
  // 다른 창을 보는 동안 일이 끝나거나 결정이 필요하면 Windows 알림을 띄운다. (지휘 상황을 불러오기 전에 듣기 시작한다)
  useEffect(() => installAlerts(), [])
  useEffect(() => {
    void useRuns.getState().load()
  }, [])
  useEffect(() => {
    setFileLinks(projectFileLinks)
    return () => setFileLinks(null)
  }, [])

  const chatViews = useChat((store) => store.views)
  // 가운데에 보이는 탭 (지휘 채팅은 오른쪽 지휘석에 따로 있다)
  const activeTab = centerTabOf(workspace, chatViews)
  // 다른 탭·프로젝트(또는 PowerShell)를 고르거나 격자로 바꾸면 열어 둔 파일은 닫는다.
  // (보려던 터미널이 가려지지 않게, 초점을 받은 뒤쪽 터미널로 Esc와 글자가 새지 않게)
  const gridKey = useUi((state) => (state.viewMode === 'grid' ? state.gridScope : 'single'))
  const viewKey = isGlobalShellActive ? 'powershell' : `${workspace?.activeProjectId ?? ''}:${activeTab?.id ?? ''}:${gridKey}`
  const lastViewKey = useRef(viewKey)
  useEffect(() => {
    if (lastViewKey.current === viewKey) return
    lastViewKey.current = viewKey
    useUi.getState().closeFileView()
  }, [viewKey])
  const chatTab = chatTabOf(workspace, workspace?.activeProjectId ?? null, chatViews)
  const isOrchPanelOpen = useUi((state) => state.isOrchPanelOpen)
  const fileView = useUi((state) => state.fileView)
  const isFinderOpen = useUi((state) => state.isFinderOpen)
  const activeProjectName = workspace?.projects.find((project) => project.id === activeTab?.projectId)?.name
  // 창 오른쪽 위(Windows 창 버튼 자리)를 무엇이 차지하는지: 열린 Orchestrator 패널 또는 탭 막대
  const orchLayout = chatTab && isOrchPanelOpen ? ' app--orch-open' : ''
  // PowerShell 탭을 보고 있으면 아래 입력창도 그 PowerShell로 보낸다.
  const activeSession = isGlobalShellActive
    ? globalShellSession()
    : activeTab
      ? existingSession(activeTab.id)
      : undefined
  const { status, autoTitle } = useSessionSnapshot(activeSession)
  const inputTarget: InputTarget | undefined = isGlobalShellActive
    ? { name: globalShellName(), kind: 'powershell' }
    : activeTab
      ? {
          name: pickTabTitle(activeTab, autoTitle),
          kind: activeTab.role === 'orchestrator' ? 'orchestrator' : activeTab.kind,
          project: activeProjectName
        }
      : undefined

  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => followUpdates(), [])

  // 탐색기에서 폴더를 창 어디에 끌어다 놓아도 프로젝트로 추가한다.
  const isFileDrag = (event: DragEvent): boolean => event.dataTransfer.types.includes('Files')

  return (
    <div
      className={`app${orchLayout}${isHelpOpen || isSettingsOpen ? ' app--modal' : ''}${isDropTarget ? ' app--drop' : ''}`}
      onDragOver={(event) => {
        if (!isFileDrag(event)) return
        event.preventDefault()
        setDropTarget(true)
      }}
      onDragLeave={(event) => {
        // 창 밖으로 나갔을 때만 표시를 끈다. (안쪽 요소 사이를 지날 때는 유지)
        if (event.relatedTarget === null) setDropTarget(false)
      }}
      onDrop={(event) => {
        setDropTarget(false)
        if (!isFileDrag(event)) return
        event.preventDefault()
        const paths = droppedPaths(event)
        if (paths.length > 0) void addDroppedFolders(paths)
      }}
    >
      <Sidebar isOpen={isSidebarOpen} onToggle={toggleSidebar} onOpenSettings={openSettings} />
      <section className="workspace">
        <TabBar isSidebarOpen={isSidebarOpen} />
        <div className="sheet">
          <main className="workspace__body">
            <TerminalArea />
            {/* 파일 보기: 가운데 터미널 위에 겹쳐 열고, 닫거나 다른 탭을 고르면 사라진다 */}
            {fileView && <FileViewPanel key={fileView.opened} projectId={fileView.projectId} path={fileView.path} initialMode={fileView.mode} />}
          </main>
          {notice && (
            // 알려만 주는 글(info)은 오류 빛깔이 아니라 지휘 빛깔로, 읽던 것을 끊지 않고 알린다
            <div className={isInfo ? 'notice notice--ask' : 'notice'} role={isInfo ? 'status' : 'alert'}>
              <span>{typeof notice === 'string' ? notice : notice.text}</span>
              <button type="button" onClick={dismissNotice} aria-label={t('안내 닫기')}>
                ×
              </button>
            </div>
          )}
          <WorkerApprovalBar />
          <InputBar
            tabId={isGlobalShellActive ? GLOBAL_SHELL_ID : (activeTab?.id ?? '')}
            isDisabled={status !== 'running'}
            pasteTarget={{
              projectId: isGlobalShellActive ? undefined : activeTab?.projectId,
              kind: inputTarget?.kind,
              isElsewhere: activeTab?.workdir !== undefined
            }}
            target={inputTarget}
            onSubmit={(text) => activeSession?.submitText(text) ?? false}
            accessory={
              // 지휘자를 터미널로 볼 때도 모델 칩 (Claude 앱·VS Code처럼 대화하는 그 자리에서 모델을 고른다)
              !isGlobalShellActive && activeTab?.role === 'orchestrator' && activeTab.kind !== 'shell' && activeSession ? (
                <>
                  <AutoAcceptChip key={`accept-${activeTab.id}`} tab={activeTab} fixedAtStart={activeTab.kind === 'codex' ? undefined : activeSession} />
                  <ModelChip key={activeTab.id} tabId={activeTab.id} kind={activeTab.kind} session={activeSession} />
                </>
              ) : undefined
            }
          />
        </div>
      </section>
      {/* 오른쪽 Orchestrator: 지휘자(채팅)가 있는 프로젝트에서 연다. 닫으면 자리를 차지하지 않고, 위쪽 줄 단추로 다시 연다. */}
      {chatTab && isOrchPanelOpen && <OrchestratorPanel key={chatTab.id} tab={chatTab} />}
      {isDropTarget && <div className="drop-overlay">{t('여기에 놓으면 프로젝트로 추가돼요')}</div>}
      {isSettingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
      {isHelpOpen && <ShortcutHelp onClose={() => setHelpOpen(false)} />}
      {isFinderOpen && workspace?.activeProjectId && <FileFinder key={workspace.activeProjectId} projectId={workspace.activeProjectId} />}
    </div>
  )
}
