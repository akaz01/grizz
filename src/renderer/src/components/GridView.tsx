import { memo, useEffect } from 'react'
import type { TerminalTab } from '../../../shared/workspace'
import { gridPlan, gridTabs, pageCount, pageOfTab, pageSlice, type GridSpot } from '../state/gridLayout'
import { isPushedChange } from '../state/pushedChange'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { existingSession } from '../terminal/sessionRegistry'
import { useSessionSnapshot } from '../terminal/useSessionSnapshot'
import { pickTabTitle } from '../terminal/terminalTitle'
import { useChat } from '../state/chatStore'
import { centerTabOf } from '../state/layout'
import { TAB_STATE_LABEL, tabStateOf } from '../state/tabState'
import { AttentionBadge, HelperMark, StatusDot } from './TabMarks'
import { TerminalFind } from './TerminalFind'
import { TerminalPane } from './TerminalPane'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/** 여러 터미널을 한 화면에 격자로 보여 준다. */
export function GridView() {
  useLanguage()
  const workspace = useWorkspace((state) => state.workspace)
  const scope = useUi((state) => state.gridScope)
  const page = useUi((state) => state.gridPage)
  const setGridPage = useUi((state) => state.setGridPage)
  const views = useChat((state) => state.views)
  // 지휘 채팅은 오른쪽 지휘석에 있으니 격자에는 터미널만
  const tabs = gridTabs(workspace, scope, views)
  const activeTabId = centerTabOf(workspace, views)?.id ?? null
  const lastPage = pageCount(tabs.length) - 1

  // 선택한 탭이 다른 쪽에 있으면 그 쪽으로 넘긴다. (단축키로 옮겼을 때 등)
  const activePage = activeTabId ? pageOfTab(tabs, activeTabId) : null
  useEffect(() => {
    if (activePage !== null && activePage !== page) setGridPage(activePage)
    else if (page > lastPage) setGridPage(lastPage)
  }, [activePage, page, lastPage, setGridPage])

  if (tabs.length === 0) {
    return <div className="empty">{t('열린 터미널이 없어요. 위쪽의 + 버튼으로 열어 보세요.')}</div>
  }
  const visible = pageSlice(tabs, Math.min(page, lastPage))
  // 열린 터미널 수만큼만 나눈다. 칸이 적은 줄은 칸을 넓혀 빈 칸을 남기지 않는다.
  const plan = gridPlan(visible.length)
  const projectNames = new Map(workspace?.projects.map((project) => [project.id, project.name]))

  return (
    <div
      className="grid"
      style={{
        gridTemplateColumns: `repeat(${plan.units}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${plan.rows.length}, minmax(0, 1fr))`
      }}
    >
      {visible.map((tab, index) => (
        <GridCell
          key={tab.id}
          tab={tab}
          {...plan.spots[index]}
          isActive={tab.id === activeTabId}
          projectName={projectNames.get(tab.projectId)}
        />
      ))}
    </div>
  )
}

/** 자리(row·column·span)는 gridPlan이 정한다 */
interface GridCellProps extends GridSpot {
  tab: TerminalTab
  isActive: boolean
  projectName?: string
}

const GridCell = memo(function GridCell({ tab, row, column, span, isActive, projectName }: GridCellProps) {
  useLanguage()
  const run = useWorkspace((state) => state.run)
  const setViewMode = useUi((state) => state.setViewMode)
  const session = existingSession(tab.id)
  const snapshot = useSessionSnapshot(session)
  const { status, activity, attention } = snapshot
  const state = tabStateOf(snapshot)
  const kind = tab.role === 'orchestrator' ? 'orchestrator' : tab.kind
  const title = pickTabTitle(tab, snapshot.autoTitle)

  // 선택된 칸이 되면 키보드 입력이 그 칸으로 가게 한다.
  useEffect(() => {
    if (isActive && !isPushedChange()) session?.focus()
  }, [isActive, session])

  if (!session) return null
  const select = (): void => {
    if (!isActive) void run({ type: 'setActive', projectId: tab.projectId, tabId: tab.id })
  }

  return (
    // 칸을 누르면 그 탭을 고른다. 키보드로는 Ctrl+숫자로 고르므로 마우스 편의 기능이다.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <section
      className={`cell cell--${tab.kind}${isActive ? ' cell--active' : ''}${state === 'ask' ? ' cell--ask' : ''}`}
      aria-label={`${projectName ? `${projectName} · ` : ''}${title}`}
      style={{ gridRow: row, gridColumn: `${column} / span ${span}` }}
      onMouseDown={select}
    >
      <header
        className="cell__header"
        title={t('더블클릭: 크게 보기')}
        onDoubleClick={() => {
          select()
          setViewMode('tabs')
        }}
      >
        <StatusDot status={status} activity={activity} />
        {tab.role === 'helper' && <HelperMark />}
        <span className={`cell__title cell__title--${kind}`}>{title}</span>
        {projectName && <span className="cell__project">{projectName}</span>}
        <span className="cell__spacer" />
        <span className={`cell__state cell__state--${state}`}>{t(TAB_STATE_LABEL[state])}</span>
        <AttentionBadge attention={attention} />
        <button
          type="button"
          className="cell__btn"
          title={t('크게 보기 (탭 보기로)')}
          aria-label={t('{0} 크게 보기', title)}
          onClick={() => {
            select()
            setViewMode('tabs')
          }}
        >
          ⤢
        </button>
        <button
          type="button"
          className="cell__btn cell__btn--close"
          title={t('닫기')}
          aria-label={t('{0} 닫기', title)}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={() => void run({ type: 'closeTab', tabId: tab.id })}
        >
          ×
        </button>
      </header>
      <div className="cell__body">
        {/* 아직 시작 안 한 탭은 자동으로 켜지 않는다. (격자를 열자마자 Claude 여러 개가 한꺼번에 켜지는 것 방지) */}
        <TerminalPane session={session} autoStart={false} focusOnAttach={isActive} />
        <TerminalFind session={session} />
        {status === 'idle' && (
          <button type="button" className="cell__start" onClick={() => session.start()}>
            {t('▶ 시작')}
          </button>
        )}
        {(status === 'exited' || status === 'error') && (
          <button type="button" className="cell__start" onClick={() => session.restart()}>
            {t('다시 시작')}
          </button>
        )}
      </div>
    </section>
  )
})
