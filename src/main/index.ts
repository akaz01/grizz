// 앱의 시작점: 창을 만들고 터미널 요청 처리기를 등록한다.
import { showMacMenu } from './macMenu'
import { app, BrowserWindow, dialog, Menu, net, powerMonitor, session, shell, systemPreferences, type TitleBarOverlayOptions } from 'electron'
import { existsSync } from 'node:fs'
import { availableParallelism, homedir } from 'node:os'
import { join } from 'node:path'
import { ChatHub, type ClaudeLaunch } from './chat/chatHub'
import { broadcastChat, registerChatIpc } from './chat/chatIpc'
import { findClaudeExecutable, loadTranscript } from './chat/claudeFiles'
import { installCli } from './control/cliInstall'
import { chatOrchestratorPrompt } from './orchestration/guideText'
import { OrchestratorHook, windowsPowerShellPath } from './orchestration/orchestratorHook'
import { checkAgyProject } from './orchestration/agyProject'
import { createAgyModelReader } from './orchestration/agyModels'
import { PreviewFiles, registerPreviewSchemes, servePreviews } from './files/previewProtocol'
import { FILE_SCHEME } from '../shared/previewKind'
import { acceptedSummary, acceptsPrompt } from './orchestration/acceptRules'
import { ScriptApproval } from './orchestration/scriptApproval'
import { ScriptGuard } from './orchestration/scriptGuard'
import { prepareAgySettings } from './orchestration/agySettings'
import type { ApprovalOutcome, ApprovalRequest } from './orchestration/approvalQueue'
import { autoAcceptOf } from './workspace/workspaceModel'
import { createCodexGuard, createHiddenRunner } from './orchestration/codexSetup'
import { buildShellEnv } from './pty/ptyManager'
import { ControlMailboxes } from './control/controlMailbox'
import { MailboxVerifier } from './control/mailboxSignature'
import { createControlAnswerer, openControlServer } from './control/controlServer'
import { ControlTokens } from './control/controlTokens'
import { registerPtyIpc, type PtyControl, type PtyIpc } from './ipc'
import { registerStatsIpc } from './stats/statsIpc'
import { registerFilesIpc } from './files/filesIpc'
import { IPC, type PreviewKey } from '../shared/ipc'
import { createSystemShellEnvironment } from './pty/shell'
import { registerSettingsIpc } from './settings/settingsIpc'
import { ContextReader } from './context/contextReader'
import { codexHomeDir } from './orchestration/codexModels'
import { registerNotifyIpc } from './notifyIpc'
import { useUserPath } from './macPath'
import { chatChildrenEnded } from './chat/chatChild'
import { keepRunningOnClose } from './macWindow'
import { quitAfterCleanup } from './quitCleanup'
import { createQuit, WorkingTabs, type QuitQuestion } from './quitQuestion'
import { WINDOW_COLORS, type Theme } from '../shared/theme'
import { MODEL_BYTES, ModelDownloader } from './speech/modelDownload'
import { broadcastModelProgress, registerSpeechIpc, speechPaths } from './speech/speechIpc'
import { defaultThreads, stopLeftoverEngine, WhisperEngine } from './speech/whisperEngine'
import { SettingsStore } from './settings/settingsStore'
import { publishRuns, registerOrchestrationIpc } from './orchestration/orchestrationIpc'
import { Orchestrator } from './orchestration/orchestrator'
import { createApprovalPrompt, createTabBridge, registerTabStateIpc } from './orchestration/tabBridge'
import { isAgentInstalled } from './orchestration/agentInstalled'
import { broadcastWorkspace, registerWorkspaceIpc } from './workspace/workspaceIpc'
import { carryOverUserData, isInUse, legacyUserDataDir, storeUserDataDir, type CarryOver } from './userDataFolder'
import { createGithubUpdater } from './update/githubUpdater'
import { canSelfUpdate, MAC_INSTALL_LIMIT_MS } from './update/macUpdate'
import { broadcastUpdate, registerUpdateIpc } from './update/updateIpc'
import { UpdateManager, type Updater } from './update/updateManager'
import { WorkspaceStore } from './workspace/workspaceStore'
import { IS_AGY_ROLE_READY, IS_MAC } from '../shared/platform'
import { getLanguage, languageOf, setLanguage, t, type Language } from '../shared/i18n'

/** 위 막대 높이 (화면의 --bar-height 와 같아야 창 버튼이 막대에 자연스럽게 붙는다) */
const TITLEBAR_HEIGHT = 40
const IS_E2E = !app.isPackaged && process.env.MULTITERM_E2E === '1'
/** Microsoft Store에서 받은 판인지: 저장 폴더가 다르고, 업데이트는 Store가 한다 */
const IS_STORE = app.isPackaged && process.windowsStore === true

/** Store판의 저장 폴더. 처음이면 설치판에서 쓰던 것을 가져온다. */
function keepStoreUserData(): { carried: CarryOver; isInstalledRunning: boolean } {
  const dir = storeUserDataDir(app.getPath('home'))
  const installed = legacyUserDataDir(app.getPath('appData'), app.getName(), existsSync) ?? join(app.getPath('appData'), app.getName())
  const carried = carryOverUserData(installed, dir)
  app.setPath('userData', dir)
  return { carried, isInstalledRunning: isInUse(installed) }
}

/** Store판을 켤 때 알릴 것: 못 가져온 목록, 함께 켜진 설치판 */
function storeWarnings(start: ReturnType<typeof keepStoreUserData> | null): string[] {
  return [
    ...(start?.carried === 'failed' ? [t('전에 쓰던 자료 가운데 일부를 가져오지 못했어요. 원래 자료는 그대로 있어요. 프로젝트 목록이 비어 있으면 앱을 껐다가 다시 켜 주세요.')] : []),
    ...(start?.isInstalledRunning ? [t('따로 설치한 Grizz가 켜져 있어요. 둘이 같은 프로젝트를 열면 서로 부딪힐 수 있으니 하나만 켜 두세요.')] : [])
  ]
}

/** 이름을 바꾸기 전의 저장 폴더가 있으면 그대로 쓴다. (프로젝트 목록·설정·격리 작업 폴더를 잃지 않게) */
function keepLegacyUserData(): void {
  const legacy = legacyUserDataDir(app.getPath('appData'), app.getName(), existsSync)
  if (legacy) app.setPath('userData', legacy)
}

// 자동 테스트는 실제 사용자의 프로젝트 목록을 건드리지 않도록 따로 정한 폴더에 저장한다.
const storeStart = IS_STORE ? keepStoreUserData() : null
if (IS_E2E && process.env.MULTITERM_USER_DATA) app.setPath('userData', process.env.MULTITERM_USER_DATA)
else if (!IS_STORE) keepLegacyUserData()
// 자동 테스트에서만: 실제 Claude 대신 이 스크립트(가짜 Claude)로 지휘 채팅을 돌린다. (구독 사용량을 쓰지 않게)
const FAKE_CLAUDE_SCRIPT = IS_E2E ? process.env.MULTITERM_E2E_FAKE_CLAUDE : undefined
// 자동 테스트에서만: 진짜 마이크 대신 이 WAV 파일을 마이크 소리로 쓰고, 받아쓰기 모델 위치를 따로 정한다.
const FAKE_MIC_WAV = IS_E2E ? process.env.MULTITERM_E2E_FAKE_MIC : undefined
const SPEECH_MODEL_FOR_TESTS = IS_E2E ? process.env.MULTITERM_E2E_SPEECH_MODEL : undefined
if (FAKE_MIC_WAV) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
  app.commandLine.appendSwitch('use-file-for-fake-audio-capture', FAKE_MIC_WAV)
}

/** 지휘 채팅에 쓸 Claude 실행 파일 */
function findClaude(): ClaudeLaunch | null {
  if (FAKE_CLAUDE_SCRIPT) return { file: process.execPath, prefixArgs: [FAKE_CLAUDE_SCRIPT], env: { ELECTRON_RUN_AS_NODE: '1' } }
  // 자동 테스트는 실제 Claude를 절대 켜지 않는다.
  if (IS_E2E) return null
  const exe = findClaudeExecutable()
  return exe ? { file: exe, prefixArgs: [] } : null
}

// 화면이 요청할 수 있는 권한 (마이크는 아래에서 소리만 따로 허락, 나머지 카메라·위치 등은 모두 거절)
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write'])

/** 처음 켰을 때 쓸 언어. 자동 테스트는 컴퓨터에 따라 달라지지 않게 정해 둔다. */
function findSystemLanguage(): Language {
  if (!IS_E2E) return languageOf(app.getPreferredSystemLanguages())
  return process.env.MULTITERM_E2E_LANGUAGE === 'en' ? 'en' : 'ko'
}

const titleBarOf = (theme: Theme): TitleBarOverlayOptions => ({
  color: WINDOW_COLORS[theme].titleBar,
  symbolColor: WINDOW_COLORS[theme].symbol,
  height: TITLEBAR_HEIGHT
})

/** 설정에서 테마를 바꾸면, 메인이 그리는 창 단추 자리와 바탕도 바로 맞춘다. */
function applyWindowTheme(theme: Theme): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue
    win.setBackgroundColor(WINDOW_COLORS[theme].background)
    if (!IS_MAC) win.setTitleBarOverlay(titleBarOf(theme)) // 맥에는 없는 기능이다
  }
}

/** 막은 주소를 알릴 때 보낼 최대 길이 */
const MAX_BLOCKED_URL = 300

function createWindow(theme: Theme): BrowserWindow {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    show: false,
    title: 'Grizz',
    // 설치판은 실행 파일에 아이콘이 들어 있다. 개발 중에만 창 아이콘을 따로 준다.
    ...(app.isPackaged ? {} : { icon: join(__dirname, '../../build/icon.png') }),
    backgroundColor: WINDOW_COLORS[theme].background,
    autoHideMenuBar: true,
    // 제목줄을 따로 두지 않고 앱의 위 막대와 합친다. 최소화·최대화·닫기는 Windows가 오른쪽 위에 그린다.
    // (화면 쪽은 오른쪽 위 창 버튼 자리를 비워 둔다: styles.css의 --winctl-width)
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOf(theme),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.once('ready-to-show', () => win.show())
  if (IS_MAC) keepRunningOnClose(app, win)

  // 새 창 열기는 막고, 웹 주소는 기본 브라우저로 연다.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // 앱 화면이 다른 페이지로 넘어가지 않게 막는다.
  win.webContents.on('will-navigate', (event, url) => {
    // 같은 주소로 다시 가는 것도 막는다: 화면이 새로 불러와지면 돌던 터미널이 모두 꺼진다. (개발 중의 자동 새로 고침만 예외)
    if (app.isPackaged || !process.env.ELECTRON_RENDERER_URL || url !== win.webContents.getURL()) event.preventDefault()
  })
  // 파일 보기 안의 웹 페이지는 자기 파일들 사이로만 옮겨 다닌다. (링크를 눌러 다른 사이트가 앱 안에 열리지 않게)
  win.webContents.on('will-frame-navigate', (event) => {
    if (event.isMainFrame || event.url.startsWith(`${FILE_SCHEME}:`)) return
    event.preventDefault()
    // 막힌 자리에는 빈 오류 화면이 남는다: 화면이 문서를 다시 띄우고 까닭을 알린다
    win.webContents.send(IPC.previewBlocked, event.url.slice(0, MAX_BLOCKED_URL))
  })
  // 파일 보기 안의 웹 페이지에 초점이 있으면 키가 앱 화면으로 가지 않는다. Esc와 앱 단축키가 될 수 있는 키만 화면에도 알린다.
  win.webContents.on('before-input-event', (_event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat || !win.webContents.focusedFrame?.parent) return
    // ⌘·Ctrl만 누른 것은 알리지 않는다: 뗀 것은 알릴 길이 없어 왼쪽 목록의 번호가 켜진 채 남는다
    if (input.key === 'Meta' || input.key === 'Control') return
    if (input.key !== 'Escape' && !input.control && !input.meta && !/^F\d+$/.test(input.key)) return
    const key: PreviewKey = { key: input.key, code: input.code, ctrlKey: input.control, shiftKey: input.shift, altKey: input.alt, metaKey: input.meta }
    win.webContents.send(IPC.previewKey, key)
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (!app.isPackaged && devUrl) {
    const url = new URL(devUrl)
    url.searchParams.set('lang', getLanguage())
    url.searchParams.set('theme', theme)
    void win.loadURL(url.href)
  } else {
    // 자동 테스트로 실행했을 때만 화면에 테스트 표시를 넘긴다.
    // lang·theme: 첫 그림부터 맞는 언어와 색으로 나오게 한다.
    const query: Record<string, string> = {
      lang: getLanguage(),
      theme,
      ...(IS_E2E ? { e2e: '1', renderer: process.env.MULTITERM_RENDERER === 'dom' ? 'dom' : 'webgl' } : {})
    }
    void win.loadFile(join(__dirname, '../renderer/index.html'), { query })
  }
  return win
}

const CAN_SELF_UPDATE = app.isPackaged && !IS_STORE && canSelfUpdate(IS_MAC, process.resourcesPath)
/** 켠 뒤 이만큼 지나서 새 버전을 처음 확인한다 (켜지는 동안 방해하지 않게) */
const FIRST_UPDATE_CHECK_MS = 10_000

/** 자동 시험에서만: 이 번호의 새 버전이 있는 것처럼 (실제로 받거나 설치하지 않는다) */
const UPDATE_FOR_TESTS = IS_E2E ? process.env.MULTITERM_E2E_UPDATE : undefined

function createUpdateManager(): UpdateManager {
  const testUpdater: Updater | null = UPDATE_FOR_TESTS
    ? { check: async () => UPDATE_FOR_TESTS, download: async () => {}, isDownloaded: () => true, install: () => app.quit() }
    : null
  const updates = new UpdateManager({
    version: app.getVersion(),
    updater: CAN_SELF_UPDATE ? createGithubUpdater() : app.isPackaged || IS_STORE ? null : testUpdater,
    onChange: broadcastUpdate,
    quit: () => app.quit()
  })
  registerUpdateIpc(updates)
  if (CAN_SELF_UPDATE) {
    setTimeout(() => {
      updates.checkIfDue()
      app.on('browser-window-focus', () => updates.checkIfDue())
    }, FIRST_UPDATE_CHECK_MS)
  }
  return updates
}

/**
 * 컴퓨터 이름이 든 file 주소(file://서버/...)는 모두 막는다. 문서에 숨긴 그림 주소 하나로 남의 서버(네트워크 폴더)에 접속하면
 * Windows 로그인 정보가 함께 나갈 수 있다. (설치판의 화면은 file:// 이라 //서버/그림 이 이 주소가 된다)
 */
function blockNetworkFolders(): void {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    // 읽을 수 없는 모양의 주소도 막는다 (Chromium은 받아들여도 URL로는 읽지 못할 수 있다)
    callback({ cancel: details.url.startsWith('file:') && URL.parse(details.url)?.hostname !== '' })
  })
}

function restrictPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    // 음성 받아쓰기(F2): 앱 화면 본체가 마이크 소리만 달라고 할 때만 허락한다. (카메라는 늘 거절)
    if (permission === 'media') {
      const types = 'mediaTypes' in details ? (details.mediaTypes ?? []) : []
      const isAllowed = details.isMainFrame && types.length > 0 && types.every((type) => type === 'audio')
      if (!isAllowed || !IS_MAC || IS_E2E) return callback(isAllowed)
      // 맥은 앱마다 사용자의 허락이 있어야 한다: 처음 한 번 맥이 묻는다
      void systemPreferences.askForMediaAccess('microphone').then(callback, () => callback(false))
      return
    }
    callback(ALLOWED_PERMISSIONS.has(permission))
  })
  session.defaultSession.setPermissionCheckHandler((_contents, permission, _origin, details) =>
    permission === 'media' ? details.isMainFrame && details.mediaType === 'audio' : ALLOWED_PERMISSIONS.has(permission)
  )
}

/** 탭에서 `mterm`이라고 치면 실행될 파일을 만든다. 실패하면 통로 없이 동작한다. */
async function prepareControl(
  tokens: ControlTokens,
  pipePath: string,
  mailboxes: ControlMailboxes,
  grantFor: PtyControl['grantFor']
): Promise<PtyControl | null> {
  try {
    const binDir = await installCli(join(app.getPath('userData'), 'bin'), {
      executable: process.execPath,
      script: join(__dirname, 'mt.js')
    })
    return { tokens, pipePath, binDir, mailboxes, grantFor }
  } catch {
    return null
  }
}

/** 창을 숨긴 채로도 보이게 창에 붙이지 않고 묻는다 */
async function askQuit({ message, detail, buttons }: QuitQuestion): Promise<boolean> {
  const { response } = await dialog.showMessageBox({ type: 'warning', message, detail, buttons, defaultId: 0, cancelId: 0 })
  return response === 1
}

/** 저장 파일을 읽을 때 문제가 있었으면 창이 뜬 뒤 알려 준다. */
function showLoadWarning(win: BrowserWindow, warning: string | null): void {
  if (!warning) return
  win.once('ready-to-show', () => {
    void dialog.showMessageBox(win, { type: 'warning', title: 'Grizz', message: warning, buttons: [t('확인')] })
  })
}

registerPreviewSchemes()

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
  })

  // Windows 알림에 앱 이름이 제대로 나오도록 앱 식별자를 정한다.
  // Store판의 이름표는 Windows가 정한다 (바꾸면 알림과 작업 표시줄이 다른 앱으로 본다)
  if (!IS_STORE) app.setAppUserModelId('com.grizz.app')

  void app.whenReady().then(async () => {
    // 설치판에서는 새로 고침·개발자 도구 단축키가 들어 있는 기본 메뉴를 없앤다. (맥은 언어를 정한 뒤 맥용 메뉴를 만든다)
    if (app.isPackaged && !IS_MAC) Menu.setApplicationMenu(null)
    restrictPermissions()
    blockNetworkFolders()
    // 저장 파일을 읽다 생긴 안내도 알맞은 언어로 나오게, 언어를 정하는 설정부터 연다. (그 전에는 컴퓨터의 언어)
    const systemLanguage = findSystemLanguage()
    setLanguage(systemLanguage)
    const settings = await SettingsStore.open(join(app.getPath('userData'), 'settings.json'), undefined, systemLanguage)
    setLanguage(settings.get().language)
    // 터미널과 채팅 담당이 준비되기 전에는 일하는 AI가 없다. (아래에서 연결)
    let countWorking = (): number => 0
    const quit = createQuit(() => countWorking(), askQuit, () => app.quit())
    const showMenu = (): void => showMacMenu(() => void quit())
    showMenu()
    const store = await WorkspaceStore.open(join(app.getPath('userData'), 'workspace.json'))
    void useUserPath()
    const shellEnv = createSystemShellEnvironment()
    // 탭 안의 `mterm` 명령이 접속할 통로. 실패해도 앱은 그대로 쓸 수 있다.
    const tokens = new ControlTokens()
    let runningTabIds: () => ReadonlySet<string> = () => new Set()
    // 지휘 담당: 작업판은 사용자 데이터 폴더에 저장한다. (탭을 닫는 기능은 아래에서 연결)
    let killTabLater: (tabId: string) => void = () => {}
    let stopTabLater: (tabId: string) => Promise<void> = async () => {}
    // 사용자가 연 탭에 글을 넣기 전 확인: 터미널 담당이 준비되기 전에는 맡기지 않는다. (아래에서 연결)
    let checkHandover: PtyIpc['checkHandover'] = async () => ({ ok: false, error: 'Grizz is still starting; try again' })
    let recheckAgent: PtyIpc['recheckAgent'] = async () => {}
    // 지휘자를 채팅으로 보고 있으면 채팅에, 아니면 그 탭의 터미널에 알린다. (채팅 담당은 아래에서 연결)
    let isChatRunning: (tabId: string) => boolean = () => false
    let wakeChat: ChatHub['wake'] = () => 'unavailable'
    const tabBridge = createTabBridge()
    // 격리 일꾼의 git 별도 작업 폴더: 프로젝트 밖(사용자 데이터 폴더)에 둔다.
    const worktreesRoot = join(app.getPath('userData'), 'worktrees')
    // 확인 막대: 일꾼 허용과 보조 터미널 명령 실행 확인을 같은 막대로 묻는다.
    const askApproval = createApprovalPrompt()
    // 그 지휘의 Orchestrator에 자동 수락을 켜 두었으면 막대에 띄우지 않고 수락한 뒤, 대화에 한 줄 남긴다. (채팅 담당은 아래에서 연결)
    let noteAutoAccepted: ChatHub['noteAutoAccepted'] = () => {}
    // 자동 수락에서, 대화를 시작한 뒤 바뀐 스크립트를 실행할 때만 묻는다.
    const scripts = new ScriptGuard({ dir: join(app.getPath('userData'), 'script-baselines') })
    // 프로젝트 목록을 읽지 못한 실행에서는 지우지 않는다: 목록이 비어 보일 뿐 대화는 남아 있다
    if (!store.isReadOnly) await scripts.prune(store.get().tabs.flatMap((tab) => tab.runId ?? []))
    const scriptApproval = new ScriptApproval({ scripts, prompter: askApproval, workspace: () => store.get() })
    /** 지휘 탭마다 그 지휘 (탭을 닫으면 그 지휘의 기준을 지운다. 이번에 켜지 않은 탭도) */
    const runOfTab = new Map(store.get().tabs.flatMap((tab): [string, string][] => (tab.role === 'orchestrator' && tab.runId ? [[tab.id, tab.runId]] : [])))
    const beginScripts = async (tabId: string): Promise<void> => {
      const { tabs, projects } = store.get()
      const tab = tabs.find((candidate) => candidate.id === tabId && candidate.role === 'orchestrator')
      const project = projects.find((candidate) => candidate.id === tab?.projectId)
      if (!tab?.runId || !project) return
      runOfTab.set(tabId, tab.runId)
      await scripts.begin(tab.runId, project.path)
      if (autoAcceptOf(store.get(), tabId) === 'auto') void scripts.capture(tab.runId)
    }
    const askOrAccept = async (request: ApprovalRequest, runId?: string): Promise<ApprovalOutcome> => {
      const tab = store.get().tabs.find((candidate) => candidate.role === 'orchestrator' && candidate.runId === runId)
      const project = store.get().projects.find((candidate) => candidate.id === tab?.projectId)
      const mode = autoAcceptOf(store.get(), tab?.id)
      if (!tab?.runId || !project || !acceptsPrompt(mode, request, project.path)) {
        const answer = await askApproval.ask(request, runId)
        return answer === 'approved-always' ? 'approved' : answer
      }
      const asked = mode === 'auto' && request.kind === 'command' ? await scriptApproval.confirm(tab.runId, request, project.path) : null
      if (asked) return asked.outcome
      noteAutoAccepted(tab.id, acceptedSummary(request))
      return 'approved'
    }
    const orchestrator = await Orchestrator.open({
      store,
      workerSettings: () => settings.get(),
      orchestratorAgent: () => settings.get().orchestratorAgent,
      runsDir: join(app.getPath('userData'), 'orchestration'),
      broadcast: broadcastWorkspace,
      killTab: (tabId) => killTabLater(tabId),
      stopTab: (tabId) => stopTabLater(tabId),
      tabs: tabBridge,
      wakeOrchestrator: async (tabId, text) => (isChatRunning(tabId) ? wakeChat(tabId, text) : tabBridge.wake(tabId, text)),
      checkHandover: (tabId) => checkHandover(tabId),
      onTabReleased: (tabId) => void recheckAgent(tabId),
      askWorkerApproval: async (request, runId) => (await askOrAccept({ kind: 'worker', ...request }, runId)) === 'approved',
      askCommandApproval: (request, runId) => askOrAccept({ kind: 'command', ...request }, runId),
      askLimitApproval: (request, runId) => askOrAccept({ kind: 'limit', ...request }, runId),
      askRelayApproval: (request, runId) => askOrAccept({ kind: 'relay', ...request }, runId),
      // 앱 시험은 이 컴퓨터에 무엇이 설치되어 있는지와 상관없이 같아야 한다
      isAgentInstalled: IS_E2E ? undefined : (agent) => (agent !== 'agy' || IS_AGY_ROLE_READY) && isAgentInstalled(agent),
      cancelApprovals: (runId) => askApproval.cancelGroup(runId),
      defaultShell: () => settings.get().defaultShell,
      publishRuns,
      worktreesRoot,
      // 앱 시험에서는 진짜 agy를 부르지 않는다
      readAgyModels: !app.isPackaged && process.env.MULTITERM_E2E === '1' || !IS_AGY_ROLE_READY ? undefined : createAgyModelReader(),
      runHidden: createHiddenRunner(shellEnv)
    })
    registerOrchestrationIpc(orchestrator)
    // 지난번에 사용 중이라 못 지운 격리 작업 폴더가 있으면 정리한다. (기다리지 않고 뒤에서)
    void orchestrator.cleanupLeftoverWorktrees().catch(() => {})
    const workingTabs = new WorkingTabs()
    registerTabStateIpc((tabId, signal) => {
      workingTabs.note(tabId, signal)
      // 지휘 담당은 Orchestrator와 Workers의 탭만 지켜본다
      const role = store.get().tabs.find((tab) => tab.id === tabId)?.role
      if (role === 'worker' || role === 'orchestrator') orchestrator.tabSignal(tabId, signal)
    })
    // 사용자가 연 탭을 지휘자에게 맡긴 동안에만, 그 탭의 (보통 탭) 토큰을 일꾼 역할로 다시 정한다.
    tokens.setResolver((issued) => {
      const tab = store.get().tabs.find((candidate) => candidate.id === issued.tabId)
      return tab?.isAdopted ? orchestrator.grantFor(tab) : issued
    })
    const answer = createControlAnswerer(tokens, () => ({
      workspace: store.get(),
      runningTabIds: runningTabIds(),
      appVersion: app.getVersion(),
      orchestration: orchestrator,
      checkHook: (grant, args, caller) => scriptApproval.answerHook(grant, args, caller)
    }))
    const mailboxes = new ControlMailboxes(answer, new MailboxVerifier(tokens))
    const controlServer = await openControlServer(answer).catch(() => null)
    const control = controlServer ? await prepareControl(tokens, controlServer.pipePath, mailboxes, (tab) => orchestrator.grantFor(tab)) : null
    // 터미널을 켜기 직전에 같은 탭의 채팅을 끈다. (채팅 담당은 아래에서 연결)
    let stopChatBeforePty: (tabId: string) => Promise<void> | void = () => {}
    // 터미널로 보는 Claude 지휘자의 셸 명령 확인 hook: 설정 파일을 만들고, 이 컴퓨터에서 제대로 도는지 미리 한 번 확인한다. (뒤에서)
    const orchestratorHook = new OrchestratorHook({
      dir: app.getPath('userData'),
      powershellPath: windowsPowerShellPath(process.env.SystemRoot),
      ...(IS_MAC ? { mac: { executable: process.execPath, script: join(__dirname, 'claudeHook.js') } } : {})
    })
    void orchestratorHook.prepare()
    // Codex 지휘자의 셸 명령 hook: 실행 파일을 만들고 이 컴퓨터에서 제대로 막는지 미리 한 번 확인한다. (뒤에서)
    const codexGuard = createCodexGuard(app.getPath('userData'), __dirname)
    void codexGuard.prepare()
    let watchChatReturn: (tabId: string) => () => boolean = () => () => false
    const ptyIpc = registerPtyIpc(
      store,
      settings,
      shellEnv,
      control,
      (tabId, exit) => orchestrator.tabGone(tabId, 'exited', exit),
      worktreesRoot,
      async (tabId) => {
        await stopChatBeforePty(tabId)
        await beginScripts(tabId)
      },
      (tabId) => isChatRunning(tabId),
      (tabId) => orchestrator.takeHelperLaunch(tabId),
      (role, mode) => orchestratorHook.prepare(role, mode),
      (tab) => orchestrator.workerModelForLaunch(tab),
      (projectPath) => codexGuard.prepare(projectPath),
      (tabId) => watchChatReturn(tabId),
      (state) => broadcastWorkspace(state, []),
      async (role, folder, mode) => {
        const project = await checkAgyProject(folder, homedir())
        return project.ok ? prepareAgySettings(app.getPath('userData'), role, mode) : project
      }
    )
    checkHandover = ptyIpc.checkHandover
    recheckAgent = ptyIpc.recheckAgent
    runningTabIds = ptyIpc.runningTabIds
    const { manager, killTab: killPtyOfTab, isGlobalShellRunning } = ptyIpc
    // 지휘 채팅창: 지휘 탭(Claude)을 대화 방식으로 돌린다. 터미널 탭과 같은 mterm 통로를 준다.
    const chatHub = new ChatHub({
      store,
      findClaude,
      controlFor: (tab, cwd) => ptyIpc.controlLaunch(tab.id, cwd),
      revokeToken: ptyIpc.revokeToken,
      buildEnv: buildShellEnv,
      systemPrompt: (tab) => (tab.runId ? chatOrchestratorPrompt(tab.runId) : undefined),
      beforeStart: async (tabId) => {
        await ptyIpc.killTabAndWait(tabId)
        await beginScripts(tabId)
      },
      scripts,
      broadcast: broadcastChat,
      loadTranscript,
      onSettled: (tabId) => orchestrator.orchestratorSettled(tabId),
      onHeld: (tabId, isHeld) => orchestrator.orchestratorHeld(tabId, isHeld)
    })
    stopChatBeforePty = (tabId) => chatHub.stopAndWait(tabId)
    isChatRunning = (tabId) => chatHub.isRunning(tabId)
    countWorking = () => workingTabs.count(store.get(), (tabId) => chatHub.isBusy(tabId))
    wakeChat = (tabId, text) => chatHub.wake(tabId, text)
    noteAutoAccepted = (tabId, summary) => chatHub.noteAutoAccepted(tabId, summary)
    watchChatReturn = (tabId) => chatHub.watchReturn(tabId)
    registerChatIpc(chatHub)
    // 탭이 사라지면 셸과 채팅을 모두 끈다.
    const killTab = (tabId: string): void => {
      killPtyOfTab(tabId)
      chatHub.forget(tabId)
      const runId = runOfTab.get(tabId)
      if (runOfTab.delete(tabId) && runId) void scripts.forget(runId)
    }
    killTabLater = killTab
    stopTabLater = ptyIpc.killTabAndWait
    registerWorkspaceIpc({ store, killTab, orchestrator })
    // 언어가 바뀌면 메인이 만들어 보낸 지휘 상황의 글도 새 언어로 다시 보낸다.
    registerSettingsIpc(settings, shellEnv, {
      onLanguageChange: () => {
        publishRuns(orchestrator.runSummaries())
        showMenu()
      },
      onThemeChange: applyWindowTheme
    })
    if (IS_E2E) {
      const shown: string[] = []
      registerNotifyIpc((title, body) => shown.push(`${title} | ${body}`))
      Object.assign(globalThis, { __multitermNotifications: () => shown })
    } else {
      registerNotifyIpc()
    }
    const stats = registerStatsIpc(store, new ContextReader({ codexHome: codexHomeDir(), tabs: () => store.get().tabs }))
    const previews = new PreviewFiles()
    // 문서 보기 부품: 설치판이면 resources 아래, 개발판이면 저장소 안
    servePreviews(
      previews,
      app.isPackaged
        ? { hwp: join(process.resourcesPath, 'rhwp'), pdf: join(process.resourcesPath, 'pdf') }
        : { hwp: join(__dirname, '../../engines/rhwp'), pdf: join(__dirname, '../../node_modules/pdfjs-dist') }
    )
    registerFilesIpc(store, previews)
    // 음성 받아쓰기: 내 컴퓨터에서 도는 엔진. F2를 처음 누를 때 켜고, 5분 안 쓰면 끈다.
    // 지난번에 앱이 갑자기 꺼져 남은 엔진이 있으면 먼저 끈다. (기다리지 않고 뒤에서)
    const speechFiles = speechPaths({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      mainDir: __dirname,
      userDataDir: app.getPath('userData'),
      modelOverride: SPEECH_MODEL_FOR_TESTS
    })
    const speechPidFile = join(app.getPath('userData'), 'speech-engine.pid')
    void stopLeftoverEngine(speechPidFile, speechFiles.exePath).catch(() => false)
    const speech = new WhisperEngine({
      ...speechFiles,
      pidFile: speechPidFile,
      threads: defaultThreads(availableParallelism()),
      language: getLanguage
    })
    // 모델은 처음 쓸 때 내려받는다. (Electron 네트워크를 써서 Windows 프록시 설정을 따른다)
    const speechModel = new ModelDownloader({
      modelPath: speechFiles.modelPath,
      request: ((input, init) => net.fetch(String(input), init)) as typeof fetch,
      onProgress: broadcastModelProgress
    })
    registerSpeechIpc(speech, speechModel, MODEL_BYTES)
    const updates = createUpdateManager()
    quitAfterCleanup(
      app,
      [
        () => speech.close(),
        () => speechModel.cancel(),
        () => chatHub.stopAll(),
        () => stats.stop(),
        () => mailboxes.close(),
        () => orchestrator.close()
      ],
      // 저장(프로젝트 목록·작업판·설정), 실행 중인 mterm exec와 셸 끝내기
      () => [store.flush(), orchestrator.flush(), orchestrator.stopExecs(), settings.flush(), manager.killAll(), chatChildrenEnded(), controlServer?.close() ?? Promise.resolve()],
      () => {
        if (!updates.finishQuit()) app.quit()
        else if (IS_MAC) return MAC_INSTALL_LIMIT_MS
        return undefined
      }
    )
    // Windows 로그오프·종료 때는 before-quit이 오지 않으므로 저장만이라도 바로 한다.
    powerMonitor.on('shutdown', () => void Promise.allSettled([store.flush(), settings.flush()]))
    if (IS_E2E) {
      Object.assign(globalThis, {
        // 프로젝트 탭들의 셸 수 (PowerShell 탭은 따로 센다)
        __multitermPtyCount: () => manager.size - (isGlobalShellRunning() ? 1 : 0),
        __multitermGlobalShellRunning: isGlobalShellRunning
      })
    }
    const loadWarning = [...storeWarnings(storeStart), store.loadWarning, settings.loadWarning].filter(Boolean).join('\n\n') || null
    if (IS_E2E) Object.assign(globalThis, { __multitermLoadWarning: loadWarning })
    showLoadWarning(createWindow(settings.get().theme), loadWarning)
  })

  app.on('window-all-closed', () => app.quit())
}
