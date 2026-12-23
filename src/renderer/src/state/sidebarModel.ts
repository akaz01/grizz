// 왼쪽 패널에 무엇을 어떤 순서로 보일지 정하는 계산. (화면과 무관해서 테스트하기 쉽다)
// 원칙: 나를 기다리는 것(허락·끝남)만 말을 하고, 조용한 터미널은 이름만 보인다.
import type { RunSummary, RunTaskSummary } from '../../../shared/ipc'
import type { TerminalTab } from '../../../shared/workspace'
import type { TabState } from './tabState'
import { t } from '../../../shared/i18n'

export interface SessionEntry {
  tab: TerminalTab
  state: TabState
}

export interface TodoItem {
  kind: 'ask' | 'done'
  tab: TerminalTab
  /** 그 상태가 된 시각 (모르면 null) */
  since: number | null
}

/**
 * 확인할 것: 허락을 기다리는 탭(오래 기다린 것부터), 그다음 안 보는 사이 끝난 탭(최근 것부터).
 * since는 그 상태가 된 시각을 알려 준다. (모르면 null)
 */
export function todoItems(entries: readonly SessionEntry[], since: (tabId: string) => number | null): TodoItem[] {
  const items = entries.flatMap((entry): TodoItem[] => {
    if (entry.state !== 'ask' && entry.state !== 'done') return []
    return [{ kind: entry.state, tab: entry.tab, since: since(entry.tab.id) }]
  })
  const at = (item: TodoItem): number => item.since ?? 0
  const asks = items.filter((item) => item.kind === 'ask').sort((a, b) => at(a) - at(b))
  const dones = items.filter((item) => item.kind === 'done').sort((a, b) => at(b) - at(a))
  return [...asks, ...dones]
}

/** 지금 보는 탭 다음의 확인할 것 (끝에서는 처음으로). Ctrl+. 용 */
export function nextTodo(items: readonly TodoItem[], currentTabId: string | null): TodoItem | null {
  if (items.length === 0) return null
  const index = items.findIndex((item) => item.tab.id === currentTabId)
  return items[(index + 1) % items.length]
}

/** 이 프로젝트에서 보여 줄 지휘: 이 프로젝트의 Orchestrator 탭이 맡은 것, 없으면 마지막 것 */
export function pickRun(runs: readonly RunSummary[], projectId: string, orchestratorTabIds: readonly string[]): RunSummary | undefined {
  const own = runs.filter((run) => run.projectId === projectId)
  return own.find((run) => run.orchestratorTabId !== null && orchestratorTabIds.includes(run.orchestratorTabId)) ?? own.at(-1)
}

export interface WorkerRow {
  task: RunTaskSummary
  /** 그 작업을 맡은 탭이 아직 열려 있으면 그 탭과 상태 */
  entry: SessionEntry | null
}

export interface ProjectGroups {
  /** 이 프로젝트의 Orchestrator (지금 지휘를 맡은 탭, 없으면 마지막 것) */
  orchestrator: SessionEntry | null
  /** Orchestrator 아래에 묶어 보일 Workers 작업 */
  workers: WorkerRow[]
  /** 따로 연 터미널 (탭 순서 그대로. 꺼진 것도 제자리에) */
  sessions: SessionEntry[]
}

/** 이 탭이 지금 그 작업을 맡은 일꾼인지. 사용자가 맡긴 탭과 돌려받은 탭은 내 터미널이므로 제 이름으로 따로 보인다. */
function isWorkerOf(tab: TerminalTab, run: RunSummary, task: RunTaskSummary): boolean {
  return tab.role === 'worker' && !tab.isAdopted && tab.runId === run.runId && tab.taskId === task.id
}

/** 프로젝트 안의 터미널을 Orchestrator · Workers · 따로 연 것으로 나눈다. */
export function groupSessions(entries: readonly SessionEntry[], run: RunSummary | undefined): ProjectGroups {
  const orchestrators = entries.filter((entry) => entry.tab.role === 'orchestrator')
  const orchestrator = orchestrators.find((entry) => entry.tab.id === run?.orchestratorTabId) ?? orchestrators.at(-1) ?? null
  const byTab = new Map(entries.map((entry) => [entry.tab.id, entry]))
  const workerOf = (run: RunSummary, task: RunTaskSummary): SessionEntry | null => {
    const entry = task.workerTabId ? byTab.get(task.workerTabId) : undefined
    return entry && isWorkerOf(entry.tab, run, task) ? entry : null
  }
  const workers = orchestrator && run ? run.tasks.map((task) => ({ task, entry: workerOf(run, task) })) : []
  const shownWorkerTabs = new Set(workers.flatMap((row) => (row.entry ? [row.entry.tab.id] : [])))
  return {
    orchestrator,
    workers,
    sessions: entries.filter((entry) => entry !== orchestrator && !shownWorkerTabs.has(entry.tab.id))
  }
}

/** Workers 작업의 상태 하나 (탭이 허락을 기다리면 그것이 먼저) */
export type TaskMark = 'done' | 'busy' | 'ask' | 'wait' | 'fail'

export function taskMarkOf(row: WorkerRow): TaskMark {
  if (row.task.isAwaitingUser || row.entry?.state === 'ask') return 'ask'
  if (row.task.status === 'done') return 'done'
  if (row.task.status === 'running') return 'busy'
  if (row.task.status === 'waiting') return 'wait'
  return 'fail'
}

/** 진행 막대의 조각 수 (끝남 · 일하는 중 · 허락 · 기다림 · 멈춤/실패) */
export function taskProgress(rows: readonly WorkerRow[]): Record<TaskMark, number> {
  const counts: Record<TaskMark, number> = { done: 0, busy: 0, ask: 0, wait: 0, fail: 0 }
  for (const row of rows) counts[taskMarkOf(row)]++
  return counts
}

/** 몇 분 지났는지 짧게: 방금 · 3분 · 2시간 */
export function elapsedText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) return t('방금')
  if (minutes < 60) return t('{0}분', minutes)
  return t('{0}시간', Math.floor(minutes / 60))
}
