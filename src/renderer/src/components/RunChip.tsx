import { useEffect, useRef, useState } from 'react'
import type { RunSummary, RunTaskSummary, RunTermSummary } from '../../../shared/ipc'
import { isChatTab } from '../state/layout'
import { useChat } from '../state/chatStore'
import { runOfProject, useRuns } from '../state/runStore'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { t, type TextKey } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

const STATUS_LABEL: Record<RunTaskSummary['status'], TextKey> = {
  waiting: '대기##task',
  running: '작업 중',
  done: '완료',
  failed: '실패',
  stopped: '멈춤'
}

/** 보조 터미널(Terminal)의 상태 글과 목록 줄의 색 */
const TERM_STATE: Record<RunTermSummary['state'], { label: TextKey; tone: string }> = {
  running: { label: '돌아감', tone: 'running' },
  exited: { label: '끝남', tone: 'stopped' }
}

function labelOf(task: RunTaskSummary): string {
  if (task.isAwaitingUser) return t('허락 필요')
  // 격리(별도 작업 폴더) 작업은 끝나도 합치기 전에는 원래 폴더에 보이지 않는다.
  if (task.status === 'done' && task.mergeState === 'pending') return t('합치기 전')
  if (task.mergeState === 'merged') return t('합침')
  if (task.mergeState === 'kept') return t('브랜치만 남김')
  return t(STATUS_LABEL[task.status])
}

/**
 * 탭 막대의 일꾼 칩: "일꾼 2/5 · 허락 1" (일하는 일꾼/전체 작업 · 허락을 기다리는 일꾼).
 * 일꾼 탭들은 탭 막대에 늘어놓지 않고 이 칩 하나로 묶는다. 누르면 작업 목록이 펼쳐지고 [보기]로 그 일꾼에게 간다.
 */
export function RunChip({ projectId }: { projectId: string | null }) {
  useLanguage()
  const run = useRuns((state) => runOfProject(state.runs, projectId))
  const [isOpen, setOpen] = useState(false)
  const rootRef = useRef<HTMLSpanElement>(null)

  // 바깥을 누르거나 Esc를 누르면 닫는다.
  useEffect(() => {
    if (!isOpen) return
    const onMouseDown = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [isOpen])

  // 작업이 없어도 Orchestrator가 연 터미널이 있으면 칩을 보인다. (목록에서 그 터미널로 갈 수 있게)
  if (!run || (run.tasks.length === 0 && run.terms.length === 0)) return null
  const running = run.tasks.filter((task) => task.status === 'running').length
  const awaiting = run.tasks.filter((task) => task.isAwaitingUser).length

  return (
    <span className="runchip" ref={rootRef}>
      <button
        type="button"
        className={`runchip__button${awaiting > 0 ? ' runchip__button--ask' : ''}`}
        aria-expanded={isOpen}
        title={t('Workers 진행 상황: 일하는 Workers / 전체 작업 · 허락을 기다리는 Workers (누르면 목록)')}
        onClick={() => setOpen((open) => !open)}
      >
        <span className="runchip__dot" aria-hidden="true" />
        Workers {running}/{run.tasks.length}
        {awaiting > 0 && <span className="runchip__ask"> · {t('허락 {0}', awaiting)}</span>} ▾
      </button>
      {isOpen && <RunPanel run={run} onDone={() => setOpen(false)} />}
    </span>
  )
}

function RunPanel({ run, onDone }: { run: RunSummary; onDone: () => void }) {
  useLanguage()
  const workspace = useWorkspace((state) => state.workspace)
  const runCommand = useWorkspace((state) => state.run)
  const views = useChat((state) => state.views)
  const setOrchPanelOpen = useUi((state) => state.setOrchPanelOpen)
  const running = run.tasks.filter((task) => task.status === 'running').length
  const isOpenTab = (tabId: string | null): tabId is string => !!tabId && !!workspace?.tabs.some((tab) => tab.id === tabId)

  const show = (tabId: string): void => {
    // 채팅으로 보는 지휘자는 오른쪽 지휘석에 있다.
    const tab = workspace?.tabs.find((candidate) => candidate.id === tabId)
    if (isChatTab(tab, views)) setOrchPanelOpen(true)
    else void runCommand({ type: 'setActive', projectId: run.projectId, tabId })
    onDone()
  }

  return (
    <div className="runpanel" role="dialog" aria-label={t('Workers 목록')}>
      <ul className="runpanel__list">
        {run.tasks.map((task) => (
          <li
            key={task.id}
            className={`runpanel__task runpanel__task--${task.isAwaitingUser ? 'ask' : task.mergeState === 'pending' ? 'pending' : task.status}`}
          >
            <span className="runpanel__status">{labelOf(task)}</span>
            <span className="runpanel__title" title={task.summary ?? task.reason ?? task.title}>
              <b>{task.id}</b> {task.title}
              {/* 일꾼 모델 배정 (같은 줄 안에. 맡긴 탭이면 없음) */}
              {task.model && <span className="runpanel__note"> · {task.model}</span>}
              {(task.summary ?? task.reason) && <span className="runpanel__note"> · {task.summary ?? task.reason}</span>}
            </span>
            {isOpenTab(task.workerTabId) && (
              <button type="button" className="runpanel__action" onClick={() => show(task.workerTabId as string)}>
                {t('보기')}
              </button>
            )}
          </li>
        ))}
        {run.terms.map((term) => (
          <li key={term.tabId} className={`runpanel__task runpanel__task--${TERM_STATE[term.state].tone}`}>
            <span className="runpanel__status">{t(TERM_STATE[term.state].label)}</span>
            <span className="runpanel__title" title={t('Orchestrator가 연 Terminal: {0}', term.title)}>
              <b>{term.term}</b> {term.title.slice(term.term.length).trim()}
              <span className="runpanel__note"> · Terminal</span>
            </span>
            {isOpenTab(term.tabId) && (
              <button type="button" className="runpanel__action" onClick={() => show(term.tabId)}>
                {t('보기')}
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="runpanel__foot">
        {isOpenTab(run.orchestratorTabId) && (
          <button type="button" className="runpanel__action" onClick={() => show(run.orchestratorTabId as string)}>
            {t('Orchestrator 보기')}
          </button>
        )}
        {running > 0 && (
          <button
            type="button"
            className="runpanel__action runpanel__action--danger"
            title={t('일하는 Workers를 모두 멈추고 그 탭들을 닫아요. Orchestrator에게도 알려요.')}
            onClick={() => {
              void window.multiterm.orchestration.stopAll(run.runId)
              onDone()
            }}
          >
            {t('모두 멈춤')}
          </button>
        )}
      </div>
    </div>
  )
}
