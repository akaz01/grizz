import { openTab } from '../state/openTab'
import { sinceOf } from '../state/sessionClock'
import { useSettings } from '../state/settingsStore'
import { useWorkspace } from '../state/workspaceStore'
import { taskMarkOf, taskProgress, type TaskMark, type WorkerRow } from '../state/sidebarModel'
import { moveRowFocus } from './moveRowFocus'
import { Elapsed } from './SidebarParts'
import { useReveal } from './useReveal'
import { t, type TextKey } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

const MARK_ORDER: readonly TaskMark[] = ['done', 'busy', 'ask', 'wait', 'fail']

/** Orchestrator 아래: 진행 막대와 Workers 작업 (작업 이름으로, 맡은 탭이 열려 있으면 누르면 그 탭으로) */
export function WorkerTree({ rows, activeTabId, numbers }: { rows: WorkerRow[]; activeTabId: string | null; numbers: Map<string, number> | null }) {
  useLanguage()
  const progress = taskProgress(rows)
  return (
    <>
      <li className="workers__progress">
        <span>
          {t('작업 {0}/{1}', progress.done, rows.length)}
        </span>
        <span className="workers__bar" aria-hidden="true">
          {MARK_ORDER.map((mark) =>
            progress[mark] > 0 ? <i key={mark} className={`workers__seg workers__seg--${mark}`} style={{ flexGrow: progress[mark] }} /> : null
          )}
        </span>
      </li>
      {rows.map((row) => (
        <WorkerItem
          key={row.task.id}
          row={row}
          isActive={!!row.entry && row.entry.tab.id === activeTabId}
          number={row.entry ? numbers?.get(row.entry.tab.id) : undefined}
        />
      ))}
    </>
  )
}

/** 작업 상태 글자 */
function TaskMarkText({ mark, since }: { mark: TaskMark; since: number | null }) {
  useLanguage()
  if (mark === 'done') return <span className="session__state session__state--done">{t('끝남')}</span>
  if (mark === 'ask') return <span className="session__state session__state--ask">{t('허락 필요')}</span>
  if (mark === 'fail') return <span className="session__state">{t('멈춤')}</span>
  if (mark === 'wait') return <span className="sr-only">{t('기다리는 중')}</span>
  return (
    <span className="session__state">
      <span className="sr-only">{t('작업 중')}{' '}</span>
      <Elapsed since={since} />
    </span>
  )
}

/** 작업 상태를 목록 점의 색으로 */
const DOT_OF_MARK: Record<TaskMark, string> = { done: 'done', busy: 'busy', ask: 'ask', wait: 'off', fail: 'stopped' }

/** 전문가형: 따로 일한(격리) 작업의 git 가지 상태 */
const MERGE_LABEL: Record<'pending' | 'merged' | 'kept', TextKey> = { pending: '합치기 전', merged: '합침', kept: '가지만 남김' }

function WorkerItem({ row, isActive, number }: { row: WorkerRow; isActive: boolean; number: number | undefined }) {
  useLanguage()
  const mark = taskMarkOf(row)
  const run = useWorkspace((state) => state.run)
  const ref = useReveal<HTMLLIElement>(isActive)
  const isExpert = useSettings((state) => state.settings.expertMode)
  const merge = isExpert && row.task.mergeState !== 'none' ? t(MERGE_LABEL[row.task.mergeState]) : null
  const title = `${row.task.id} ${row.task.title}`
  const content = (
    <>
      {number === undefined ? (
        <span className={`session__dot session__dot--${DOT_OF_MARK[mark]}`} aria-hidden="true" />
      ) : (
        <span className="session__num" aria-hidden="true">
          {number}
        </span>
      )}
      <span className="worker__id">{row.task.id}</span>
      <span className="session__name">{row.task.title}</span>
      {merge && <span className="worker__merge">{merge}</span>}
      <TaskMarkText mark={mark} since={row.entry ? sinceOf(row.entry.tab.id) : null} />
    </>
  )
  const entry = row.entry
  return (
    <li ref={ref} className={`session session--worker${isActive ? ' session--active' : ''}${mark === 'wait' ? ' session--off' : ''}`}>
      {entry ? (
        <button type="button" className="session__open" title={title} aria-current={isActive ? 'true' : undefined} onClick={() => openTab(entry.tab)} onKeyDown={moveRowFocus}>
          {content}
        </button>
      ) : (
        <div className="session__open session__open--idle" title={title}>
          {content}
        </div>
      )}
      {entry && (
        <button type="button" className="session__close" title={t('닫기')} aria-label={t('{0} 닫기', title)} onClick={() => void run({ type: 'closeTab', tabId: entry.tab.id })}>
          ×
        </button>
      )}
    </li>
  )
}
