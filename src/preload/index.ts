// 화면이 쓸 수 있는 기능만 골라서 열어 준다. (화면은 Node.js에 직접 접근할 수 없다)
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import {
  IPC,
  type FilesTouchedEvent,
  type MultitermApi,
  type PreviewKey,
  type PtyDataEvent,
  type PtyExitEvent,
  type RunSummary,
  type TabRequest,
  type WorkspaceChangedEvent
} from '../shared/ipc'
import type { ChatEventMessage } from '../shared/chat'
import type { SpeechModelProgress } from '../shared/speech'
import type { SystemStats } from '../shared/stats'
import type { UpdateState } from '../shared/update'

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

const api: MultitermApi = {
  chat: {
    start: (tabId, model) => ipcRenderer.invoke(IPC.chatStart, tabId, model),
    send: (tabId, text) => ipcRenderer.invoke(IPC.chatSend, tabId, text),
    decide: (tabId, requestId, decision) => ipcRenderer.send(IPC.chatDecide, tabId, requestId, decision),
    setModel: (tabId, model) => ipcRenderer.invoke(IPC.chatSetModel, tabId, model),
    interrupt: (tabId) => ipcRenderer.send(IPC.chatInterrupt, tabId),
    stop: (tabId) => ipcRenderer.send(IPC.chatStop, tabId),
    history: (tabId) => ipcRenderer.invoke(IPC.chatHistory, tabId),
    onEvent: (listener) => subscribe<ChatEventMessage>(IPC.chatEvent, listener)
  },
  workspace: {
    get: () => ipcRenderer.invoke(IPC.workspaceGet),
    run: (command) => ipcRenderer.invoke(IPC.workspaceRun, command),
    pickFolder: () => ipcRenderer.invoke(IPC.workspacePickFolder),
    onChanged: (listener) => subscribe<WorkspaceChangedEvent>(IPC.workspaceChanged, listener)
  },
  files: {
    pathForFile: (file) => webUtils.getPathForFile(file),
    list: (projectId) => ipcRenderer.invoke(IPC.filesList, projectId),
    view: (projectId, path) => ipcRenderer.invoke(IPC.filesView, projectId, path),
    folder: (projectId, path) => ipcRenderer.invoke(IPC.filesFolder, projectId, path),
    preview: (projectId, path, scope) => ipcRenderer.invoke(IPC.filesPreview, projectId, path, scope),
    watch: (projectId) => ipcRenderer.send(IPC.filesWatch, projectId),
    onTouched: (listener) => subscribe<FilesTouchedEvent>(IPC.filesTouched, listener),
    onPreviewKey: (listener) => subscribe<PreviewKey>(IPC.previewKey, listener),
    onPreviewBlocked: (listener) => subscribe<string>(IPC.previewBlocked, listener),
    changed: (projectId) => ipcRenderer.invoke(IPC.filesChanged, projectId),
    existing: (projectId, paths) => ipcRenderer.invoke(IPC.filesExisting, projectId, paths),
    reveal: (projectId, path) => ipcRenderer.send(IPC.filesReveal, projectId, path),
    open: (projectId, path) => ipcRenderer.invoke(IPC.filesOpen, projectId, path),
    savePastedImage: (projectId, bytes) => ipcRenderer.invoke(IPC.filesSavePastedImage, projectId, bytes)
  },
  shell: {
    openExternal: (url) => ipcRenderer.send(IPC.openExternal, url)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    update: (patch) => ipcRenderer.invoke(IPC.settingsUpdate, patch),
    changeRequest: (action, text) => ipcRenderer.invoke(IPC.settingsChangeRequest, action, text),
    availableShells: () => ipcRenderer.invoke(IPC.settingsShells)
  },
  notifications: {
    show: (payload) => ipcRenderer.send(IPC.notifyShow, payload),
    onClick: (listener) => subscribe<string>(IPC.notifyClicked, listener)
  },
  stats: {
    onUpdate: (listener) => subscribe<SystemStats>(IPC.statsUpdate, listener),
    gitStatus: (projectId) => ipcRenderer.invoke(IPC.gitStatus, projectId),
    aiContext: () => ipcRenderer.invoke(IPC.aiContext)
  },
  pty: {
    create: (request) => ipcRenderer.invoke(IPC.ptyCreate, request),
    write: (id, data) => ipcRenderer.send(IPC.ptyWrite, id, data),
    resize: (id, cols, rows) => ipcRenderer.send(IPC.ptyResize, id, cols, rows),
    kill: (id) => ipcRenderer.send(IPC.ptyKill, id),
    ack: (id, chars) => ipcRenderer.send(IPC.ptyAck, id, chars),
    onData: (listener) => subscribe<PtyDataEvent>(IPC.ptyData, listener),
    onExit: (listener) => subscribe<PtyExitEvent>(IPC.ptyExit, listener)
  },
  tabs: {
    reportState: (report) => ipcRenderer.send(IPC.tabState, report),
    onRequest: (listener) => subscribe<TabRequest>(IPC.tabRequest, listener),
    reply: (reply) => ipcRenderer.send(IPC.tabReply, reply)
  },
  orchestration: {
    onApprovalRequest: (listener) => subscribe<unknown>(IPC.approvalRequest, listener),
    onApprovalCancel: (listener) => subscribe<string>(IPC.approvalCancel, listener),
    getCurrentApproval: () => ipcRenderer.invoke(IPC.approvalCurrent),
    getRuns: () => ipcRenderer.invoke(IPC.runsGet),
    onRunsChanged: (listener) => subscribe<RunSummary[]>(IPC.runsChanged, listener),
    stopAll: (runId) => ipcRenderer.invoke(IPC.runStopAll, runId),
    replyApproval: (requestId, isApproved) => ipcRenderer.send(IPC.approvalReply, requestId, isApproved)
  },
  updates: {
    get: () => ipcRenderer.invoke(IPC.updateGet),
    check: () => ipcRenderer.send(IPC.updateCheck),
    install: () => ipcRenderer.send(IPC.updateInstall),
    onChanged: (listener) => subscribe<UpdateState>(IPC.updateChanged, listener)
  },
  speech: {
    warm: () => ipcRenderer.invoke(IPC.speechWarm),
    transcribe: (samples) => ipcRenderer.invoke(IPC.speechTranscribe, samples),
    modelStatus: () => ipcRenderer.invoke(IPC.speechModelStatus),
    downloadModel: () => ipcRenderer.invoke(IPC.speechModelDownload),
    cancelModelDownload: () => ipcRenderer.send(IPC.speechModelCancel),
    onModelProgress: (listener) => subscribe<SpeechModelProgress | null>(IPC.speechModelProgress, listener),
    openMicSettings: () => ipcRenderer.send(IPC.speechOpenMicSettings)
  }
}

contextBridge.exposeInMainWorld('multiterm', api)
