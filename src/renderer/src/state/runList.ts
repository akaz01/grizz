// Orchestrator 대화창 위의 일꾼 목록: 끝난 일을 한 줄로 모은다. (화면 없이 시험할 수 있게 떼어 냄)
import type { RunTaskSummary } from '../../../shared/ipc'

// 끝난 일이 이만큼은 있어야 모은다 (하나를 한 줄로 모으면 줄어드는 것이 없다)
const MIN_FOLDED = 2

export interface RunTaskGroups {
  /** 늘 보이는 일 */
  shown: readonly RunTaskSummary[]
  /** "끝난 일" 한 줄로 모은 일 */
  folded: readonly RunTaskSummary[]
}

/** 실패·멈춤은 사용자가 봐야 하므로 모으지 않는다 */
export function splitRunTasks(tasks: readonly RunTaskSummary[]): RunTaskGroups {
  const isFinished = (task: RunTaskSummary): boolean => task.status === 'done' && !task.isAwaitingUser
  const folded = tasks.filter(isFinished)
  if (folded.length < MIN_FOLDED) return { shown: tasks, folded: [] }
  return { shown: tasks.filter((task) => !isFinished(task)), folded }
}

/** 허락을 기다리는 일꾼의 수 */
export const countAwaiting = (tasks: readonly RunTaskSummary[]): number => tasks.filter((task) => task.isAwaitingUser).length
