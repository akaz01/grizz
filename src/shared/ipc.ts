// 화면(renderer)과 메인(main)이 주고받는 메시지의 이름과 모양을 한곳에서 정의한다.
import type { AutoAcceptMode } from './autoAccept'
import type { ChatApi } from './chat'
import type { AgentKind, AvailableShells, Settings, SettingsPatch } from './settings'
import type { ContextReport } from './context'
import type { SpeechModelProgress, SpeechModelStatus } from './speech'
import type { PreviewInfo } from './previewKind'
import type { GitStatus, SystemStats } from './stats'
import type { UpdateApi } from './update'
import type { TabKind, WorkspaceState } from './workspace'

export const IPC = {
  ptyCreate: 'pty:create',
  ptyWrite: 'pty:write',
  ptyResize: 'pty:resize',
  ptyKill: 'pty:kill',
  ptyAck: 'pty:ack',
  ptyData: 'pty:data',
  ptyExit: 'pty:exit',
  openExternal: 'shell:open-external',
  workspaceGet: 'workspace:get',
  workspaceRun: 'workspace:run',
  workspacePickFolder: 'workspace:pick-folder',
  /** 메인이 탭 목록을 바꿨을 때(지휘자가 일꾼 탭을 열고 닫음) 화면에 알린다. */
  workspaceChanged: 'workspace:changed',
  /** 화면 → 메인: 탭 상태(일하는 중·멈춤·허락 기다림)가 바뀌었다 (지휘: 일꾼 지켜보기) */
  tabState: 'tab:state',
  /** 메인 → 화면: 탭 화면 읽기·글 보내기 부탁 */
  tabRequest: 'tab:request',
  /** 화면 → 메인: 그 부탁의 답 */
  tabReply: 'tab:reply',
  /** 메인 → 화면: 지휘마다 처음 일꾼을 띄울 때 사용자에게 허용을 묻는다 */
  approvalRequest: 'orchestration:approval-request',
  /** 화면 → 메인: 사용자의 답 (허용/거절) */
  approvalReply: 'orchestration:approval-reply',
  /** 메인 → 화면: 답을 기다리다 시간이 다 되어 질문을 거둔다 */
  approvalCancel: 'orchestration:approval-cancel',
  /** 지금 화면에 있어야 하는 확인 질문 (화면을 새로 고친 뒤 다시 받기) */
  approvalCurrent: 'orchestration:approval-current',
  /** 메인 → 화면: 지휘 상황이 바뀌었다 (진행 칩) */
  runsChanged: 'orchestration:runs-changed',
  runsGet: 'orchestration:runs-get',
  /** 화면 → 메인: 사용자가 [모두 멈춤]을 눌렀다 */
  runStopAll: 'orchestration:stop-all',
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  settingsChangeRequest: 'settings:change-request',
  settingsShells: 'settings:shells',
  notifyShow: 'notify:show',
  notifyClicked: 'notify:clicked',
  statsUpdate: 'stats:update',
  gitStatus: 'stats:git-status',
  aiContext: 'stats:ai-context',
  filesList: 'files:list',
  filesView: 'files:view',
  filesFolder: 'files:folder',
  filesChanged: 'files:changed',
  filesPreview: 'files:preview',
  filesExisting: 'files:existing',
  /** 화면 → 메인: 이 프로젝트의 파일이 바뀌는지 지켜봐 달라 (null이면 그만) */
  filesWatch: 'files:watch',
  /** 메인 → 화면: 파일이 바뀌었다 */
  filesTouched: 'files:touched',
  previewKey: 'files:previewKey',
  previewBlocked: 'files:previewBlocked',
  filesReveal: 'files:reveal',
  filesOpen: 'files:open',
  filesSavePastedImage: 'files:save-pasted-image',
  /** 지휘 채팅창 (메인이 Claude를 대화 방식으로 돌린다) */
  chatStart: 'chat:start',
  chatSend: 'chat:send',
  chatDecide: 'chat:decide',
  chatSetModel: 'chat:set-model',
  chatInterrupt: 'chat:interrupt',
  chatStop: 'chat:stop',
  chatHistory: 'chat:history',
  /** 메인 → 화면: 채팅 사건 */
  chatEvent: 'chat:event',
  /** 화면 → 메인: F2를 눌렀다 (말하는 동안 받아쓰기 엔진을 켜 둔다) */
  speechWarm: 'speech:warm',
  /** 화면 → 메인: 녹음(16kHz 16비트)을 글로 바꿔 달라 */
  speechTranscribe: 'speech:transcribe',
  /** 받아쓰기 모델이 있는지·받는 중인지 */
  speechModelStatus: 'speech:model-status',
  /** 받아쓰기 모델 내려받기 시작 (끝나면 결과) */
  speechModelDownload: 'speech:model-download',
  /** 받아쓰기 모델 내려받기 멈추기 */
  speechModelCancel: 'speech:model-cancel',
  /** 메인 → 화면: 내려받기 진행률 (끝나면 null) */
  speechModelProgress: 'speech:model-progress',
  /** 화면 → 메인: Windows 마이크 설정 화면 열기 (마이크가 막혔을 때) */
  speechOpenMicSettings: 'speech:open-mic-settings',
  /** 자동 업데이트: 지금 상태 · 지금 확인 · 받아 둔 버전으로 다시 켜기 · (메인 → 화면) 상태가 바뀌었다 */
  updateGet: 'update:get',
  updateCheck: 'update:check',
  updateInstall: 'update:install',
  updateChanged: 'update:changed'
} as const

export type ShellKind = 'powershell' | 'cmd' | 'gitbash' | 'zsh'

/** 왼쪽 [파일] 목록의 한 줄 */
export interface FolderEntry {
  name: string
  isFolder: boolean
}

export interface FolderList {
  entries: FolderEntry[]
  /** 너무 많아 보내지 않은 수 */
  hidden: number
}

/** 화면이 다시 만들 키 누름 (KeyboardEvent의 같은 이름 칸) */
export interface PreviewKey {
  key: string
  code: string
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
}

/** 지켜보던 프로젝트에서 바뀐 파일들. paths가 null이면 많이 바뀌어 하나하나 알 수 없다 */
export interface FilesTouchedEvent {
  projectId: string
  paths: string[] | null
}

/** 마지막 커밋 뒤로 바뀐 파일 (프로젝트 기준 경로. 통째로 새로 생긴 폴더는 "이름/") */
export type ChangedFiles = Record<string, 'changed' | 'new'>

/** 화면은 탭 번호만 보낸다. 실제 폴더와 명령은 메인이 저장된 정보에서 찾는다. */
/** 프로젝트와 상관없이 늘 쓸 수 있는 PowerShell(맥은 터미널) 창의 번호 (탭 번호와 겹치지 않음) */
export const GLOBAL_SHELL_ID = 'global-powershell'

export interface PtyCreateRequest {
  tabId: string
  cols: number
  rows: number
}

export interface PtyCreated {
  id: string
  pid: number
}

export interface PtyDataEvent {
  id: string
  data: string
}

export interface PtyExitEvent {
  id: string
  exitCode: number
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: string }

/** 화면이 메인에 요청할 수 있는 프로젝트·탭 변경 */
export type WorkspaceCommand =
  | { type: 'addProject'; path: string }
  | { type: 'renameProject'; projectId: string; name: string }
  | { type: 'removeProject'; projectId: string }
  | { type: 'reorderProjects'; projectIds: string[] }
  | { type: 'createTab'; projectId: string; kind: TabKind }
  | { type: 'closeTab'; tabId: string }
  | { type: 'renameTab'; tabId: string; title: string }
  | { type: 'reorderTabs'; projectId: string; tabIds: string[] }
  | { type: 'setActive'; projectId: string; tabId: string | null }
  /** 이 프로젝트의 지휘자 탭을 연다 (이미 있으면 그 탭으로) */
  | { type: 'startOrchestrator'; projectId: string }
  /** 이 지휘자 탭의 요청을 어디까지 묻지 않고 수락할지 */
  /** isKept: 모두 자동 수락을 앱을 다시 켜도 유지 */
  | { type: 'setAutoAccept'; tabId: string; mode: AutoAcceptMode; isKept?: boolean }

/** 화면이 알려 주는 탭 상태 */
export interface TabStateReport {
  tabId: string
  isRunning: boolean
  activity: 'busy' | 'quiet'
  isAwaitingApproval: boolean
  /** held: 사용자가 글을 쓰는 중이거나 멈춰 두었다 · sent: 새로 시켰다 · null: 켠 뒤 아직 아무것도 하지 않았다 */
  userTurn: 'held' | 'sent' | null
}

/** 메인 → 화면 부탁 (지휘자가 일꾼 화면을 보거나 일꾼에게 글을 보낼 때) */
export interface TabRequest {
  requestId: string
  /** interrupt: 지금 하던 응답만 멈춘다 (Esc 한 번. 사용자가 맡긴 탭의 작업을 멈출 때) · wake: 쉬고 있는 지휘자에게 소식이 있다고 알린다 */
  kind: 'peek' | 'send' | 'interrupt' | 'wake'
  tabId: string
  /** peek: 읽을 마지막 줄 수 */
  lines?: number
  /** send·wake: 보낼 글 */
  text?: string
}

/** 진행 칩에 보여 줄 작업 하나 */
export interface RunTaskSummary {
  id: string
  title: string
  status: 'waiting' | 'running' | 'done' | 'failed' | 'stopped'
  summary: string | null
  reason: string | null
  workerTabId: string | null
  /** 격리 작업의 합치기 상태 (none: 격리 아님, pending: 합치기 전, merged: 합침, kept: 브랜치만 남김) */
  mergeState: 'none' | 'pending' | 'merged' | 'kept'
  /** 일꾼 모델 배정 한 줄 (예: 'Claude Sonnet', 'Codex gpt-6.2-astra · high'). 사용자가 맡긴 탭이면 null */
  model: string | null
  /** 일꾼이 사용자의 허락을 기다리는 중 */
  isAwaitingUser: boolean
}

/** 전문가형 "바뀐 줄 보기": 한 파일의 마지막 커밋과 비교한 바뀐 줄과 내용 */
export interface FileView {
  /** 프로젝트 안의 상대 경로 (/ 구분) */
  path: string
  /** git diff (바뀐 곳이 없거나 git이 아니면 null) */
  diff: string | null
  /** 파일 내용 (너무 크거나 글이 아니거나 지워졌으면 null) */
  content: string | null
  /** git이 아직 모르는 새 파일 */
  isNew: boolean
  isTooLarge: boolean
  isBinary: boolean
  isDeleted: boolean
}

/** 진행 칩에 보여 줄 지휘 하나 */
export interface RunSummary {
  runId: string
  projectId: string
  status: 'active' | 'paused' | 'finished'
  orchestratorTabId: string | null
  /** Orchestrator가 곧 이어서 볼 소식이 있는지 (있으면 "끝났어요" 알림을 그 답 뒤로 미룬다) */
  hasNews: boolean
  tasks: RunTaskSummary[]
  /** Orchestrator가 연 보조 터미널 (번호·이름·상태) */
  terms: RunTermSummary[]
}

/** 진행 칩에 보여 줄 보조 터미널 하나 */
export interface RunTermSummary {
  /** 번호 (X1, X2, ...) */
  term: string
  /** 탭 이름 (예: 'X1 dev') */
  title: string
  /** running: 명령이 도는 중, exited: 끝남 */
  state: 'running' | 'exited'
  tabId: string
}

/** 허용 창의 git 경고 목록에서 "검사를 끝내지 못했다"를 뜻하는 이름 ("위험 없음"과 구분되게) */
export const GIT_RISK_NOT_INSPECTED = '검사하지 못했어요'

/** 처음 일꾼을 띄울 때 사용자에게 묻는 내용 */
export interface WorkerApprovalPrompt {
  kind: 'worker'
  requestId: string
  projectName: string
  taskId: string
  taskTitle: string
  agent: AgentKind
  /** 새 일꾼의 모델 배정 한 줄 (예: 'Claude Sonnet'). 맡기는 탭이면 없음 */
  model?: string
  /** 있으면: 새 일꾼을 띄우는 게 아니라 사용자가 열어 둔 이 탭에 작업을 맡기려는 것 */
  tabTitle?: string
  /** 있으면: 이 프로젝트의 git에 명령을 실행하는 설정이 있다 (예: ['훅 2개', 'filter']) */
  gitRisks?: string[]
}

/** Orchestrator가 터미널에서 명령을 실행하려 할 때 사용자에게 묻는 내용 (매번 묻는다) */
export interface CommandApprovalPrompt {
  kind: 'command'
  requestId: string
  projectName: string
  /** 실행할 명령 원문 전체 (자르지 않는다) */
  command: string
  /** 실행 폴더 전체 경로 */
  cwd: string
  /** 명령을 실행할 셸 (확인할 때 정한 설정의 기본 터미널) */
  shell: ShellKind
  /** Orchestrator가 적은 이유 (없으면 빈 칸) */
  why: string
  /** 있으면: 이 보조 터미널(예: 'X1 dev')의 셸을 끄고 이 명령을 다시 실행하려는 것 */
  restartOf?: string
  /** 있으면: `mterm exec` — 창 없이 한 번 실행하고 결과를 Orchestrator에게 돌려준다 (최대 실행 시간, 초) */
  exec?: { timeoutSeconds: number }
  /** 있으면: 자동 수락인데도 묻는 까닭 (대화를 시작한 뒤 바뀐 스크립트). "이 대화 동안 허용"도 고를 수 있다 */
  concern?: string
}

/** 확인 막대의 답: 허용·거절, 또는 "이 대화 동안 허용"(까닭이 있는 명령만) */
export type ApprovalReply = boolean | 'always'

/** Orchestrator가 동시에 일하는 일꾼 수를 기본(5명)보다 늘리려 할 때 사용자에게 묻는 내용 */
export interface LimitApprovalPrompt {
  kind: 'limit'
  requestId: string
  projectName: string
  /** 늘리려는 한도 (6~10) */
  max: number
  /** 지금 한도 */
  current: number
  /** Orchestrator가 적은 이유 */
  why: string
}

/** 사용량 한도에 걸린 작업을 다른 AI가 이어받으려 할 때 사용자에게 묻는 내용 (지휘마다 처음 한 번) */
export interface RelayApprovalPrompt {
  kind: 'relay'
  requestId: string
  projectName: string
  taskId: string
  taskTitle: string
  from: AgentKind
  to: AgentKind
}

/** 확인 막대에 띄우는 질문: 종류(kind)로 구분한다 */
export type ApprovalPrompt = WorkerApprovalPrompt | CommandApprovalPrompt | LimitApprovalPrompt | RelayApprovalPrompt

/** wake의 답: 지금 일하는 중이라 넣지 않았다 (마치면 다시 부탁한다). 그 밖의 오류는 넣을 수 없는 상태 */
export const TAB_BUSY = 'busy'

export type TabReply =
  | { requestId: string; ok: true; lines?: string[] }
  | { requestId: string; ok: false; error: string }

/** 화면 아래에 띄우는, 닫을 수 있는 한 줄. warn: 사용자가 할 일이 있다 · info: 알려만 준다 */
export interface WorkspaceNotice {
  tone: 'info' | 'warn'
  text: string
}

/** 메인이 탭 목록을 바꿨다는 알림. startTabIds의 탭은 화면이 바로(보이지 않아도) 셸을 켠다. */
export interface WorkspaceChangedEvent {
  state: WorkspaceState
  startTabIds: string[]
  /** 함께 알릴 한 줄 (없으면 화면의 안내는 그대로) */
  notice?: WorkspaceNotice
}

/** preload가 화면에 열어 주는 기능 목록 */
export interface MultitermApi {
  /** 지휘 채팅창 */
  chat: ChatApi
  workspace: {
    get(): Promise<WorkspaceState>
    run(command: WorkspaceCommand): Promise<Result<WorkspaceState>>
    /** 폴더 선택 창을 띄워 프로젝트를 추가한다. 취소하면 상태가 그대로 돌아온다. */
    pickFolder(): Promise<Result<WorkspaceState>>
    onChanged(listener: (event: WorkspaceChangedEvent) => void): () => void
  }
  files: {
    /** 끌어다 놓은 파일·폴더의 실제 경로 */
    pathForFile(file: File): string
    /** 전문가형: 프로젝트 안의 파일 목록 (상대 경로) */
    list(projectId: string): Promise<string[]>
    /** 폴더 하나의 내용 (빈 글은 프로젝트 폴더) */
    folder(projectId: string, path: string): Promise<Result<FolderList>>
    /** 가운데 화면이 파일을 읽어 갈 주소 (page: 옆 파일도 쓰는 웹 페이지·마크다운, live-page: 스크립트와 인터넷까지 켠 웹 페이지) */
    preview(projectId: string, path: string, scope: 'file' | 'page' | 'live-page'): Promise<Result<PreviewInfo>>
    /** 파일이 바뀌는지 지켜볼 프로젝트 (한 번에 하나, null이면 그만) */
    watch(projectId: string | null): void
    onTouched(listener: (event: FilesTouchedEvent) => void): () => void
    /** 웹 페이지 미리보기 안에 초점이 있을 때 누른 키 가운데 앱이 쓸 수 있는 것 (그 안의 키는 앱 화면으로 오지 않는다) */
    onPreviewKey(listener: (key: PreviewKey) => void): () => void
    /** 웹 페이지 미리보기 안에서 바깥 주소로 가려는 것을 막았다 */
    onPreviewBlocked(listener: (url: string) => void): () => void
    /** 마지막 커밋 뒤로 바뀐 파일 */
    changed(projectId: string): Promise<ChangedFiles>
    /** 한 파일의 바뀐 줄·내용 */
    view(projectId: string, path: string): Promise<Result<FileView>>
    /** 이 중에서 프로젝트 안에 정말 있는 파일만 (터미널에 나온 파일 이름을 누를 수 있게) */
    existing(projectId: string, paths: string[]): Promise<string[]>
    /** 탐색기에서 그 파일을 골라 보여 준다 (실행하지 않는다) */
    reveal(projectId: string, path: string): void
    /** 그 파일을 원래 프로그램으로 연다 (문서·그림·영상 등만: canOpenOutside) */
    open(projectId: string, path: string): Promise<Result<null>>
    /** 붙여넣은 그림을 프로젝트 안에 저장하고 프로젝트 기준 경로를 돌려준다 */
    savePastedImage(projectId: string, bytes: Uint8Array): Promise<Result<string>>
  }
  shell: {
    /** http/https 주소만 기본 브라우저로 연다. */
    openExternal(url: string): void
  }
  settings: {
    get(): Promise<Settings>
    /** 바꿀 항목만 보낸다. 메인이 검사한 뒤 바뀐 전체 설정을 돌려준다. */
    update(patch: SettingsPatch): Promise<Result<Settings>>
    /** 자주 쓰는 부탁 하나를 저장하거나 지운다. */
    changeRequest(action: 'save' | 'remove', text: string): Promise<Result<Settings>>
    /** 이 컴퓨터에서 고를 수 있는 셸 */
    availableShells(): Promise<AvailableShells>
  }
  notifications: {
    /** Windows 알림을 띄운다. 누르면 창이 앞으로 오고, onClick으로 그 탭 번호가 온다. (tabId가 null이면 창만) */
    show(payload: { tabId: string | null; title: string; body: string }): void
    onClick(listener: (tabId: string) => void): () => void
  }
  stats: {
    /** 2초마다 오는 CPU·RAM 사용량을 받는다. 돌려준 함수를 부르면 그만 받는다. */
    onUpdate(listener: (stats: SystemStats) => void): () => void
    /** 프로젝트 폴더의 git 브랜치·변경 수 (경로는 메인이 프로젝트 번호로 찾는다) */
    gitStatus(projectId: string): Promise<GitStatus>
    /** 탭마다 AI가 기억하고 있는 양 (물을 때만 읽는다) */
    aiContext(): Promise<ContextReport>
  }
  pty: {
    create(request: PtyCreateRequest): Promise<Result<PtyCreated>>
    write(id: string, data: string): void
    resize(id: string, cols: number, rows: number): void
    kill(id: string): void
    /** 화면이 출력을 이만큼 처리했다고 알린다. (출력 흐름 조절용) */
    ack(id: string, chars: number): void
    onData(listener: (event: PtyDataEvent) => void): () => void
    onExit(listener: (event: PtyExitEvent) => void): () => void
  }
  tabs: {
    /** 탭 상태가 바뀌면 메인에 알린다. (지휘: 일꾼 지켜보기) */
    reportState(report: TabStateReport): void
    /** 메인의 부탁(화면 읽기·글 보내기)을 받는다. */
    onRequest(listener: (request: TabRequest) => void): () => void
    reply(reply: TabReply): void
  }
  orchestration: {
    /** 사용자에게 물을 내용(일꾼 허용·명령 실행)을 받는다. 받는 쪽에서 모양을 검사한다. (parseApprovalPrompt) */
    onApprovalRequest(listener: (prompt: unknown) => void): () => void
    /** 시간이 다 되어 거둔 질문의 번호 */
    onApprovalCancel(listener: (requestId: string) => void): () => void
    /** 지금 화면에 있어야 하는 질문 (없으면 null). 받는 쪽에서 모양을 검사한다 */
    getCurrentApproval(): Promise<unknown>
    /** 지휘 상황 (진행 칩) */
    getRuns(): Promise<RunSummary[]>
    onRunsChanged(listener: (runs: RunSummary[]) => void): () => void
    /** [모두 멈춤]: 그 지휘의 일하는 일꾼을 모두 멈추고 탭을 닫는다. */
    stopAll(runId: string): Promise<Result<null>>
    replyApproval(requestId: string, reply: ApprovalReply): void
  }
  /** 자동 업데이트 */
  updates: UpdateApi
  speech: {
    /** 받아쓰기 엔진을 미리 켠다 (처음 한 번 모델을 메모리에 올린다) */
    warm(): Promise<Result<null>>
    /** 녹음(16kHz 한 채널 16비트)을 글로 바꾼다. 말소리가 없으면 빈 글. */
    transcribe(samples: Int16Array): Promise<Result<string>>
    /** 받아쓰기 모델이 있는지·받는 중인지 */
    modelStatus(): Promise<SpeechModelStatus>
    /** 받아쓰기 모델을 내려받는다 (약 574MB, 끊겼으면 이어서). 다 받고 확인까지 끝나면 ok */
    downloadModel(): Promise<Result<null>>
    /** 내려받기를 멈춘다 (받은 데까지는 남는다) */
    cancelModelDownload(): void
    /** 내려받기 진행률을 받는다 (끝나면 null). 돌려준 함수를 부르면 그만 받는다. */
    onModelProgress(listener: (progress: SpeechModelProgress | null) => void): () => void
    /** Windows 설정의 마이크 화면을 연다 (마이크가 막혔을 때 켜러 가게) */
    openMicSettings(): void
  }
}
