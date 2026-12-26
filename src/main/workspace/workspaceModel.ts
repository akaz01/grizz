// 프로젝트·탭 목록을 바꾸는 규칙. 원래 상태는 건드리지 않고 항상 새 상태를 돌려준다.
import { randomUUID } from 'node:crypto'
import type { AutoAcceptMode } from '../../shared/autoAccept'
import { SESSION_ID_PATTERN } from '../../shared/chat'
import type { Result } from '../../shared/ipc'
import type { ShellKind } from '../../shared/ipc'
import {
  EMPTY_WORKSPACE,
  TAB_KINDS,
  type Project,
  type TabKind,
  type TabRole,
  type TerminalTab,
  type WorkspaceState
} from '../../shared/workspace'
import type { WorkerModel } from '../../shared/workerModels'
import { workerModelFlags } from '../orchestration/modelPlan'
import { codexHooksConfig } from '../orchestration/codexOrchestratorGuard'
import type { AgyRole } from '../orchestration/agySettings'
import { workerResultFile } from '../orchestration/workerReport'
import { quoteShellArg } from './shellQuote'
import { t, type TextKey } from '../../shared/i18n'
import { AGENT_LABEL, type AgentKind } from '../../shared/settings'
import { localTabTitle, shellTitle } from '../../shared/tabTitle'
import { hostPath, nameForm } from '../hostPath'

const MAX_NAME_LENGTH = 60
/** 탭마다 셸이 하나씩 뜨므로 너무 많이 열지 못하게 한다. */
export const MAX_TABS_PER_PROJECT = 30
export const MAX_TABS_TOTAL = 120
/** 화면 요청 검사(ipcValidation)와 같은 번호 형식 */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/
const TAB_COMMAND: Record<TabKind, string | undefined> = { shell: undefined, claude: 'claude', codex: 'codex', agy: 'agy' }
/**
 * 지휘자·일꾼 탭은 첫 질문을 붙여 띄운다. (셸마다 따옴표가 달라도 안전하도록 따옴표·특수 문자 없는 영어 한 줄)
 * 긴 사용법은 `mterm guide` / `mterm brief` 가 알려 준다.
 */
export const ROLE_KICKOFF: Record<Exclude<TabRole, 'helper'>, string> = {
  orchestrator: 'You are the Grizz orchestrator for this project. Run the shell command mterm guide and follow it.',
  worker: 'You are a Grizz worker. Run the shell command mterm brief and follow it.'
}
/** 저장 파일에서 되살리는 역할 (보조 터미널은 되살리지 않는다: 확인받은 명령이 다시 돌지 않게) */
const SAVED_ROLES: readonly TabRole[] = ['orchestrator', 'worker']

const ok = (data: WorkspaceState): Result<WorkspaceState> => ({ ok: true, data })
const fail = (error: string): Result<WorkspaceState> => ({ ok: false, error })

/** 같은 폴더인지 비교하기 위한 형태 (Windows는 대소문자 구분 없음) */
function samePathKey(path: string): string {
  return nameForm(hostPath.normalize(path)).replace(/[\\/]+$/, '').toLowerCase()
}

function cleanName(name: string): string | null {
  const trimmed = name.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_NAME_LENGTH || CONTROL_CHARS.test(trimmed)) return null
  return trimmed
}

function withoutKey(record: Record<string, string>, key: string): Record<string, string> {
  const copy = { ...record }
  delete copy[key]
  return copy
}

function isPermutation(current: string[], ordered: string[]): boolean {
  return current.length === ordered.length && new Set(ordered).size === ordered.length && ordered.every((id) => current.includes(id))
}

/** 지운 항목 자리의 옆 항목(뒤 → 앞 순서)을 고른다. */
function neighborOf(ids: string[], removedIndex: number): string | null {
  return ids[removedIndex] ?? ids[removedIndex - 1] ?? null
}

// ---------- 프로젝트 ----------

export function addProject(state: WorkspaceState, input: { id: string; path: string; name?: string }): Result<WorkspaceState> {
  const key = samePathKey(input.path)
  if (state.projects.some((project) => samePathKey(project.path) === key)) {
    return fail(t('이미 추가된 폴더예요.'))
  }
  const name = cleanName(input.name ?? hostPath.basename(input.path.replace(/[\\/]+$/, ''))) ?? input.path
  const project: Project = { id: input.id, name, path: input.path }
  return ok({ ...state, projects: [...state.projects, project], activeProjectId: project.id })
}

export function renameProject(state: WorkspaceState, projectId: string, name: string): Result<WorkspaceState> {
  const cleaned = cleanName(name)
  if (!cleaned) return fail(t('이름은 1~{0}글자로 써 주세요.', MAX_NAME_LENGTH))
  if (!state.projects.some((project) => project.id === projectId)) return fail(t('프로젝트를 찾을 수 없어요.'))
  return ok({
    ...state,
    projects: state.projects.map((project) => (project.id === projectId ? { ...project, name: cleaned } : project))
  })
}

export function removeProject(state: WorkspaceState, projectId: string): Result<WorkspaceState> {
  const index = state.projects.findIndex((project) => project.id === projectId)
  if (index < 0) return fail(t('프로젝트를 찾을 수 없어요.'))
  const projects = state.projects.filter((project) => project.id !== projectId)
  const activeProjectId =
    state.activeProjectId === projectId ? neighborOf(projects.map((project) => project.id), index) : state.activeProjectId
  return ok({
    ...state,
    projects,
    tabs: state.tabs.filter((tab) => tab.projectId !== projectId),
    activeProjectId,
    activeTabIds: withoutKey(state.activeTabIds, projectId)
  })
}

export function reorderProjects(state: WorkspaceState, orderedIds: string[]): Result<WorkspaceState> {
  if (!isPermutation(state.projects.map((project) => project.id), orderedIds)) return fail(t('프로젝트 순서가 올바르지 않아요.'))
  const byId = new Map(state.projects.map((project) => [project.id, project]))
  return ok({ ...state, projects: orderedIds.map((id) => byId.get(id) as Project) })
}

// ---------- 탭 ----------

function nextTabTitle(state: WorkspaceState, projectId: string, kind: TabKind): string {
  // 화면에 보이는 이름끼리 겹치지 않게 센다. ("터미널 1"은 영어 화면에서 "Terminal 1"로 보인다)
  const used = new Set(state.tabs.filter((tab) => tab.projectId === projectId).map((tab) => localTabTitle(tab.title)))
  // 일반 터미널은 "터미널 1"부터, Claude·Codex는 첫 탭에 번호를 붙이지 않는다.
  if (kind !== 'shell' && !used.has(AGENT_LABEL[kind])) return AGENT_LABEL[kind]
  for (let n = kind === 'shell' ? 1 : 2; ; n++) {
    const title = kind === 'shell' ? shellTitle(n) : `${AGENT_LABEL[kind]} ${n}`
    if (!used.has(title)) return title
  }
}

export interface TabOptions {
  role?: TabRole
  runId?: string
  taskId?: string
  /** 정해진 이름 (없으면 "터미널 1"처럼 자동) */
  title?: string
  /** 프로젝트 폴더 대신 시작할 폴더 (격리 일꾼) */
  workdir?: string
  /** false면 새 탭으로 화면을 옮기지 않는다. (지휘자가 띄운 일꾼 탭) */
  activate?: boolean
}

export function createTab(
  state: WorkspaceState,
  projectId: string,
  kind: TabKind,
  tabId: string,
  options: TabOptions = {}
): Result<WorkspaceState> {
  if (!state.projects.some((project) => project.id === projectId)) return fail(t('프로젝트를 찾을 수 없어요.'))
  if (state.tabs.filter((tab) => tab.projectId === projectId).length >= MAX_TABS_PER_PROJECT) {
    return fail(t('한 프로젝트에는 탭을 {0}개까지 열 수 있어요. 안 쓰는 탭을 닫아 주세요.', MAX_TABS_PER_PROJECT))
  }
  if (state.tabs.length >= MAX_TABS_TOTAL) {
    return fail(t('탭은 모두 합쳐 {0}개까지 열 수 있어요. 안 쓰는 탭을 닫아 주세요.', MAX_TABS_TOTAL))
  }
  const title = (options.title !== undefined ? cleanName(options.title) : null) ?? nextTabTitle(state, projectId, kind)
  const tab: TerminalTab = {
    id: tabId,
    projectId,
    kind,
    title,
    ...(options.role ? { role: options.role } : {}),
    ...(options.runId ? { runId: options.runId } : {}),
    ...(options.taskId ? { taskId: options.taskId } : {}),
    ...(options.workdir ? { workdir: options.workdir } : {})
  }
  const tabs = [...state.tabs, tab]
  if (options.activate === false) return ok({ ...state, tabs })
  return ok({
    ...state,
    tabs,
    activeProjectId: projectId,
    activeTabIds: { ...state.activeTabIds, [projectId]: tabId }
  })
}

export function closeTab(state: WorkspaceState, tabId: string): Result<WorkspaceState> {
  const tab = state.tabs.find((candidate) => candidate.id === tabId)
  if (!tab) return fail(t('탭을 찾을 수 없어요.'))
  const siblings = state.tabs.filter((candidate) => candidate.projectId === tab.projectId).map((candidate) => candidate.id)
  const index = siblings.indexOf(tabId)
  const remaining = siblings.filter((id) => id !== tabId)
  let activeTabIds = state.activeTabIds
  if (state.activeTabIds[tab.projectId] === tabId) {
    const next = neighborOf(remaining, index)
    activeTabIds = next ? { ...state.activeTabIds, [tab.projectId]: next } : withoutKey(state.activeTabIds, tab.projectId)
  }
  return ok({ ...state, tabs: state.tabs.filter((candidate) => candidate.id !== tabId), activeTabIds })
}

/** 일꾼 탭을 닫고 같은 작업·이름·폴더로 다른 AI의 탭을 연다. (보고 있던 탭이면 새 탭을 그대로 보여 준다) */
export function replaceWorkerTab(state: WorkspaceState, tabId: string, kind: TabKind, newTabId: string): Result<WorkspaceState> {
  const old = state.tabs.find((candidate) => candidate.id === tabId)
  if (!old || old.role !== 'worker' || old.isAdopted) return fail(t('탭을 찾을 수 없어요.'))
  const closed = closeTab(state, tabId)
  if (!closed.ok) return closed
  const { projectId, runId, taskId, title, workdir } = old
  const created = createTab(closed.data, projectId, kind, newTabId, { role: 'worker', runId, taskId, title, workdir, activate: false })
  if (!created.ok || state.activeTabIds[projectId] !== tabId) return created
  return ok({ ...created.data, activeTabIds: { ...created.data.activeTabIds, [projectId]: newTabId } })
}

export function renameTab(state: WorkspaceState, tabId: string, title: string): Result<WorkspaceState> {
  const cleaned = cleanName(title)
  if (!cleaned) return fail(t('이름은 1~{0}글자로 써 주세요.', MAX_NAME_LENGTH))
  if (!state.tabs.some((tab) => tab.id === tabId)) return fail(t('탭을 찾을 수 없어요.'))
  // 직접 바꾼 이름은 표시해 둔다: Claude·Codex가 정한 터미널 이름으로 덮지 않게
  return ok({ ...state, tabs: state.tabs.map((tab) => (tab.id === tabId ? { ...tab, title: cleaned, isRenamed: true } : tab)) })
}

/**
 * 사용자가 직접 연 Claude·Codex 탭을 지휘자의 일꾼으로 잠시 맡긴다. (탭은 그대로, 역할만 붙인다)
 * 이미 역할이 있는 탭(지휘자·일꾼)이나 셸 탭은 맡길 수 없다.
 */
export function adoptTab(state: WorkspaceState, tabId: string, runId: string, taskId: string): Result<WorkspaceState> {
  const tab = state.tabs.find((candidate) => candidate.id === tabId)
  if (!tab) return fail(t('탭을 찾을 수 없어요.'))
  if (tab.role) return fail(t('이미 지휘에 쓰이는 탭이에요.'))
  if (tab.kind === 'shell') return fail(t('터미널 탭은 맡길 수 없어요.'))
  if (!ID_PATTERN.test(runId) || !ID_PATTERN.test(taskId)) return fail(t('지휘 번호가 올바르지 않아요.'))
  const adopted: TerminalTab = { ...tab, role: 'worker', runId, taskId, isAdopted: true }
  return ok({ ...state, tabs: state.tabs.map((candidate) => (candidate.id === tabId ? adopted : candidate)) })
}

/** 보조 터미널을 사용자에게 넘긴다: 역할·지휘 번호를 지워 보통 셸 탭으로 만든다. (셸은 그대로 돈다) */
export function handOverHelperTab(state: WorkspaceState, tabId: string): Result<WorkspaceState> {
  const tab = state.tabs.find((candidate) => candidate.id === tabId)
  if (!tab || tab.role !== 'helper') return fail(t('보조 터미널 탭을 찾을 수 없어요.'))
  const plain: TerminalTab = { id: tab.id, projectId: tab.projectId, title: tab.title, kind: tab.kind }
  return ok({ ...state, tabs: state.tabs.map((candidate) => (candidate.id === tabId ? plain : candidate)) })
}

/** 맡겼던 탭을 보통 탭으로 돌려준다. (맡긴 탭이 아니면 그대로) */
export function releaseTab(state: WorkspaceState, tabId: string): Result<WorkspaceState> {
  const tab = state.tabs.find((candidate) => candidate.id === tabId)
  if (!tab?.isAdopted) return ok(state)
  const released: TerminalTab = { id: tab.id, projectId: tab.projectId, title: tab.title, kind: tab.kind, ...agentSessionField(tab), ...detectedFields(tab), ...renamedField(tab) }
  return ok({ ...state, tabs: state.tabs.map((candidate) => (candidate.id === tabId ? released : candidate)) })
}

/** 지휘 채팅의 대화 번호를 기억한다. (null이면 지운다: 다음에는 새 대화로 시작) */
export function setChatSession(state: WorkspaceState, tabId: string, sessionId: string | null): Result<WorkspaceState> {
  const tab = state.tabs.find((candidate) => candidate.id === tabId)
  if (!tab || tab.role !== 'orchestrator') return fail(t('지휘 탭을 찾을 수 없어요.'))
  if (sessionId !== null && !SESSION_ID_PATTERN.test(sessionId)) return fail(t('대화 번호가 올바르지 않아요.'))
  if ((tab.chatSessionId ?? null) === sessionId) return ok(state)
  const updated: TerminalTab = { ...tab }
  if (sessionId === null) delete updated.chatSessionId
  else updated.chatSessionId = sessionId
  return ok({ ...state, tabs: state.tabs.map((candidate) => (candidate.id === tabId ? updated : candidate)) })
}

/** 보통 AI 탭인지 (지휘자·일꾼·보조가 아닌 AI 탭. 지휘자에게 잠시 맡긴 탭은 보통 탭으로 본다). kind를 주면 그 AI인지까지 */
export function isPlainAgent(tab: TerminalTab, kind?: AgentKind): boolean {
  return tab.kind !== 'shell' && (!kind || tab.kind === kind) && (!tab.role || tab.isAdopted === true)
}

/** 보통 AI 탭의 대화 번호를 기억한다. (다음에 켤 때 이어 가기) */
export function setAgentSession(state: WorkspaceState, tabId: string, sessionId: string): Result<WorkspaceState> {
  const tab = state.tabs.find((candidate) => candidate.id === tabId)
  if (!tab || !isPlainAgent(tab)) return fail(t('AI 탭을 찾을 수 없어요.'))
  if (!SESSION_ID_PATTERN.test(sessionId)) return fail(t('대화 번호가 올바르지 않아요.'))
  if (tab.agentSessionId === sessionId) return ok(state)
  const updated: TerminalTab = { ...tab, agentSessionId: sessionId }
  return ok({ ...state, tabs: state.tabs.map((candidate) => (candidate.id === tabId ? updated : candidate)) })
}

export interface DetectedAgent {
  kind: AgentKind
  sessionId?: string
  isElsewhere?: boolean
}

/** 사용자가 AI를 직접 켤 수 있는 터미널인지 (역할 없는 셸 탭, 또는 이미 알아본 탭) */
export function canDetectAgent(tab: TerminalTab): boolean {
  return tab.isDetected === true || (tab.kind === 'shell' && !tab.role)
}

/**
 * 터미널에서 사용자가 직접 켠 AI를 적어 둔다. null이면 AI가 끝난 것이라 보통 터미널로 되돌린다.
 * 지휘자에게 맡긴 동안에는 AI 종류를 바꾸거나 되돌리지 않는다. (대화 번호만 따라간다)
 */
export function setDetectedAgent(state: WorkspaceState, tabId: string, agent: DetectedAgent | null): Result<WorkspaceState> {
  const tab = state.tabs.find((candidate) => candidate.id === tabId)
  if (!tab || !canDetectAgent(tab)) return fail(t('AI를 알아볼 수 있는 탭이 아니에요.'))
  if (agent?.sessionId !== undefined && !SESSION_ID_PATTERN.test(agent.sessionId)) return fail(t('대화 번호가 올바르지 않아요.'))
  if (tab.role && agent?.kind !== tab.kind) return ok(state)
  const isSame =
    tab.kind === (agent?.kind ?? 'shell') && tab.agentSessionId === agent?.sessionId && (tab.isElsewhere ?? false) === (agent?.isElsewhere ?? false)
  if (isSame) return ok(state)
  const { agentSessionId: _session, isDetected: _detected, isElsewhere: _elsewhere, ...plain } = tab
  const updated: TerminalTab = agent
    ? {
        ...plain,
        kind: agent.kind,
        isDetected: true,
        ...(agent.sessionId ? { agentSessionId: agent.sessionId } : {}),
        ...(agent.isElsewhere ? { isElsewhere: true } : {})
      }
    : { ...plain, kind: 'shell' }
  return ok({ ...state, tabs: state.tabs.map((candidate) => (candidate.id === tabId ? updated : candidate)) })
}

export function reorderTabs(state: WorkspaceState, projectId: string, orderedIds: string[]): Result<WorkspaceState> {
  const own = state.tabs.filter((tab) => tab.projectId === projectId)
  if (!isPermutation(own.map((tab) => tab.id), orderedIds)) return fail(t('탭 순서가 올바르지 않아요.'))
  const byId = new Map(own.map((tab) => [tab.id, tab]))
  const others = state.tabs.filter((tab) => tab.projectId !== projectId)
  return ok({ ...state, tabs: [...others, ...orderedIds.map((id) => byId.get(id) as TerminalTab)] })
}

export function setActive(state: WorkspaceState, projectId: string, tabId: string | null): Result<WorkspaceState> {
  if (!state.projects.some((project) => project.id === projectId)) return fail(t('프로젝트를 찾을 수 없어요.'))
  if (tabId === null) return ok({ ...state, activeProjectId: projectId })
  const tab = state.tabs.find((candidate) => candidate.id === tabId)
  if (!tab || tab.projectId !== projectId) return fail(t('탭을 찾을 수 없어요.'))
  return ok({ ...state, activeProjectId: projectId, activeTabIds: { ...state.activeTabIds, [projectId]: tabId } })
}

/** 지휘자 탭의 자동 수락을 바꾼다. (일꾼·보통 탭에는 없다) isKept: 모두 자동 수락을 앱을 다시 켜도 유지 */
export function setAutoAccept(state: WorkspaceState, tabId: string, mode: AutoAcceptMode, isKept = false): Result<WorkspaceState> {
  const tab = state.tabs.find((candidate) => candidate.id === tabId)
  if (tab?.role !== 'orchestrator') return fail(t('지휘 탭을 찾을 수 없어요.'))
  const { autoAccept: previous = 'ask', acceptBefore, isAcceptKept: _kept, ...plain } = tab
  const before = previous === 'all' ? (acceptBefore ?? 'ask') : previous
  const updated: TerminalTab =
    mode === 'all' ? { ...plain, autoAccept: mode, acceptBefore: before, ...(isKept ? { isAcceptKept: true } : {}) } : mode === 'ask' ? plain : { ...plain, autoAccept: mode }
  return ok({ ...state, tabs: state.tabs.map((candidate) => (candidate.id === tabId ? updated : candidate)) })
}

/** 저장된 자동 수락을 모두 "매번 묻기"로 돌린다. (안전 판정이 준비되지 않은 컴퓨터에서 켤 때) */
export function withoutAutoAccept(state: WorkspaceState): WorkspaceState {
  return { ...state, tabs: state.tabs.map(({ autoAccept: _mode, acceptBefore: _before, isAcceptKept: _kept, ...plain }) => plain) }
}

/** 그 탭의 자동 수락 (지휘자가 아니면 늘 매번 묻기) */
export function autoAcceptOf(state: WorkspaceState, tabId: string | null | undefined): AutoAcceptMode {
  const tab = state.tabs.find((candidate) => candidate.id === tabId)
  return (tab?.role === 'orchestrator' && tab.autoAccept) || 'ask'
}

/**
 * 일꾼은 사용자의 평소 설정(자동 승인 등)이 아니라 항상 "허락을 묻는" 안전한 설정으로 띄운다.
 * 지휘자가 쓴 지시문만으로 일꾼이 허락 없이 일하지 못하게 하기 위해서다.
 * (agy는 인자가 아니라 앱이 만든 권한 설정 파일로 묻게 한다: agySettings.ts)
 */
const WORKER_SAFE_FLAGS: Record<Exclude<AgentKind, 'agy'>, string> = {
  claude: '--permission-mode manual',
  codex: '--sandbox workspace-write --ask-for-approval on-request'
}

/** Claude 지휘자 탭인지 (터미널로 볼 때 셸 명령 확인 hook 설정을 붙인다) */
export function isClaudeOrchestrator(tab: TerminalTab): boolean {
  return tab.role === 'orchestrator' && tab.kind === 'claude' && !tab.isAdopted
}

/** 앱이 띄운 Claude 일꾼 탭인지 (mterm 명령과 자기 보고 파일은 묻지 않게 한다) */
export function isClaudeWorker(tab: TerminalTab): boolean {
  return tab.role === 'worker' && tab.kind === 'claude' && !tab.isAdopted
}

/** Codex 지휘자 탭인지 (셸 명령 hook을 `-c`로 붙이고, hook을 믿고 돌리게 한다) */
export function isCodexOrchestrator(tab: TerminalTab): boolean {
  return tab.role === 'orchestrator' && tab.kind === 'codex' && !tab.isAdopted
}

/** 권한 설정 파일을 붙여 띄우는 agy 탭의 역할 (지휘자·일꾼). 그런 탭이 아니면 null */
export function agyRoleOf(tab: TerminalTab): AgyRole | null {
  if (tab.kind !== 'agy' || tab.isAdopted) return null
  return tab.role === 'orchestrator' || tab.role === 'worker' ? tab.role : null
}

/** `--settings` 파일 없이는 띄우지 않는 탭인지 (Claude 지휘자, agy 지휘자·일꾼) */
export function needsSettingsFile(tab: TerminalTab): boolean {
  return isClaudeOrchestrator(tab) || agyRoleOf(tab) !== null
}

/**
 * Claude 일꾼에게 자기 보고 파일 하나만 미리 허락하는 인자. (Edit 규칙이 새로 쓰기에도 적용된다)
 * 값을 여러 개 받는 인자라 뒤에 다른 인자가 와야 한다. (첫 지시를 값으로 삼키지 않게)
 */
function reportFileFlag(tab: TerminalTab, shell: ShellKind): string {
  const file = workerResultFile(tab)
  const quoted = file ? quoteShellArg(`Edit(${file})`, shell) : null
  return quoted ? ` --allowedTools ${quoted}` : ''
}

/** Codex 지휘자에게 줄 hook 인자 (셸에 맞게 감쌈). 만들 수 없으면 null */
export function codexHookFlag(hookCommand: string, shell: ShellKind): string | null {
  const config = codexHooksConfig(hookCommand)
  const quoted = config ? quoteShellArg(config, shell) : null
  // hook 없이는 Codex가 hook을 조용히 건너뛰므로, 믿고 돌리게 하는 옵션과 hook을 늘 함께 붙인다.
  return quoted ? ` ${CODEX_HOOK_TRUST_FLAG} -c ${quoted}` : null
}

const CODEX_HOOK_TRUST_FLAG = '--dangerously-bypass-hook-trust'

/** Claude 지휘자와 agy 지휘자·일꾼에게 줄 `--settings <파일>` (셸에 맞게 감쌈). 감쌀 수 없는 경로면 null */
export function settingsFlag(settingsPath: string, shell: ShellKind): string | null {
  const quoted = quoteShellArg(settingsPath, shell)
  return quoted ? ` --settings ${quoted}` : null
}

/**
 * 탭에서 실행할 명령. 지휘자·일꾼 탭은 첫 질문을 셸에 맞는 따옴표로 붙인다.
 * settingsPath: Claude 지휘자·일꾼의 hook 설정, 또는 agy 지휘자·일꾼의 권한 설정 파일 (메인이 정한 경로만 받는다)
 * workerModel: 일꾼 탭에만 붙이는 모델 배정 (앱이 검사한 고정 값으로만 인자를 만든다)
 */
export function tabCommand(
  tab: TerminalTab,
  shell: ShellKind,
  settingsPath?: string,
  workerModel?: WorkerModel | null,
  codexHookCommand?: string
): string | undefined {
  const base = TAB_COMMAND[tab.kind]
  if (!base || !tab.role || tab.role === 'helper' || tab.isAdopted) return base
  const kickoff = ROLE_KICKOFF[tab.role]
  const quoted = shell === 'cmd' ? `"${kickoff}"` : `'${kickoff}'`
  if (isClaudeOrchestrator(tab)) {
    const settings = settingsPath ? (settingsFlag(settingsPath, shell) ?? '') : ''
    // 채팅으로 시작한 지휘자를 터미널로 볼 때는 같은 대화를 이어 간다. (번호는 형식을 확인한 것만)
    // 채팅에서 준 지휘자 사용법은 대화 기록에 남지 않으므로, 첫 질문으로 다시 읽게 한다.
    const resume = tab.chatSessionId && SESSION_ID_PATTERN.test(tab.chatSessionId) ? ` --resume ${tab.chatSessionId}` : ''
    // 사용자의 기본 권한 모드(자동·건너뛰기 등)와 상관없이 묻는 모드로 띄운다. (일꾼과 같은 모드)
    // 자동 수락을 골랐어도 같다: 통과는 hook이 하나씩 시키고, hook이 답하지 못하면 Claude가 묻는다.
    return `${base} ${WORKER_SAFE_FLAGS.claude}${settings}${resume} ${quoted}`
  }
  // 일꾼 모델은 그 탭의 에이전트에 맞는 배정일 때만 붙인다.
  const model = tab.role === 'worker' && workerModel?.agent === tab.kind ? workerModelFlags(workerModel) : ''
  if (tab.kind === 'agy') {
    // 권한 설정 없이 띄우면 사용자의 느슨한 설정으로 돌 수 있으므로, 설정이 없으면 아무것도 실행하지 않는다.
    const settings = settingsPath ? settingsFlag(settingsPath, shell) : null
    // --no-server: 다른 탭의 agy와 서버를 함께 쓰면 그 탭의 환경 변수(지휘 토큰)와 설정으로 돌 수 있다.
    return settings ? `${base} --no-server${settings}${model} -i ${quoted}` : undefined
  }
  // 일꾼과 Codex 지휘자는 사용자의 느슨한 설정 대신 허락을 묻는 안전한 설정으로 띄운다.
  const isSafeRole = tab.role === 'worker' || tab.role === 'orchestrator'
  const flags = isSafeRole && tab.kind !== 'shell' ? ` ${WORKER_SAFE_FLAGS[tab.kind]}` : ''
  // Codex 지휘자: 셸 명령마다 hook이 mterm·읽기 명령만 통과시키고 나머지는 막는다. (막힌 명령은 mterm exec로 사용자에게 청한다)
  if (isCodexOrchestrator(tab)) {
    const hook = codexHookCommand ? (codexHookFlag(codexHookCommand, shell) ?? '') : ''
    return `${base}${flags}${hook} ${quoted}`
  }
  if (isClaudeWorker(tab)) {
    // 확인 장치를 준비하지 못했으면 없이 띄운다. (mterm 명령도 사용자에게 묻게 될 뿐이다)
    const settings = settingsPath ? (settingsFlag(settingsPath, shell) ?? '') : ''
    return `${base}${reportFileFlag(tab, shell)}${flags}${settings}${model} ${quoted}`
  }
  return `${base}${flags}${model} ${quoted}`
}

/** 탭을 실행할 폴더와 명령을 찾는다. (화면이 보낸 경로·명령은 믿지 않는다) */
export function findTabLaunch(
  state: WorkspaceState,
  tabId: string,
  shell: ShellKind = 'powershell',
  settingsPath?: string,
  workerModel?: WorkerModel | null,
  codexHookCommand?: string
): Result<{ cwd: string; command: string | undefined }> {
  const tab = state.tabs.find((candidate) => candidate.id === tabId)
  const project = tab && state.projects.find((candidate) => candidate.id === tab.projectId)
  if (!tab || !project) return { ok: false, error: t('탭을 찾을 수 없어요. 탭을 닫고 다시 열어 주세요.') }
  // 설정 파일 경로를 이 셸에서 안전하게 쓸 수 없으면 확인 장치 없이 띄우지 않는다.
  if (settingsPath && needsSettingsFile(tab) && !settingsFlag(settingsPath, shell)) {
    return { ok: false, error: t(SETTINGS_PATH_UNSAFE) }
  }
  if (codexHookCommand && isCodexOrchestrator(tab) && !codexHookFlag(codexHookCommand, shell)) {
    return { ok: false, error: t(SETTINGS_PATH_UNSAFE) }
  }
  const command = tabCommand(tab, shell, settingsPath, workerModel, codexHookCommand)
  return { ok: true, data: { cwd: tab.workdir ?? project.path, command } }
}

const SETTINGS_PATH_UNSAFE: TextKey =
  'Grizz 설정 폴더 경로에 이 터미널에서 쓸 수 없는 글자(% ! 등)가 있어 Orchestrator를 터미널로 띄우지 못했어요. 설정에서 기본 터미널을 PowerShell로 바꿔 주세요.'

// ---------- 저장 파일 읽기 ----------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0

/**
 * 저장 파일 속 번호를 정리한다. 형식이 틀린 번호는 새로 발급하고(옛 번호 → 새 번호 기록),
 * 이미 나온 번호는 null(버림)을 돌려준다.
 */
function claimId(rawId: string, prefix: 'p' | 't', seen: Set<string>, renamed: Map<string, string>): string | null {
  const id = ID_PATTERN.test(rawId) ? rawId : `${prefix}-${randomUUID()}`
  if (seen.has(id) || renamed.has(rawId)) return null
  seen.add(id)
  if (id !== rawId) renamed.set(rawId, id)
  return id
}

/** 직접 바꾼 이름 표시 (true일 때만 남긴다) */
function renamedField(item: { isRenamed?: unknown }): Pick<TerminalTab, 'isRenamed'> {
  return item.isRenamed === true ? { isRenamed: true } : {}
}

/** 이어 갈 대화 번호 (셸 명령에 붙으므로 형식이 맞을 때만 남긴다) */
function agentSessionField(item: { agentSessionId?: unknown }): Pick<TerminalTab, 'agentSessionId'> {
  return typeof item.agentSessionId === 'string' && SESSION_ID_PATTERN.test(item.agentSessionId) ? { agentSessionId: item.agentSessionId } : {}
}

/** 앱이 알아본 AI 탭 표시 (true일 때만 남긴다) */
function detectedFields(item: { isDetected?: unknown; isElsewhere?: unknown }): Pick<TerminalTab, 'isDetected' | 'isElsewhere'> {
  return { ...(item.isDetected === true ? { isDetected: true } : {}), ...(item.isElsewhere === true ? { isElsewhere: true } : {}) }
}

/** 저장 파일의 AI 탭: 알아본 탭은 이어 갈 대화가 있을 때만 AI 탭으로 살리고, 아니면 보통 터미널로 연다. */
function savedAgentTab(tab: TerminalTab, item: Record<string, unknown>): TerminalTab {
  if (!isPlainAgent(tab)) return tab
  const session = agentSessionField(item)
  if (item.isDetected !== true) return { ...tab, ...session }
  return session.agentSessionId && item.isElsewhere !== true ? { ...tab, ...session, isDetected: true } : { ...tab, kind: 'shell' }
}

/** 저장 파일의 자동 수락: 모두 자동 수락은 "유지"를 골랐을 때만 이어 가고, 아니면 켜기 전의 방식으로 돌아간다. */
function acceptFields(item: Record<string, unknown>): Pick<TerminalTab, 'autoAccept' | 'acceptBefore' | 'isAcceptKept'> {
  if (item.autoAccept === 'auto') return { autoAccept: 'auto' }
  if (item.autoAccept !== 'all') return {}
  // 이 칸이 생기기 전에 고른 것은 그대로 둔다
  if (item.acceptBefore === undefined) return { autoAccept: 'all' }
  const before = item.acceptBefore === 'auto' ? 'auto' : 'ask'
  if (item.isAcceptKept === true) return { autoAccept: 'all', acceptBefore: before, isAcceptKept: true }
  return before === 'auto' ? { autoAccept: 'auto' } : {}
}

/** 저장 파일의 지휘 역할 칸: 모양이 맞을 때만 살린다. (잠시 맡겼던 탭은 다시 켤 때 보통 탭으로 돌아온다) */
function roleFields(
  item: Record<string, unknown>
): Pick<TerminalTab, 'role' | 'runId' | 'taskId' | 'workdir' | 'chatSessionId' | 'autoAccept'> {
  if (item.isAdopted === true) return {}
  if (!SAVED_ROLES.includes(item.role as TabRole) || typeof item.runId !== 'string' || !ID_PATTERN.test(item.runId)) return {}
  const fields: Pick<TerminalTab, 'role' | 'runId' | 'taskId' | 'workdir' | 'chatSessionId' | 'autoAccept'> = {
    role: item.role as TabRole,
    runId: item.runId
  }
  if (typeof item.taskId === 'string' && ID_PATTERN.test(item.taskId)) fields.taskId = item.taskId
  if (item.role === 'orchestrator' && typeof item.chatSessionId === 'string' && SESSION_ID_PATTERN.test(item.chatSessionId)) {
    fields.chatSessionId = item.chatSessionId
  }
  if (item.role === 'orchestrator') Object.assign(fields, acceptFields(item))
  // 시작 폴더는 일꾼 탭만, 절대 경로만 (실제로 쓸 수 있는 폴더인지는 셸을 띄울 때 다시 확인한다)
  if (item.role === 'worker' && typeof item.workdir === 'string' && hostPath.isAbsolute(item.workdir)) fields.workdir = item.workdir
  return fields
}

export interface WorkspaceParseReport {
  state: WorkspaceState
  /** 읽으면서 버리거나 고친 것이 있음 → 덮어쓰기 전에 원본을 백업해야 함 */
  isLossy: boolean
}

/** 저장 파일을 읽는다. 망가진 항목은 버리고, 쓸 수 있는 것만 살린다. */
export function parseWorkspaceReport(raw: unknown): WorkspaceParseReport {
  if (!isRecord(raw)) return { state: EMPTY_WORKSPACE, isLossy: true }
  const rawProjects = Array.isArray(raw.projects) ? raw.projects : []
  const rawTabs = Array.isArray(raw.tabs) ? raw.tabs : []
  const seen = new Set<string>()
  const renamed = new Map<string, string>()
  const newId = (rawId: string): string => renamed.get(rawId) ?? rawId

  const projects: Project[] = []
  for (const item of rawProjects) {
    if (!isRecord(item) || !isText(item.id) || !isText(item.name) || !isText(item.path)) continue
    const id = claimId(item.id, 'p', seen, renamed)
    if (id) projects.push({ id, name: item.name, path: item.path })
  }
  const projectIds = new Set(projects.map((project) => project.id))

  const tabs: TerminalTab[] = []
  // 보조 터미널 탭은 일부러 버린다. (망가진 것이 아니므로 백업할 일로 세지 않는다)
  let skippedHelpers = 0
  for (const item of rawTabs) {
    if (isRecord(item) && item.role === 'helper') {
      skippedHelpers++
      continue
    }
    if (!isRecord(item) || !isText(item.id) || !isText(item.projectId) || !isText(item.title)) continue
    const projectId = newId(item.projectId)
    if (!projectIds.has(projectId) || !TAB_KINDS.includes(item.kind as TabKind)) continue
    const id = claimId(item.id, 't', seen, renamed)
    if (!id) continue
    const tab: TerminalTab = { id, projectId, title: item.title, kind: item.kind as TabKind, ...roleFields(item), ...renamedField(item) }
    tabs.push(savedAgentTab(tab, item))
  }

  const savedActiveTabs = isRecord(raw.activeTabIds) ? raw.activeTabIds : {}
  const activeTabIds: Record<string, string> = {}
  for (const project of projects) {
    const own = tabs.filter((tab) => tab.projectId === project.id)
    const savedKey = [...renamed].find(([, to]) => to === project.id)?.[0] ?? project.id
    const saved = savedActiveTabs[savedKey]
    const chosen = own.find((tab) => typeof saved === 'string' && tab.id === newId(saved)) ?? own[0]
    if (chosen) activeTabIds[project.id] = chosen.id
  }
  const savedActive = typeof raw.activeProjectId === 'string' ? newId(raw.activeProjectId) : null
  const activeProjectId = savedActive && projectIds.has(savedActive) ? savedActive : (projects[0]?.id ?? null)

  const isLossy =
    raw.version !== 1 ||
    projects.length !== rawProjects.length ||
    tabs.length + skippedHelpers !== rawTabs.length ||
    renamed.size > 0
  return { state: { version: 1, projects, tabs, activeProjectId, activeTabIds }, isLossy }
}

export function parseWorkspace(raw: unknown): WorkspaceState {
  return parseWorkspaceReport(raw).state
}
