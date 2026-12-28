import { tKeys } from '../shortcuts/macKeys'
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { ChatDecision, ChatStatus } from '../../../shared/chat'
import type { RunTaskSummary } from '../../../shared/ipc'
import type { TerminalTab, WorkspaceState } from '../../../shared/workspace'
import { groupTools } from '../state/chatEntries'
import type { ChatItem } from '../state/chatItems'
import { useChat } from '../state/chatStore'
import { inProject, permissionText } from '../state/permissionText'
import { countAwaiting, splitRunTasks } from '../state/runList'
import { runOfProject, useRuns } from '../state/runStore'
import { useUi } from '../state/uiStore'
import { activeProjectOf, useWorkspace } from '../state/workspaceStore'
import { existingSession } from '../terminal/sessionRegistry'
import { ChatText } from './ChatText'
import { ToolGroupLine, ToolLine, toolLabel } from './ChatTools'
import { OrchestratorComposer } from './Composer'
import { ChevronIcon, PanelIcon, WarnIcon } from './icons'
import { KnotIcon } from './TabMarks'
import { t, type TextKey } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

const DECISION_LABEL: Record<ChatDecision | 'cancelled', TextKey> = {
  allow: '허락했어요',
  'allow-always': '이 대화에서는 계속 허락했어요',
  deny: '거절했어요',
  cancelled: '요청이 취소됐어요 (Orchestrator가 멈췄거나 꺼졌어요)'
}

const STATUS_TEXT: Record<ChatStatus, TextKey> = {
  off: '꺼져 있어요',
  starting: '켜는 중…',
  idle: '기다리는 중',
  busy: '일하는 중…',
  exited: '꺼졌어요',
  error: '멈췄어요'
}

const TASK_LABEL: Record<RunTaskSummary['status'], TextKey> = {
  waiting: '대기##task',
  running: '작업 중',
  done: '끝남',
  failed: '실패',
  stopped: '멈춤'
}

interface PermissionCardProps {
  item: Extract<ChatItem, { kind: 'permission' }>
  onDecide(decision: ChatDecision): void
}

/** 허락 카드: 무엇을 해도 되는지 한 문장 + 위험 정도. 답하면 한 줄로 접힌다. */
function PermissionCard({ item, onDecide }: PermissionCardProps) {
  useLanguage()
  const { permission, decision } = item
  const projectPath = useWorkspace((state) => activeProjectOf(state.workspace)?.path)
  const text = permissionText(permission.toolName, projectPath ? inProject(permission.summary, projectPath) : permission.summary)
  if (decision) {
    return (
      <div className={`chat-perm chat-perm--done chat-perm--${decision}`} role="group" aria-label={t('허락 요청')}>
        <span className="chat-perm__mark" aria-hidden="true">
          {decision === 'deny' ? '✕' : decision === 'cancelled' ? '–' : '✓'}
        </span>
        <span className="chat-perm__body">
          <span className="chat-perm__result">{t(DECISION_LABEL[decision])}</span>
          <span className="chat-perm__what" title={permission.summary}>
            {text.question}
          </span>
        </span>
      </div>
    )
  }
  return (
    <div className="chat-perm" role="group" aria-label={t('허락 요청')}>
      <div className="chat-perm__title">
        <WarnIcon size={14} />
        {t('허락이 필요해요')}
        <span className="chat-perm__tool">{toolLabel(permission.toolName)}</span>
      </div>
      <div className="chat-perm__question">
        {text.question}
        <span className={`chat-perm__risk chat-perm__risk--${text.risk}`}>{text.riskLabel}</span>
      </div>
      {text.showsSummary && <code className="chat-perm__summary">{permission.summary}</code>}
      {permission.concern && <div className="chat-perm__concern">{permission.concern}</div>}
      {permission.detail && permission.detail !== permission.summary && (
        // 여러 줄·잘림·다른 설정이 있으면 펼쳐 둔다. (첫 줄만 보고 허락하지 않게)
        <details className="chat-perm__detail" open={permission.isDetailImportant}>
          <summary>{t('자세히')}</summary>
          <pre>{permission.detail}</pre>
        </details>
      )}
      <div className="chat-perm__actions">
        <button type="button" className="chat-perm__deny" onClick={() => onDecide('deny')}>
          {t('거절')}
        </button>
        {permission.canAllowAlways && (
          <button type="button" onClick={() => onDecide('allow-always')} title={permission.concern ? t('이 대화가 끝날 때까지, 다시 고쳐도 이 스크립트는 묻지 않아요') : t('이 대화가 끝날 때까지 같은 종류의 요청은 묻지 않아요')}>
            {permission.concern ? t('이 대화 동안 허용') : t('이 대화에서는 계속 허락')}
          </button>
        )}
        <button type="button" className="chat-perm__allow" onClick={() => onDecide('allow')}>
          {permission.concern ? t('이번만') : t('허락')}
        </button>
      </div>
    </div>
  )
}

const ChatItemView = memo(function ChatItemView({ item, tabId }: { item: ChatItem; tabId: string }) {
  useLanguage()
  const decide = useChat((store) => store.decide)
  switch (item.kind) {
    case 'user':
      return <div className="chat__bubble chat__bubble--user">{item.text}</div>
    case 'assistant':
      return (
        <div className={`chat__bubble chat__bubble--ai${item.isStreaming ? ' chat__bubble--streaming' : ''}`}>
          <ChatText text={item.text} />
        </div>
      )
    case 'tool':
      return <ToolLine item={item} />
    case 'permission':
      return <PermissionCard item={item} onDecide={(decision) => decide(tabId, item.permission.requestId, decision)} />
    case 'notice':
      return <div className={`chat__notice chat__notice--${item.tone}`}>{item.text}</div>
  }
})

interface WorkerRowProps {
  task: RunTaskSummary
  workspace: WorkspaceState | null
  onOpen(tabId: string): void
}

/** 맡긴 작업 한 줄 (누르면 그 일꾼 화면으로) */
function WorkerRow({ task, workspace, onOpen }: WorkerRowProps) {
  const state = task.isAwaitingUser ? 'ask' : task.status
  const label = task.isAwaitingUser ? t('허락 필요') : t(TASK_LABEL[task.status])
  const workerTab = workspace?.tabs.find((tab) => tab.id === task.workerTabId)
  return (
    <li>
      <button
        type="button"
        className={`chat-run__task chat-run__task--${state}`}
        title={task.summary ?? task.reason ?? task.title}
        disabled={!workerTab}
        onClick={() => {
          if (workerTab) onOpen(workerTab.id)
        }}
      >
        <span className={`chat-run__dot chat-run__dot--${workerTab?.kind ?? 'none'}`} aria-hidden="true" />
        <span className="chat-run__title">{task.title}</span>
        <span className="chat-run__state">{label}</span>
      </button>
    </li>
  )
}

/** 지휘가 맡긴 작업들. 제목 줄을 누르면 모두 접히고, 끝난 일은 한 줄로 모인다. (대화를 밀어내지 않게) */
function WorkerList({ projectId }: { projectId: string }) {
  useLanguage()
  const run = useRuns((state) => runOfProject(state.runs, projectId))
  const workspace = useWorkspace((state) => state.workspace)
  const runCommand = useWorkspace((state) => state.run)
  const isOpen = useUi((state) => state.isRunListOpen)
  const setRunListOpen = useUi((state) => state.setRunListOpen)
  const isDoneOpen = useUi((state) => state.isRunDoneOpen)
  const setRunDoneOpen = useUi((state) => state.setRunDoneOpen)
  if (!run || run.tasks.length === 0) return null
  const running = run.tasks.filter((task) => task.status === 'running').length
  const awaiting = countAwaiting(run.tasks)
  const { shown, folded } = splitRunTasks(run.tasks)
  const row = (task: RunTaskSummary) => (
    <WorkerRow key={task.id} task={task} workspace={workspace} onOpen={(tabId) => void runCommand({ type: 'setActive', projectId, tabId })} />
  )
  return (
    <section className="chat-run" aria-label={t('Workers 진행 상황')}>
      <button type="button" className="chat-run__head" aria-expanded={isOpen} onClick={() => setRunListOpen(!isOpen)}>
        <ChevronIcon size={14} className="chat-run__chev" />
        Workers
        <span className="chat-run__count">
          {!isOpen && awaiting > 0 && <b className="chat-run__ask">{t('허락 필요 {0}', awaiting)}</b>}
          {t('{0}/{1} 진행 중', running, run.tasks.length)}
        </span>
      </button>
      {isOpen && (
        <ul className="chat-run__list">
          {shown.map(row)}
          {folded.length > 0 && (
            <li>
              <button type="button" className="chat-run__task chat-run__fold" aria-expanded={isDoneOpen} onClick={() => setRunDoneOpen(!isDoneOpen)}>
                <ChevronIcon size={14} className="chat-run__chev" />
                {t('끝난 일 {0}개', folded.length)}
              </button>
            </li>
          )}
          {isDoneOpen && folded.map(row)}
        </ul>
      )}
    </section>
  )
}

/** 오른쪽 지휘석: 지휘자와의 대화, 일꾼 진행, 허락 카드, 모델 고르기, 지휘자 입력칸 */
export function OrchestratorPanel({ tab }: { tab: TerminalTab }) {
  useLanguage()
  const chat = useChat((store) => store.chats[tab.id])
  const open = useChat((store) => store.open)
  const restart = useChat((store) => store.restart)
  const interrupt = useChat((store) => store.interrupt)
  const send = useChat((store) => store.send)
  const setView = useChat((store) => store.setView)
  const runCommand = useWorkspace((state) => state.run)
  const setOrchPanelOpen = useUi((state) => state.setOrchPanelOpen)
  const listRef = useRef<HTMLDivElement>(null)
  const isAtBottomRef = useRef(true)

  useEffect(() => {
    void open(tab.id)
  }, [open, tab.id])

  // 맨 아래를 보고 있었으면 새 글이 올 때 따라 내려간다. (위로 올려 읽는 중이면 그대로)
  useLayoutEffect(() => {
    const list = listRef.current
    if (list && isAtBottomRef.current) list.scrollTop = list.scrollHeight
  }, [chat?.items])

  const status = chat?.status ?? 'off'
  const items = chat?.items
  const entries = useMemo(() => groupTools(items ?? []), [items])

  /** 같은 대화를 가운데 터미널 탭으로 본다. (지휘석에서는 빠진다) */
  const showTerminal = (): void => {
    window.multiterm.chat.stop(tab.id)
    const session = existingSession(tab.id)
    if (session && session.getSnapshot().status !== 'idle') session.restart()
    setView(tab.id, 'terminal')
    void runCommand({ type: 'setActive', projectId: tab.projectId, tabId: tab.id })
  }

  return (
    <aside className="orch" aria-label="Orchestrator">
      {/* 창 제목줄을 겸한다: 빈 곳을 끌면 창이 움직이고, 오른쪽 끝은 Windows 창 버튼 자리 */}
      <div className="orch__head titlebar-drag">
        <KnotIcon size={16} />
        <b className="orch__name">Orchestrator</b>
        <span className={`chat__status chat__status--${status}`} title={t(STATUS_TEXT[status])}>{t(STATUS_TEXT[status])}</span>
        <span className="orch__spacer" />
        <button
          type="button"
          className="icon-btn"
          aria-label={t('Orchestrator 패널 닫기')}
          title={tKeys('Orchestrator 패널 닫기: 위쪽 줄 오른쪽 끝 단추로 다시 열어요 (Ctrl+Shift+O)')}
          onClick={() => {
            setOrchPanelOpen(false)
            // 누른 단추가 사라지므로, 키보드 위치를 위쪽 줄의 열기 단추로 옮긴다.
            requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.orchopen')?.focus())
          }}
        >
          <PanelIcon side="right" />
        </button>
      </div>
      <WorkerList projectId={tab.projectId} />
      <div
        className="chat__list"
        ref={listRef}
        onScroll={(event) => {
          const list = event.currentTarget
          isAtBottomRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 40
        }}
      >
        {entries.length === 0 && (
          <div className="chat__empty">
            <KnotIcon size={40} />
            <b>{t('Orchestrator에게 할 일을 말해 주세요.')}</b>
            <span>{t('예: “로그인 기능을 만들고 테스트까지 해 줘” — Orchestrator가 일을 나눠 Workers에게 맡기고 결과를 모아 알려 줘요.')}</span>
          </div>
        )}
        {entries.map((entry) =>
          entry.kind === 'tools' ? <ToolGroupLine key={entry.id} group={entry} /> : <ChatItemView key={entry.id} item={entry} tabId={tab.id} />
        )}
      </div>
      <div className="orch__input">
        <OrchestratorComposer
          key={`chat-${tab.id}`}
          tabId={tab.id}
          projectId={tab.projectId}
          status={status}
          onSend={(text) => send(tab.id, text)}
          onStop={() => interrupt(tab.id)}
          onRestart={() => void restart(tab.id)}
          onShowTerminal={showTerminal}
        />
      </div>
    </aside>
  )
}
