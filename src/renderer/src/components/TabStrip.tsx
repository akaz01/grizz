import { tKeys } from '../shortcuts/macKeys'
// 왼쪽 목록을 접었을 때 위쪽 줄에 나오는 탭들 (목록을 펴면 목록이 이 일을 대신한다)
import { useState, type KeyboardEvent } from 'react'
import type { ContextUse } from '../../../shared/context'
import type { TerminalTab } from '../../../shared/workspace'
import { useChat } from '../state/chatStore'
import { centerTabOf, stripTabs } from '../state/layout'
import { dragTabType, moveBefore } from '../state/reorder'
import { contextText } from '../state/contextText'
import { useAiContext } from '../state/statusHooks'
import { useUi } from '../state/uiStore'
import { activeProjectOf, tabsOf, useWorkspace } from '../state/workspaceStore'
import { existingGlobalShell, existingSession, reopenGlobalShell } from '../terminal/sessionRegistry'
import { pickTabTitle } from '../terminal/terminalTitle'
import { useSessionSnapshot } from '../terminal/useSessionSnapshot'
import { ContextRing } from './ContextRing'
import { dragOrderProps } from './dragOrderProps'
import { PinIcon } from './icons'
import { RenameInput } from './RenameInput'
import { AttentionBadge, HelperMark, KnotIcon, StatusDot, TaskMark } from './TabMarks'
import { useReveal } from './useReveal'
import { IS_MAC } from '../../../shared/platform'
import { globalShellName } from '../../../shared/settings'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/**
 * 키보드로 탭 고르기: Enter·Space는 그 탭으로 바꾸고, ←→는 옆 탭으로 초점만 옮긴다.
 * 탭 안의 이름 칸·버튼에서 친 키는 건드리지 않는다. (이름을 바꾸다 친 Enter·Space가 그대로 들어가게)
 */
function handleTabKey(event: KeyboardEvent<HTMLDivElement>, activate: () => void): void {
  if (event.target !== event.currentTarget) return
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    activate()
    return
  }
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  const tabs = [...(event.currentTarget.closest('[role="tablist"]')?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])]
  const next = tabs[tabs.indexOf(event.currentTarget) + (event.key === 'ArrowRight' ? 1 : -1)]
  next?.focus()
}

/** PowerShell · 보고 있는 프로젝트의 탭들 */
export function TabStrip() {
  const workspace = useWorkspace((state) => state.workspace)
  const run = useWorkspace((state) => state.run)
  const views = useChat((state) => state.views)
  const isGlobalShellActive = useUi((state) => state.isGlobalShellActive)
  const project = activeProjectOf(workspace)
  const tabs = tabsOf(workspace, project?.id)
  const center = centerTabOf(workspace, views)
  const strip = stripTabs(tabs, views, center?.id ?? null)
  const context = useAiContext(strip.filter((tab) => tab.agentSessionId).length)

  function handleReorder(draggedId: string, targetId: string): void {
    if (!project) return
    const ids = moveBefore(tabs.map((tab) => tab.id), draggedId, targetId)
    if (ids) void run({ type: 'reorderTabs', projectId: project.id, tabIds: ids })
  }

  return (
    <div className="tabbar__tabs" role="tablist">
      <GlobalShellTab />
      {strip.length > 0 && <span className="tabbar__divider" aria-hidden="true" />}
      {strip.map((tab) => (
        <TabItem key={tab.id} tab={tab} context={context[tab.id]} isActive={!isGlobalShellActive && tab.id === center?.id} onReorder={handleReorder} />
      ))}
    </div>
  )
}

/**
 * 탭 막대 맨 앞의 PowerShell 탭: 어느 프로젝트에서든 같은 PowerShell 하나 (닫을 수 없음).
 * 보고 있을 때 핀 자리에 "다시 열기"가 나온다. (멈췄거나 꼬였을 때 새 PowerShell로)
 */
function GlobalShellTab() {
  useLanguage()
  const isActive = useUi((state) => state.isGlobalShellActive)
  const showGlobalShell = useUi((state) => state.showGlobalShell)
  const { status, activity } = useSessionSnapshot(existingGlobalShell())

  return (
    <div
      className={`tab tab--global${isActive ? ' tab--active' : ''}`}
      role="tab"
      aria-selected={isActive}
      tabIndex={isActive ? 0 : -1}
      title={IS_MAC ? tKeys('터미널: 어느 프로젝트에서든 늘 쓸 수 있어요 (홈 폴더에서 시작) · Ctrl+`') : tKeys('PowerShell: 어느 프로젝트에서든 늘 쓸 수 있어요 (C:\\Windows\\System32에서 시작) · Ctrl+`')}
      onClick={showGlobalShell}
      onKeyDown={(event) => handleTabKey(event, showGlobalShell)}
    >
      <span className="tab__ps" aria-hidden="true">
        &gt;_
      </span>
      <span className="tab__title">{globalShellName()}</span>
      <StatusDot status={status} activity={activity} />
      <span className="tab__slot">
        {/* 보고 있을 때만 둔다. (안 보는 탭의 끝을 잘못 눌러 돌던 작업이 꺼지지 않게) */}
        {isActive && (
          <button
            type="button"
            className="tab__close tab__reopen"
            title={t('{0} 다시 열기 (돌던 작업은 멈춰요)', globalShellName())}
            aria-label={t('{0} 다시 열기', globalShellName())}
            onClick={(event) => {
              event.stopPropagation()
              reopenGlobalShell()
            }}
          >
            ↻
          </button>
        )}
        <PinIcon size={12} className="tab__pin" />
      </span>
    </div>
  )
}

interface TabItemProps {
  tab: TerminalTab
  /** AI가 이 대화에서 기억하고 있는 양 (모르면 없음) */
  context: ContextUse | undefined
  isActive: boolean
  onReorder: (draggedId: string, targetId: string) => void
}

function TabItem({ tab, context, isActive, onReorder }: TabItemProps) {
  useLanguage()
  const run = useWorkspace((state) => state.run)
  const { status, activity, attention, autoTitle } = useSessionSnapshot(existingSession(tab.id))
  // Claude·Codex가 정한 터미널 이름이 있으면 그것을 보인다. (직접 바꾼 이름은 그대로)
  const title = pickTabTitle(tab, autoTitle)
  const [isEditing, setEditing] = useState(false)
  const ref = useReveal<HTMLDivElement>(isActive)
  const use = status === 'running' ? context : undefined

  function finishRename(name: string | null): void {
    setEditing(false)
    if (name) void run({ type: 'renameTab', tabId: tab.id, title: name })
  }

  const activate = (): void => void run({ type: 'setActive', projectId: tab.projectId, tabId: tab.id })

  return (
    <div
      ref={ref}
      className={`tab tab--${tab.kind}${tab.role ? ` tab--${tab.role}` : ''}${isActive ? ' tab--active' : ''}`}
      role="tab"
      aria-selected={isActive}
      tabIndex={isActive ? 0 : -1}
      title={[title, use && contextText(use), tKeys('더블클릭: 이름 바꾸기 · 끌기: 순서 바꾸기 · Ctrl+숫자: 바로 가기')].filter(Boolean).join('\n')}
      // 탭의 어디를 눌러도(점·빈 곳 포함) 그 탭으로 바뀐다. 닫기 버튼은 제외.
      onClick={(event) => {
        if ((event.target as HTMLElement).closest('.tab__close') || isEditing) return
        activate()
      }}
      onKeyDown={(event) => {
        if (!isEditing) handleTabKey(event, activate)
      }}
      {...dragOrderProps(dragTabType(tab.projectId), tab.id, !isEditing, onReorder)}
    >
      {tab.role === 'orchestrator' ? (
        <KnotIcon size={13} />
      ) : (
        <ContextRing use={use}>
          <StatusDot status={status} activity={activity} />
        </ContextRing>
      )}
      {tab.role === 'helper' && <HelperMark />}
      {isEditing ? (
        <RenameInput className="tab__rename" label={t('탭 이름')} name={title} onFinish={finishRename} />
      ) : (
        <button type="button" className="tab__title" onDoubleClick={() => setEditing(true)}>
          {title}
        </button>
      )}
      {tab.isAdopted && <TaskMark taskId={tab.taskId} />}
      <AttentionBadge attention={attention} />
      <button
        type="button"
        className="tab__close"
        title={tKeys('닫기 (Ctrl+Shift+W)')}
        aria-label={t('{0} 닫기', title)}
        onClick={() => void run({ type: 'closeTab', tabId: tab.id })}
      >
        ×
      </button>
    </div>
  )
}
