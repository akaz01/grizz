// 창 전체에서 키를 가장 먼저(capture) 받아, 앱 단축키면 처리하고 터미널로는 넘기지 않는다.
import { closeTopDialog } from '../components/useDialogKeys'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { IS_MAC } from '../../../shared/platform'
import { useChat } from '../state/chatStore'
import { shortcutTargetTabs } from '../state/gridLayout'
import { centerTabOf, chatTabOf } from '../state/layout'
import { cycledProjectId, cycledTabId, tabIdAt } from '../state/navigation'
import { openTab, showOrchestrator, tabStateNow } from '../state/openTab'
import { sinceOf } from '../state/sessionClock'
import { nextTodo, todoItems } from '../state/sidebarModel'
import { useSettings } from '../state/settingsStore'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { existingSession, globalShellSession } from '../terminal/sessionRegistry'
import type { TerminalSession } from '../terminal/terminalSession'
import { matchShortcut, type ShortcutAction } from './shortcutMap'

interface ShortcutHandlers {
  toggleSidebar: () => void
  toggleFiles: () => void
  toggleHelp: () => void
  openSettings: () => void
}

const INPUT_BAR_SELECTOR = '.input-bar__field'
const FIND_SELECTOR = '.term-find__input'
const FILE_VIEW_SELECTOR = '.fileview'
/** 화면을 덮는 창 (설정·도움말·파일 찾기) */
const COVERING_DIALOG_SELECTOR = '.settings, .help, .finder'

/** 가운데에서 보고 있는 터미널 (격자에서는 고른 칸) */
function shownSession(): TerminalSession | null {
  if (useUi.getState().isGlobalShellActive) return globalShellSession()
  const tab = centerTabOf(useWorkspace.getState().workspace, useChat.getState().views)
  return (tab && existingSession(tab.id)) ?? null
}

/** 가운데 터미널이 덮여 있는지: 화면을 덮는 창이나 파일 보기 */
const isCenterCovered = (): boolean =>
  document.querySelector(COVERING_DIALOG_SELECTOR) !== null || useUi.getState().fileView !== null

/** Ctrl+Shift+F: 보고 있는 터미널에 찾기 칸을 띄운다. 이미 떠 있으면 바로 고쳐 쓸 수 있게 찾던 글을 고른다. */
function findInTerminal(): void {
  const ui = useUi.getState()
  const session = shownSession()
  // 다른 창이나 "바뀐 줄 보기"가 터미널을 덮고 있으면 뒤에서 열려 초점만 가져가므로 열지 않는다.
  if (!session?.isAttached || isCenterCovered()) return
  if (ui.findTabId !== session.tabId) return ui.openFind(session.tabId)
  const input = document.querySelector<HTMLInputElement>(FIND_SELECTOR)
  input?.focus()
  input?.select()
}

/** F6: 아래 입력창과 가운데(터미널, 파일을 보고 있으면 그 화면) 사이로 초점을 옮긴다. */
function switchFocus(): void {
  const field = document.querySelector<HTMLTextAreaElement>(INPUT_BAR_SELECTOR)
  const session = shownSession()
  if (document.activeElement === field || !field || field.disabled) {
    // 덮인 터미널에 초점을 주면 Esc와 글자가 보이지 않는 AI에게 간다
    if (isCenterCovered()) document.querySelector<HTMLElement>(FILE_VIEW_SELECTOR)?.focus()
    else session?.focus()
  } else {
    field.focus()
  }
}

function runAction(action: ShortcutAction, handlers: ShortcutHandlers): void {
  const { workspace, run } = useWorkspace.getState()
  if (!workspace) return
  const projectId = workspace.activeProjectId
  const ui = useUi.getState()
  const views = useChat.getState().views
  // 탭 막대에 보이는 순서대로 옮겨 다닌다. (전체 격자 보기에서는 화면의 칸 순서: 모든 프로젝트)
  const tabs = shortcutTargetTabs(workspace, ui.viewMode === 'grid' && ui.gridScope === 'all', views)
  const goToTab = (tabId: string | null): void => {
    const tab = workspace.tabs.find((candidate) => candidate.id === tabId)
    if (tab) void run({ type: 'setActive', projectId: tab.projectId, tabId: tab.id })
  }

  switch (action.type) {
    case 'goToTab':
      return goToTab(tabIdAt(workspace, action.index, tabs))
    case 'goToLastTab':
      return goToTab(tabIdAt(workspace, 'last', tabs))
    case 'cycleTab':
      return goToTab(cycledTabId(workspace, action.delta, tabs))
    case 'toggleGrid':
      return ui.toggleGrid()
    case 'toggleOrchPanel':
      // 지휘석이 펼쳐져 보이면 접고, 아니면 위쪽 줄 Orchestrator 단추와 똑같이 (없으면 새로 시작)
      if (ui.isOrchPanelOpen && chatTabOf(workspace, projectId, views)) return ui.setOrchPanelOpen(false)
      if (projectId) showOrchestrator(projectId)
      return
    case 'toggleGlobalShell':
      return ui.toggleGlobalShell()
    case 'cycleProject': {
      const next = cycledProjectId(workspace, action.delta)
      if (next) void run({ type: 'setActive', projectId: next, tabId: null })
      return
    }
    case 'newTab':
      if (projectId) void run({ type: 'createTab', projectId, kind: 'shell' })
      return
    case 'closeTab': {
      // 맥에서 ⌘W는 맨 앞에 보이는 것을 닫는다: 설정 같은 창이나 파일 보기가 먼저다
      if (IS_MAC && closeTopDialog()) return
      // PowerShell(닫을 수 없다)이나 터미널을 덮은 창을 보고 있으면, 뒤에 숨은 터미널을 닫지 않는다.
      if (ui.isGlobalShellActive || isCenterCovered()) return
      const tab = centerTabOf(workspace, views)
      if (tab) void run({ type: 'closeTab', tabId: tab.id })
      return
    }
    case 'toggleSidebar':
      return handlers.toggleSidebar()
    case 'toggleFiles':
      return handlers.toggleFiles()
    case 'toggleHelp':
      return handlers.toggleHelp()
    case 'openSettings':
      return handlers.openSettings()
    case 'switchFocus':
      return switchFocus()
    case 'openFinder':
      // 파일 찾기는 전문가형에서만 (기본형에서는 아무 일도 하지 않는다)
      if (useSettings.getState().settings.expertMode && projectId) ui.setFinderOpen(true)
      return
    case 'findInTerminal':
      return findInTerminal()
    case 'nextTodo': {
      // 허락을 기다리는 탭(오래된 것부터) → 끝난 탭 순서로, 지금 보는 탭 다음 것으로 간다.
      const entries = workspace.tabs.map((tab) => ({ tab, state: tabStateNow(tab) }))
      const items = todoItems(entries, sinceOf)
      const next = nextTodo(items, centerTabOf(workspace, views)?.id ?? null)
      if (next) openTab(next.tab)
      return
    }
  }
}

/** 번호를 부르는 키: 맥은 ⌘, Windows는 Ctrl */
const HOLD_KEY = IS_MAC ? 'Meta' : 'Control'
const isHeld = (event: KeyboardEvent): boolean => (IS_MAC ? event.metaKey : event.ctrlKey)
const hasOtherModifier = (event: KeyboardEvent): boolean => event.shiftKey || event.altKey || (IS_MAC ? event.ctrlKey : event.metaKey)
/** Ctrl(맥은 ⌘)만 잠깐 누르고 있으면 왼쪽 목록에 번호를 보여 준다. (Ctrl+C처럼 바로 다른 키를 누르면 보이지 않게 조금 기다린다) */
const CTRL_HOLD_MS = 450
/** Ctrl을 누른 채 이어서 눌러도 번호를 그대로 두는 키: 탭 이동(숫자·Tab)과 다음 확인할 것(.) */
const KEEPS_NUMBERS = /^(Digit[1-9]|Tab|Period)$/

export function useCtrlHold(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const stop = (): void => {
      if (timer) clearTimeout(timer)
      timer = null
      useUi.getState().setCtrlHeld(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (hasOtherModifier(event)) return stop()
      if (event.key === HOLD_KEY) {
        if (!event.repeat && !timer) timer = setTimeout(() => useUi.getState().setCtrlHeld(true), CTRL_HOLD_MS)
        return
      }
      // 번호가 이미 떠 있으면 Ctrl+숫자로 여러 번 옮겨 다녀도 그대로 둔다.
      if (isHeld(event) && KEEPS_NUMBERS.test(event.code) && useUi.getState().isCtrlHeld) return
      stop()
    }
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.key === HOLD_KEY || !isHeld(event)) stop()
    }
    // Ctrl+휠(글자 크기)·Ctrl+클릭에서는 번호를 띄우지 않는다.
    const events: [keyof WindowEventMap, EventListener][] = [
      ['keydown', onKeyDown as EventListener],
      ['keyup', onKeyUp as EventListener],
      ['wheel', stop],
      ['pointerdown', stop]
    ]
    for (const [name, listener] of events) window.addEventListener(name, listener, { capture: true })
    window.addEventListener('blur', stop)
    return () => {
      stop()
      for (const [name, listener] of events) window.removeEventListener(name, listener, { capture: true })
      window.removeEventListener('blur', stop)
    }
  }, [])
}

export function useShortcuts(handlers: ShortcutHandlers): void {
  // 최신 처리 함수를 기억해 두고, 키 리스너는 한 번만 붙인다.
  const latest = useRef(handlers)
  useLayoutEffect(() => {
    latest.current = handlers
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) return // 한글 조합 중에는 건드리지 않는다.
      const action = matchShortcut(event)
      if (!action) return
      event.preventDefault()
      event.stopPropagation() // 터미널(xterm)이 이 키를 받지 않게 한다.
      if (!event.repeat || action.type === 'cycleTab') runAction(action, latest.current)
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    // 웹 페이지 미리보기 안에서 누른 키는 메인이 알려 준다: 앱 화면에서 누른 것처럼 다시 보낸다 (Esc로 닫기, 앱 단축키)
    const stop = window.multiterm.files.onPreviewKey((key) => {
      ;(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }))
    })
    return () => {
      stop()
      window.removeEventListener('keydown', onKeyDown, { capture: true })
    }
  }, [])
}
