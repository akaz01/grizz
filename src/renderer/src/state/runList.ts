// Workers 목록을 짧게: 끝난 일은 한 줄로 모으고, 사용자가 봐야 할 일은 남긴다. (화면과 무관한 계산)
import type { RunTaskSummary } from '../../../shared/ipc'

/** 끝난 일이 이만큼은 있어야 모은다. 하나뿐이면 모아도 줄 수가 줄지 않는다 */
const MIN_FOLDED = 2

export interface RunTaskGroups {
  /** 늘 보이는 일: 하는 중, 기다리는 중, 실패, 멈춤, 허락 필요 */
  shown: readonly RunTaskSummary[]
  /** "끝난 일 N개" 한 줄로 모을 일 */
  folded: readonly RunTaskSummary[]
}

export function splitRunTasks(tasks: readonly RunTaskSummary[]): RunTaskGroups {
  const isFinished = (task: RunTaskSummary): boolean => task.status === 'done' && !task.isAwaitingUser
  const folded = tasks.filter(isFinished)
  if (folded.length < MIN_FOLDED) return { shown: tasks, folded: [] }
  return { shown: tasks.filter((task) => !isFinished(task)), folded }
}

/** 사용자의 허락을 기다리는 일꾼 수 */
export const countAwaiting = (tasks: readonly RunTaskSummary[]): number => tasks.filter((task) => task.isAwaitingUser).length
