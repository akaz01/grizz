import { tKeys } from '../shortcuts/macKeys'
import { useEffect, useState } from 'react'
import type { ContextReport } from '../../../shared/context'
import type { TerminalTab } from '../../../shared/workspace'
import { useChat } from '../state/chatStore'
import { shortcutTargetTabs } from '../state/gridLayout'
import { centerTabOf } from '../state/layout'
import { moveBefore } from '../state/reorder'
import { useRuns } from '../state/runStore'
import { forgetClosed, noteState } from '../state/sessionClock'
import { pickRun, type SessionEntry } from '../state/sidebarModel'
import { useAiContext } from '../state/statusHooks'
import { tabStateOf } from '../state/tabState'
import { useUi, type SidebarView } from '../state/uiStore'
import { useTabStates } from '../state/useTabStates'
import { activeProjectOf, useWorkspace } from '../state/workspaceStore'
import { existingGlobalShell, reopenGlobalShell } from '../terminal/sessionRegistry'
import { useSessionSnapshot } from '../terminal/useSessionSnapshot'
import { FileTree } from './FileTree'
import { FolderIcon, PanelIcon, PlusIcon, SettingsIcon, TerminalIcon } from './icons'
import { PcStatus } from './PcStatus'
import { ProjectItem } from './ProjectItem'
import { ProjectRail } from './SidebarParts'
import { UpdateButton } from './UpdateParts'
import { IS_MAC } from '../../../shared/platform'
import { globalShellName } from '../../../shared/settings'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/** Ctrl+1~8 = 그 번호의 탭, Ctrl+9 = 마지막 탭 (Ctrl을 누르고 있을 때 목록에 보일 번호) */
function shortcutNumbers(tabs: readonly TerminalTab[]): Map<string, number> {
  const numbers = new Map(tabs.slice(0, 8).map((tab, index) => [tab.id, index + 1]))
  const last = tabs.at(-1)
  if (tabs.length > 8 && last) numbers.set(last.id, 9)
  return numbers
}

interface SidebarProps {
  /** 펼친 목록(이름까지) 또는 좁은 레일(첫 글자만) */
  isOpen: boolean
  onToggle: () => void
  onOpenSettings: () => void
}

/**
 * 왼쪽: 모든 프로젝트와 터미널을 한 줄에 하나씩. 펼쳐 두면 위쪽 탭을 대신하고, 접으면 위쪽에 탭이 나온다.
 * 모든 탭의 상태를 여기서 한 번 계산해 펼친 목록·접은 막대가 함께 쓴다. (상태가 바뀐 시각도 여기서 기록)
 */
export function Sidebar({ isOpen, onToggle, onOpenSettings }: SidebarProps) {
  const workspace = useWorkspace((state) => state.workspace)
  const tabs = workspace?.tabs ?? []
  const states = useTabStates(tabs)
  const entries: SessionEntry[] = tabs.map((tab, index) => ({ tab, state: states[index] ?? 'off' }))
  for (const entry of entries) noteState(entry.tab.id, entry.state)
  const tabKey = tabs.map((tab) => tab.id).join(',')
  useEffect(() => forgetClosed(new Set(tabKey.split(','))), [tabKey])

  return isOpen ? (
    <ProjectList entries={entries} onToggle={onToggle} onOpenSettings={onOpenSettings} />
  ) : (
    <ProjectRail entries={entries} onToggle={onToggle} onOpenSettings={onOpenSettings} />
  )
}

interface ProjectListProps {
  entries: SessionEntry[]
  onToggle: () => void
  onOpenSettings: () => void
}

/** 펼친 모습: 이름 · [터미널 | 파일] · 프로젝트마다 터미널 줄(또는 보는 프로젝트의 파일) · PowerShell과 폴더 추가 · 곰돌이와 설정 */
function ProjectList({ entries, onToggle, onOpenSettings }: ProjectListProps) {
  useLanguage()
  const pickFolder = useWorkspace((state) => state.pickFolder)
  const hasProjects = useWorkspace((state) => (state.workspace?.projects.length ?? 0) > 0)
  const project = useWorkspace((state) => activeProjectOf(state.workspace))
  const sidebarView = useUi((state) => state.sidebarView)
  const isFiles = sidebarView === 'files' && project !== null && project !== undefined
  const aiTabs = entries.filter(({ tab, state }) => tab.agentSessionId && state !== 'off' && state !== 'stopped').length
  // [파일]을 보는 동안에는 보이지 않는 고리의 양을 묻지 않는다.
  const context = useAiContext(isFiles ? 0 : aiTabs)

  return (
    <aside className="sidebar" aria-label={t('프로젝트 목록')}>
      <div className="sidebar__head titlebar-drag">
        <span className="sidebar__brand">Grizz</span>
        <button type="button" className="icon-btn" aria-label={t('프로젝트 목록 접기')} title={tKeys('프로젝트 목록 접기 (Ctrl+Shift+B)')} onClick={onToggle}>
          <PanelIcon side="left" />
        </button>
      </div>
      {hasProjects && <ViewTabs view={isFiles ? 'files' : 'terminals'} asks={entries.filter((entry) => entry.state === 'ask').length} />}
      {isFiles ? (
        <FileTree
          key={project.id}
          project={project}
          refreshKey={entries.filter((entry) => entry.tab.projectId === project.id).map((entry) => entry.state).join()}
        />
      ) : (
        <Projects entries={entries} context={context} />
      )}
      <div className="sidebar__tools">
        {!isFiles && <GlobalShellRow />}
        {/* 처음 켰을 때(프로젝트 없음) 폴더 추가는 가운데 환영 화면 한 곳에만 */}
        {hasProjects && !isFiles && (
          <button type="button" className="session__open" title={t('폴더를 창에 끌어다 놓아도 돼요')} onClick={() => void pickFolder()}>
            <PlusIcon size={12} />
            <span className="session__name">{t('폴더 추가')}</span>
          </button>
        )}
        <UpdateButton />
      </div>
      <div className="sidebar__foot">
        <PcStatus />
        <button type="button" className="icon-btn" aria-label={t('설정')} title={tKeys('설정 (Ctrl+,)')} onClick={onOpenSettings}>
          <SettingsIcon />
        </button>
      </div>
    </aside>
  )
}

/** [터미널 | 파일]. 파일을 보는 동안에도 허락을 기다리는 터미널이 있으면 그 수를 보인다. */
function ViewTabs({ view, asks }: { view: SidebarView; asks: number }) {
  useLanguage()
  const setView = useUi((state) => state.setSidebarView)
  return (
    <div className="sideview" role="group" aria-label={t('왼쪽 목록에서 볼 것')}>
      <button type="button" className="sideview__btn" aria-pressed={view === 'terminals'} onClick={() => setView('terminals')}>
        <TerminalIcon size={14} />
        {t('터미널')}
        {view === 'files' && asks > 0 && (
          <span className="badge badge--approval" aria-label={t('허락 필요 {0}개', asks)}>
            {asks}
          </span>
        )}
      </button>
      <button type="button" className="sideview__btn" aria-pressed={view === 'files'} title={tKeys('이 프로젝트의 파일 보기 (Ctrl+Shift+E)')} onClick={() => setView('files')}>
        <FolderIcon size={14} />
        {t('파일')}
      </button>
    </div>
  )
}

function Projects({ entries, context }: { entries: SessionEntry[]; context: ContextReport }) {
  const workspace = useWorkspace((state) => state.workspace)
  const run = useWorkspace((state) => state.run)
  const views = useChat((state) => state.views)
  const runs = useRuns((state) => state.runs)
  const isGlobalShellActive = useUi((state) => state.isGlobalShellActive)
  const isCtrlHeld = useUi((state) => state.isCtrlHeld)
  const isAllGrid = useUi((state) => state.viewMode === 'grid' && state.gridScope === 'all')
  /** 사용자가 접어 둔 프로젝트 (나머지는 모두 펼친다) */
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const projects = workspace?.projects ?? []
  const centerTabId = isGlobalShellActive ? null : (centerTabOf(workspace, views)?.id ?? null)
  // Ctrl+숫자가 실제로 가는 탭과 같은 기준으로 번호를 매긴다. (전체 격자 보기에서는 모든 프로젝트)
  const numbers = isCtrlHeld && workspace ? shortcutNumbers(shortcutTargetTabs(workspace, isAllGrid, views)) : null

  function handleReorder(draggedId: string, targetId: string): void {
    const ids = moveBefore(projects.map((project) => project.id), draggedId, targetId)
    if (ids) void run({ type: 'reorderProjects', projectIds: ids })
  }

  return (
    <ul className="sidebar__list">
      {projects.map((project) => {
        const isActive = project.id === workspace?.activeProjectId
        const projectEntries = entries.filter((entry) => entry.tab.projectId === project.id)
        const orchestratorIds = projectEntries.filter((entry) => entry.tab.role === 'orchestrator').map((entry) => entry.tab.id)
        return (
          <ProjectItem
            key={project.id}
            project={project}
            entries={projectEntries}
            context={context}
            run={pickRun(runs, project.id, orchestratorIds)}
            isActive={isActive}
            isExpanded={!folded[project.id]}
            activeTabId={isActive ? centerTabId : null}
            numbers={numbers}
            onToggleExpand={() => setFolded((current) => ({ ...current, [project.id]: !current[project.id] }))}
            onReorder={handleReorder}
          />
        )
      })}
    </ul>
  )
}

/** 어느 프로젝트에서든 같은 PowerShell 하나 (닫을 수 없음). 보고 있을 때는 "다시 열기"가 나온다. */
function GlobalShellRow() {
  useLanguage()
  const isActive = useUi((state) => state.isGlobalShellActive)
  const showGlobalShell = useUi((state) => state.showGlobalShell)
  const state = tabStateOf(useSessionSnapshot(existingGlobalShell()))
  return (
    <div className={`session${isActive ? ' session--active' : ''}`}>
      <button
        type="button"
        className="session__open"
        aria-current={isActive ? 'true' : undefined}
        title={IS_MAC ? tKeys('터미널: 어느 프로젝트에서든 늘 쓸 수 있어요 (홈 폴더에서 시작) · Ctrl+`') : tKeys('PowerShell: 어느 프로젝트에서든 늘 쓸 수 있어요 (C:\\Windows\\System32에서 시작) · Ctrl+`')}
        onClick={showGlobalShell}
      >
        <span className={`session__dot session__dot--${state}`} aria-hidden="true" />
        <span className="session__name">{globalShellName()}</span>
      </button>
      {isActive && (
        <button
          type="button"
          className="session__close"
          title={t('{0} 다시 열기 (돌던 작업은 멈춰요)', globalShellName())}
          aria-label={t('{0} 다시 열기', globalShellName())}
          onClick={reopenGlobalShell}
        >
          ↻
        </button>
      )}
    </div>
  )
}
