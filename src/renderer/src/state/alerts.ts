// Windows 알림: 다른 창을 보는 동안 일이 끝나거나 사용자의 결정이 필요하면 알린다. (글은 alertText, 맡긴 일 셈은 runAlerts)
// 새로 도는 검사는 없다. 이미 오는 소식(터미널이 멈춤·대화 사건·지휘 상황)만 듣는다.
import type { ApprovalPrompt } from '../../../shared/ipc'
import type { Project, TerminalTab } from '../../../shared/workspace'
import { existingSession } from '../terminal/sessionRegistry'
import { setQuietListener, type QuietMoment } from '../terminal/terminalSession'
import { currentTabTitle } from '../terminal/useTabTitle'
import { approvalAlert, finishedAlert, permissionQuestion, promptAlert, readApprovalQuestion, runAlert, stoppedAlert, type Alert } from './alertText'
import type { TurnEnd } from './chatItems'
import { setChatMoments, useChat } from './chatStore'
import { isChatTab } from './layout'
import { RunAlerts, type EndedRun } from './runAlerts'
import { useRuns } from './runStore'
import { useSettings } from './settingsStore'
import { useUi } from './uiStore'
import { useWorkspace } from './workspaceStore'

/** @param tabId 누르면 갈 탭 (null이면 창만 앞으로) */
function show(tabId: string | null, alert: Alert): void {
  if (!useSettings.getState().settings.notifyWhenDone || document.hasFocus()) return
  window.multiterm.notifications.show({ tabId, ...alert })
}

/** 화면 아래 확인 줄이 떴다. 줄은 어느 탭에서나 보이므로 누르면 창만 앞으로 온다. */
export function alertPrompt(prompt: ApprovalPrompt): void {
  show(null, promptAlert(prompt))
}

interface Place {
  tab: TerminalTab
  project: Project
}

function placeOf(tabId: string): Place | null {
  const workspace = useWorkspace.getState().workspace
  const tab = workspace?.tabs.find((candidate) => candidate.id === tabId)
  const project = workspace?.projects.find((candidate) => candidate.id === tab?.projectId)
  return tab && project ? { tab, project } : null
}

function nameOf({ tab, project }: Place): string {
  if (tab.role === 'orchestrator') return `${project.name} Orchestrator`
  const task = useRuns
    .getState()
    .runs.find((run) => run.runId === tab.runId)
    ?.tasks.find((candidate) => candidate.id === tab.taskId)
  return task?.title ?? currentTabTitle(tab)
}

function isBusy(tabId: string): boolean {
  return useChat.getState().chats[tabId]?.status === 'busy' || existingSession(tabId)?.getSnapshot().activity === 'busy'
}

function showRun({ projectId, orchestratorTabId, tasks }: EndedRun): void {
  const project = useWorkspace.getState().workspace?.projects.find((candidate) => candidate.id === projectId)
  if (project) show(orchestratorTabId, runAlert(project.name, tasks))
}

/** 이 Orchestrator가 곧 이어서 볼 소식이 있는지: 있으면 앱이 깨우므로 아직 끝난 것이 아니다 */
const hasNews = (orchestratorTabId: string): boolean => useRuns.getState().runs.some((run) => run.orchestratorTabId === orchestratorTabId && run.hasNews)

/** 알림을 누르면 그 탭으로 이동한다. 지휘 채팅의 알림이면 오른쪽 지휘석을 펼친다. */
function openTab(tabId: string): void {
  const place = placeOf(tabId)
  if (!place) return
  void useWorkspace.getState().run({ type: 'setActive', projectId: place.tab.projectId, tabId })
  if (isChatTab(place.tab, useChat.getState().views)) useUi.getState().setOrchPanelOpen(true)
}

/** 알림을 켠다. 돌려준 함수를 부르면 그만 알린다. */
export function installAlerts(): () => void {
  const runAlerts = new RunAlerts()

  /** Orchestrator가 답을 마쳤다: 맡긴 일이 모두 끝났으면 그것을, 일꾼이 아직 일하면 조용히, 아니면 답을 알린다. */
  const orchestratorDone = (place: Place, end: TurnEnd | null): void => {
    const { id } = place.tab
    if (!end?.isError && hasNews(id)) return
    // 어떻게 끝났든 미뤄 둔 것부터 꺼낸다. 남겨 두면 나중에 엉뚱한 때 울린다.
    const ended = runAlerts.take(id)
    if (end?.isError) return show(id, stoppedAlert(nameOf(place), place.project.name, end.text))
    if (ended) return showRun(ended)
    if (end && !runAlerts.isWorking(id)) show(id, finishedAlert(nameOf(place), place.project.name, end.text))
  }

  const onQuiet = (tabId: string, { attention, isNew }: QuietMoment): void => {
    const place = placeOf(tabId)
    const session = existingSession(tabId)
    if (!place || !session) return
    if (attention === 'approval') {
      if (isNew) show(tabId, approvalAlert(nameOf(place), readApprovalQuestion(session.readApprovalLines())))
      return
    }
    const { role } = place.tab
    const isWorthTelling = attention === 'done' && isNew && !document.hasFocus()
    if (role === 'orchestrator') {
      orchestratorDone(place, isWorthTelling ? { isError: false, text: session.readWorkSummary() } : null)
      return
    }
    // 일꾼과 보조 터미널은 하나씩 울리지 않는다. (모두 끝나면 한 번)
    if (role || !isWorthTelling) return
    show(tabId, finishedAlert(nameOf(place), place.project.name, session.readWorkSummary()))
  }

  setQuietListener(onQuiet)
  setChatMoments({
    onPermission(tabId, { toolName, summary }) {
      const place = placeOf(tabId)
      if (place) show(tabId, approvalAlert(nameOf(place), permissionQuestion(toolName, summary)))
    },
    onTurnEnd(tabId, end) {
      const place = placeOf(tabId)
      if (place) orchestratorDone(place, end)
    }
  })
  const offRuns = useRuns.subscribe(({ runs }) => {
    for (const ended of runAlerts.update(runs)) {
      // Orchestrator가 결과를 살피는 중이면, 그 답까지 끝난 뒤에 한 번만 알린다.
      if (ended.orchestratorTabId && (isBusy(ended.orchestratorTabId) || hasNews(ended.orchestratorTabId))) continue
      const taken = runAlerts.takeRun(ended.runId)
      if (taken) showRun(taken)
    }
  })
  const offClick = window.multiterm.notifications.onClick(openTab)
  return () => {
    setQuietListener(null)
    setChatMoments(null)
    offRuns()
    offClick()
  }
}
