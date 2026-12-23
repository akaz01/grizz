import { memo, useState } from 'react'
import type { ContextReport, ContextUse } from '../../../shared/context'
import type { RunSummary } from '../../../shared/ipc'
import type { Project, TerminalTab } from '../../../shared/workspace'
import { contextText } from '../state/contextText'
import { openTab } from '../state/openTab'
import { DRAG_PROJECT, dragTabType, moveBefore } from '../state/reorder'
import { sinceOf } from '../state/sessionClock'
import { groupSessions, type SessionEntry } from '../state/sidebarModel'
import { countStates, TAB_STATE_LABEL, type TabState } from '../state/tabState'
import { tabsOf, useWorkspace } from '../state/workspaceStore'
import { ATTENTION_LABEL } from '../terminal/useSessionSnapshot'
import { useTabTitle } from '../terminal/useTabTitle'
import { ContextRing } from './ContextRing'
import { dragOrderProps } from './dragOrderProps'
import { CheckIcon, ChevronIcon } from './icons'
import { moveRowFocus } from './moveRowFocus'
import { RenameInput } from './RenameInput'
import { Elapsed } from './SidebarParts'
import { HelperMark, KnotIcon, TaskMark } from './TabMarks'
import { useReveal } from './useReveal'
import { WorkerTree } from './WorkerTree'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

interface ProjectItemProps {
  project: Project
  entries: SessionEntry[]
  context: ContextReport
  run: RunSummary | undefined
  isActive: boolean
  isExpanded: boolean
  /** 이 프로젝트에서 가운데에 보이는 탭 (목록에서 강조) */
  activeTabId: string | null
  /** Ctrl을 누르고 있을 때 보일 단축키 번호 */
  numbers: Map<string, number> | null
  onToggleExpand: () => void
  onReorder: (draggedId: string, targetId: string) => void
}

/** 프로젝트 하나: 작은 제목과 그 아래 터미널 줄들 */
export function ProjectItem({ project, entries, context, run, isActive, isExpanded, activeTabId, numbers, onToggleExpand, onReorder }: ProjectItemProps) {
  useLanguage()
  const runCommand = useWorkspace((state) => state.run)
  const [isEditing, setEditing] = useState(false)
  const [isConfirming, setConfirming] = useState(false)
  const groups = groupSessions(entries, run)

  function finishRename(name: string | null): void {
    setEditing(false)
    if (name) void runCommand({ type: 'renameProject', projectId: project.id, name })
  }

  const row = (entry: SessionEntry): React.JSX.Element => (
    <SessionRow
      key={entry.tab.id}
      tab={entry.tab}
      state={entry.state}
      since={sinceOf(entry.tab.id)}
      context={context[entry.tab.id]}
      isActive={entry.tab.id === activeTabId}
      number={numbers?.get(entry.tab.id)}
    />
  )

  if (isConfirming) {
    return (
      <li className="project project--confirm">
        <span>{t('“{0}”을(를) 목록에서 뺄까요? 폴더는 지우지 않아요.', project.name)}</span>
        <div className="project__confirm-actions">
          <button type="button" className="danger" onClick={() => void runCommand({ type: 'removeProject', projectId: project.id })}>
            {t('빼기')}
          </button>
          <button type="button" onClick={() => setConfirming(false)}>
            {t('취소')}
          </button>
        </div>
      </li>
    )
  }

  return (
    <li className={`project${isActive ? ' project--active' : ''}`}>
      {/* 끌기·안내는 제목 줄에만 (아래 터미널 줄을 끌어도 프로젝트 순서가 바뀌지 않게) */}
      <div
        className="project__row"
        title={t('{0}\n(더블클릭: 이름 바꾸기 · 끌기: 순서 바꾸기)', project.path)}
        {...dragOrderProps(DRAG_PROJECT, project.id, !isEditing, onReorder)}
      >
        {isEditing ? (
          <RenameInput className="project__rename" label={t('프로젝트 이름')} name={project.name} onFinish={finishRename} />
        ) : (
          <button
            type="button"
            className="project__name"
            onClick={() => void runCommand({ type: 'setActive', projectId: project.id, tabId: null })}
            onDoubleClick={() => setEditing(true)}
          >
            <span className="project__label">{project.name}</span>
            {/* 접어 두면 안쪽 줄이 안 보이므로 가장 급한 것 하나를 제목 옆에 */}
            {!isExpanded && <ProjectSummary states={entries.map((entry) => entry.state)} />}
          </button>
        )}
        <button type="button" className="project__btn project__btn--remove" aria-label={t('{0} 목록에서 빼기', project.name)} onClick={() => setConfirming(true)}>
          ×
        </button>
        {entries.length > 0 && (
          <button
            type="button"
            className={`project__btn${isExpanded ? '' : ' project__btn--folded'}`}
            aria-label={`${project.name} ${isExpanded ? t('접기') : t('펼치기')}`}
            aria-expanded={isExpanded}
            onClick={onToggleExpand}
          >
            <ChevronIcon size={14} />
          </button>
        )}
      </div>
      {isExpanded && entries.length > 0 && (
        <ul className="project__sessions">
          {groups.orchestrator && row(groups.orchestrator)}
          {groups.workers.length > 0 && <WorkerTree rows={groups.workers} activeTabId={activeTabId} numbers={numbers} />}
          {groups.sessions.map(row)}
        </ul>
      )}
    </li>
  )
}

/** 접은 프로젝트의 가장 급한 것 하나 (허락 필요는 금색 배지, 일하는 탭 수, 끝남) */
function ProjectSummary({ states }: { states: TabState[] }) {
  useLanguage()
  const counts = countStates(states)
  if (counts.ask > 0) {
    return (
      <span className="badge badge--approval" title={t(ATTENTION_LABEL.approval)} aria-label={t('허락 필요 {0}개', counts.ask)}>
        {t('허락 {0}', counts.ask)}
      </span>
    )
  }
  if (counts.busy > 0) return <span className="session__state">{t('작업 중 {0}', counts.busy)}</span>
  if (counts.done > 0) {
    return (
      <span className="session__state session__state--done" title={t(ATTENTION_LABEL.done)} aria-label={t(ATTENTION_LABEL.done)}>
        <CheckIcon size={12} />
      </span>
    )
  }
  return null
}

interface SessionRowProps {
  tab: TerminalTab
  state: TabState
  /** 그 상태가 된 시각 */
  since: number | null
  context: ContextUse | undefined
  isActive: boolean
  number: number | undefined
}

function reorderTabs(projectId: string, draggedId: string, targetId: string): void {
  const { workspace, run } = useWorkspace.getState()
  const ids = moveBefore(tabsOf(workspace, projectId).map((tab) => tab.id), draggedId, targetId)
  if (ids) void run({ type: 'reorderTabs', projectId, tabIds: ids })
}

/**
 * 터미널 한 줄: 상태 점(Ctrl을 누르면 번호) · 이름 · 일이 있을 때만 상태. 누르면 그 터미널로 간다.
 * 터미널 하나의 상태가 바뀔 때 나머지 줄은 다시 그리지 않는다. (memo)
 */
const SessionRow = memo(function SessionRow({ tab, state, since, context, isActive, number }: SessionRowProps) {
  useLanguage()
  const run = useWorkspace((store) => store.run)
  const title = useTabTitle(tab)
  const [isEditing, setEditing] = useState(false)
  const ref = useReveal<HTMLLIElement>(isActive)
  const isOff = state === 'off' || state === 'stopped'
  const use = isOff ? undefined : context

  function finishRename(name: string | null): void {
    setEditing(false)
    if (name) void run({ type: 'renameTab', tabId: tab.id, title: name })
  }

  const mark = <SessionMark tab={tab} state={state} use={use} number={number} />
  return (
    <li
      ref={ref}
      className={`session${isActive ? ' session--active' : ''}${isOff ? ' session--off' : ''}`}
      title={[`${title} · ${t(TAB_STATE_LABEL[state])}`, use && contextText(use), t('더블클릭: 이름 바꾸기 · 끌기: 순서 바꾸기')].filter(Boolean).join('\n')}
      {...dragOrderProps(dragTabType(tab.projectId), tab.id, !isEditing, (dragged, target) => reorderTabs(tab.projectId, dragged, target))}
    >
      {isEditing ? (
        <span className="session__open">
          {mark}
          <RenameInput className="tab__rename" label={t('탭 이름')} name={title} onFinish={finishRename} />
        </span>
      ) : (
        <button type="button" className="session__open" aria-current={isActive ? 'true' : undefined} onClick={() => openTab(tab)} onDoubleClick={() => setEditing(true)} onKeyDown={moveRowFocus}>
          {mark}
          {tab.role === 'helper' && <HelperMark />}
          <span className="session__name">
            {title}
            {isOff && <span className="sr-only"> {t(TAB_STATE_LABEL[state])}</span>}
          </span>
          {tab.isAdopted && <TaskMark taskId={tab.taskId} />}
          <StateText state={state} since={since} />
        </button>
      )}
      <button type="button" className="session__close" title={t('닫기')} aria-label={t('{0} 닫기', title)} onClick={() => void run({ type: 'closeTab', tabId: tab.id })}>
        ×
      </button>
    </li>
  )
})

/** 줄 맨 앞: 상태 색 점. 지휘자는 매듭, Ctrl을 누르고 있으면 단축키 번호 */
function SessionMark({ tab, state, use, number }: { tab: TerminalTab; state: TabState; use: ContextUse | undefined; number: number | undefined }) {
  if (number !== undefined) {
    return (
      <span className="session__num" aria-hidden="true">
        {number}
      </span>
    )
  }
  if (tab.role === 'orchestrator') return <KnotIcon size={12} />
  return (
    <ContextRing use={use}>
      <span className={`session__dot session__dot--${state}`} aria-hidden="true" />
    </ContextRing>
  )
}

/** 일이 있을 때만 오른쪽에: 4분(작업 중) · 허락 필요 · 끝남. 기다리는 중이거나 꺼진 것은 말이 없다. */
function StateText({ state, since }: { state: TabState; since: number | null }) {
  useLanguage()
  if (state === 'ask') return <span className="session__state session__state--ask">{t('허락 필요')}</span>
  if (state === 'done') return <span className="session__state session__state--done">{t('끝남')}</span>
  if (state !== 'busy') return null
  return (
    <span className="session__state">
      <span className="sr-only">{t('작업 중')}{' '}</span>
      <Elapsed since={since} />
    </span>
  )
}
