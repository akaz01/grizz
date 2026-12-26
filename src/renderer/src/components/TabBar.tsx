import { keysOf, tKeys } from '../shortcuts/macKeys'
import type { TerminalTab } from '../../../shared/workspace'
import { useChat } from '../state/chatStore'
import { gridTabs, pageCount } from '../state/gridLayout'
import { centerTabOf, chatTabOf } from '../state/layout'
import { showOrchestrator } from '../state/openTab'
import { runOfProject, useRuns } from '../state/runStore'
import { useUi } from '../state/uiStore'
import { activeProjectOf, useWorkspace } from '../state/workspaceStore'
import { useTabTitle } from '../terminal/useTabTitle'
import { GitSummary } from './GitSummary'
import { GridIcon, PlusIcon, ShieldIcon } from './icons'
import { RunChip } from './RunChip'
import { TabStrip } from './TabStrip'
import { globalShellName } from '../../../shared/settings'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

interface TabBarProps {
  /** 왼쪽 목록을 펼쳐 두었는지 (펼치면 지금 터미널의 이름만, 접으면 탭들을 보여 준다) */
  isSidebarOpen: boolean
}

/**
 * 위쪽 한 줄(창 제목줄을 겸함): 지금 터미널 이름 또는 탭들 ··· Workers 칩 · 새 터미널(+) · 격자 · Orchestrator 단추.
 * 같은 이름이 목록과 탭에 두 번 나오지 않게 둘 중 하나만 보인다.
 * 빈 곳을 끌면 창이 움직인다. 오른쪽 끝은 Windows 창 버튼 자리라 비워 둔다. (따로 줄을 늘리지 않는다)
 */
export function TabBar({ isSidebarOpen }: TabBarProps) {
  useLanguage()
  const workspace = useWorkspace((state) => state.workspace)
  const views = useChat((state) => state.views)
  const project = activeProjectOf(workspace)
  const isOrchPanelOpen = useUi((state) => state.isOrchPanelOpen)
  const chatTab = chatTabOf(workspace, project?.id ?? null, views)

  return (
    <nav className="tabbar titlebar-drag" aria-label={t('터미널 탭')}>
      {isSidebarOpen ? (
        <CurrentTitle />
      ) : (
        <>
          {project && (
            <span className="tabbar__project" title={project.path}>
              {project.name}
            </span>
          )}
          <TabStrip />
        </>
      )}
      {project && <GitSummary projectId={project.id} />}
      <span className="tabbar__spacer" />
      {project && <RunChip projectId={project.id} />}
      {project && <NewTerminalButton projectId={project.id} />}
      {project && <ViewControls />}
      {project && !(chatTab && isOrchPanelOpen) && <OrchestratorButton projectId={project.id} chatTabId={chatTab?.id ?? null} />}
    </nav>
  )
}

/** 지금 보고 있는 것의 이름: 터미널, 격자면 프로젝트(또는 전체) */
function CurrentTitle() {
  useLanguage()
  const workspace = useWorkspace((state) => state.workspace)
  const views = useChat((state) => state.views)
  const isGlobalShellActive = useUi((state) => state.isGlobalShellActive)
  const isGrid = useUi((state) => state.viewMode === 'grid')
  const gridScope = useUi((state) => state.gridScope)
  const tab = centerTabOf(workspace, views)
  if (isGlobalShellActive) return <span className="tabbar__title">{globalShellName()}</span>
  if (isGrid) return <span className="tabbar__title">{gridScope === 'all' ? t('모든 프로젝트') : activeProjectOf(workspace)?.name}</span>
  return tab ? <TabTitle tab={tab} /> : <span className="tabbar__title">{activeProjectOf(workspace)?.name}</span>
}

function TabTitle({ tab }: { tab: TerminalTab }) {
  const title = useTabTitle(tab)
  return (
    <span className="tabbar__title" title={title}>
      {title}
    </span>
  )
}

/** 누르면 바로 새 터미널. (어느 AI를 쓸지는 터미널에서 사용자가 정한다) */
function NewTerminalButton({ projectId }: { projectId: string }) {
  useLanguage()
  const run = useWorkspace((state) => state.run)
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={t('새 터미널')}
      title={tKeys('새 터미널 (Ctrl+Shift+1)')}
      onClick={() => void run({ type: 'createTab', projectId, kind: 'shell' })}
    >
      <PlusIcon />
    </button>
  )
}

/**
 * Orchestrator 단추: 위쪽 줄 오른쪽 끝(격자 단추 옆)에 늘 같은 자리, 글자로 이름을 보인다. (지휘석이 펼쳐져 있을 때만 숨김)
 * 누르면 지휘석을 펴고, 지휘자가 없으면 새로 시작한다. 지휘석을 접어 두어도 허락을 기다리는 수는 여기서 보인다.
 */
function OrchestratorButton({ projectId, chatTabId }: { projectId: string; chatTabId: string | null }) {
  useLanguage()
  const chatAsks = useChat(
    (store) => (chatTabId ? store.chats[chatTabId]?.items.filter((item) => item.kind === 'permission' && !item.decision).length : 0) ?? 0
  )
  const workerAsks = useRuns((state) => runOfProject(state.runs, projectId)?.tasks.filter((task) => task.isAwaitingUser).length ?? 0)
  const asks = chatAsks + workerAsks
  const isAcceptingAll = useWorkspace((state) => state.workspace?.tabs.some((tab) => tab.projectId === projectId && tab.role === 'orchestrator' && tab.autoAccept === 'all') ?? false)
  const hint = chatTabId ? t('Orchestrator 패널 열기') : t('Orchestrator 열기 (없으면 새로 시작)')
  return (
    <button
      type="button"
      className={`orchopen${asks > 0 ? ' orchopen--ask' : ''}`}
      aria-label={asks > 0 ? t('{0} (허락 {1})', hint, asks) : hint}
      title={`${hint} (${keysOf('Ctrl+Shift+O')})${isAcceptingAll ? `\n${t('모두 자동 수락이 켜져 있어요')}` : ''}`}
      onClick={() => showOrchestrator(projectId)}
    >
      <span>Orchestrator</span>
      {isAcceptingAll && (
        <span className="orchopen__all" role="img" aria-label={t('모두 자동 수락이 켜져 있어요')}>
          <ShieldIcon size={13} />
        </span>
      )}
      {asks > 0 && <span className="badge badge--approval">{asks}</span>}
    </button>
  )
}

/** 격자 보기 켜고 끄기 + (격자일 때만) 범위·쪽 조절. 같은 줄 안에서만 보인다. */
function ViewControls() {
  useLanguage()
  const workspace = useWorkspace((state) => state.workspace)
  const views = useChat((state) => state.views)
  const { viewMode, gridScope, gridPage, toggleGrid, setGridScope, setGridPage } = useUi()
  const isGrid = viewMode === 'grid'
  const pages = pageCount(gridTabs(workspace, gridScope, views).length)

  return (
    <span className="viewctl">
      <button
        type="button"
        className={`icon-btn viewctl__grid${isGrid ? ' icon-btn--on' : ''}`}
        aria-label={t('격자 보기')}
        aria-pressed={isGrid}
        title={tKeys('격자 보기: 여러 터미널을 한 화면에 (Ctrl+Shift+G)')}
        onClick={toggleGrid}
      >
        <GridIcon />
      </button>
      {isGrid && (
        <>
          <button
            type="button"
            className={`viewctl__btn${gridScope === 'project' ? ' viewctl__btn--on' : ''}`}
            aria-pressed={gridScope === 'project'}
            title={t('이 프로젝트의 탭만 한눈에')}
            onClick={() => setGridScope('project')}
          >
            {t('이 프로젝트')}
          </button>
          <button
            type="button"
            className={`viewctl__btn${gridScope === 'all' ? ' viewctl__btn--on' : ''}`}
            aria-pressed={gridScope === 'all'}
            title={t('모든 프로젝트의 탭을 한눈에')}
            onClick={() => setGridScope('all')}
          >
            {t('전체')}
          </button>
          {pages > 1 && (
            <span className="viewctl__pager">
              <button type="button" className="viewctl__btn" aria-label={t('이전 쪽')} disabled={gridPage === 0} onClick={() => setGridPage(gridPage - 1)}>
                ‹
              </button>
              {gridPage + 1}/{pages}
              <button
                type="button"
                className="viewctl__btn"
                aria-label={t('다음 쪽')}
                disabled={gridPage >= pages - 1}
                onClick={() => setGridPage(gridPage + 1)}
              >
                ›
              </button>
            </span>
          )}
        </>
      )}
    </span>
  )
}
