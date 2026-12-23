// 끝난 일꾼 탭 정리: 어떤 탭을 닫아도 되는지 정한다. (실제로 닫는 일은 지휘 담당이 한다)
import type { TerminalTab, WorkspaceState } from '../../shared/workspace'
import { MAX_TABS_PER_PROJECT, MAX_TABS_TOTAL } from '../workspace/workspaceModel'
import type { Run } from './runModel'

/**
 * 이 지휘가 띄운 일꾼 탭 가운데 지금 일하지 않는 탭. taskId를 주면 그 작업의 탭만 고른다.
 * 사용자가 맡긴 탭은 고르지 않는다. (닫지 않고 사용자에게 돌려주는 탭이라서)
 * 같은 작업을 다시 시도해 남은 옛 탭도 함께 고른다.
 */
export function idleWorkerTabs(tabs: readonly TerminalTab[], run: Run, taskId?: string): string[] {
  const busyTabIds = new Set(run.tasks.filter((task) => task.status === 'running').map((task) => task.workerTabId))
  return tabs
    .filter(
      (tab) =>
        tab.role === 'worker' &&
        tab.runId === run.id &&
        !tab.isAdopted &&
        (taskId === undefined || tab.taskId === taskId) &&
        !busyTabIds.has(tab.id)
    )
    .map((tab) => tab.id)
}

/**
 * 지휘자가 탭(일꾼·보조 터미널)을 열지 못했을 때 줄 영어 오류. 탭 한도에 걸렸으면 그렇다고 알린다.
 * (워크스페이스 규칙의 오류 글은 사용자용 한국어라 지휘자에게 그대로 주지 않는다)
 */
export function tabOpenError(state: WorkspaceState, projectId: string): string {
  const inProject = state.tabs.filter((tab) => tab.projectId === projectId).length
  if (inProject >= MAX_TABS_PER_PROJECT || state.tabs.length >= MAX_TABS_TOTAL) {
    return `Grizz could not open a new tab: the tab limit is reached (${MAX_TABS_PER_PROJECT} per project, ${MAX_TABS_TOTAL} in total). Close finished worker tabs (mterm worker-close) or terminals you no longer need (mterm term-close), or ask the user to close tabs`
  }
  return 'Grizz could not open a new tab (the project may have been removed); run mterm status and ask the user'
}
