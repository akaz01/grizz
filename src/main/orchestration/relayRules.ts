// AI 이어달리기의 규칙: 누가 이어받을지, 작업판을 어떻게 바꿀지, 이어받은 일꾼에게 무엇을 알릴지. (순수 함수)
import { AGENT_KINDS, type AgentKind } from '../../shared/settings'
import { workerModelLabel } from '../../shared/workerModels'
import type { TaskModel } from './modelPlan'
import { makersOf, reviewsOf } from './reviewGate'
import { eventsSince, replaceTask, withEvent, type AgentBlock, type Run, type Task } from './runModel'

export interface RelayChoice {
  /** 먼저 볼 순서 (설정에서 일을 맡기기로 한 AI들, 지휘하는 AI) */
  preferred: readonly AgentKind[]
  /** 얼마 전에 사용량 한도에 걸린 AI인지 */
  isLimited(agent: AgentKind): boolean
  isInstalled(agent: AgentKind): boolean
}

/** 이 작업을 이어받을 AI (맡을 수 있는 AI가 없으면 null). 검토는 그 일을 만든 AI가 이어받지 않고, 이 작업의 검토를 맡기로 한 AI는 뒤로 미룬다 */
export function relayAgent(run: Run, task: Task, { preferred, isLimited, isInstalled }: RelayChoice): AgentKind | null {
  const target = task.reviewOf ? run.tasks.find((candidate) => candidate.id === task.reviewOf) : undefined
  const excluded = [task.agent, ...(target ? makersOf(target) : [])]
  const able = [...preferred, ...AGENT_KINDS].filter((agent) => !excluded.includes(agent) && !isLimited(agent) && isInstalled(agent))
  const reviewers = reviewsOf(run, task.id).filter((review) => review.status === 'waiting').map((review) => review.agent)
  return able.find((agent) => !reviewers.includes(agent)) ?? able[0] ?? null
}

/**
 * 일하던 작업을 다른 AI의 새 탭으로 넘긴다. 작업은 계속 "일하는 중"이라 자리·파일을 다른 작업에 뺏기지 않고,
 * 시도 횟수도 쓰지 않는다. (일꾼의 잘못이 아니다)
 */
export function relayTask(run: Run, taskId: string, tabId: string, to: AgentKind, model: TaskModel): Run {
  const task = run.tasks.find((candidate) => candidate.id === taskId)
  if (!task || task.status !== 'running') return run
  const next: Task = {
    ...task,
    agent: to,
    workerModel: model.workerModel,
    workerTabId: tabId,
    relayedFrom: [...task.relayedFrom.filter((agent) => agent !== task.agent), task.agent],
    isContinued: true
  }
  return withEvent(replaceTask(run, next), {
    type: 'relayed',
    taskId,
    from: task.agent,
    to,
    model: workerModelLabel(next.workerModel, to)
  })
}

/** 일꾼의 AI가 막혔다고 지휘자에게 남긴다. (지휘자가 아직 받지 않은 같은 알림이 있으면 그대로) */
export function noteBlocked(run: Run, taskId: string, block: AgentBlock, readSeq = run.ackedSeq): Run {
  const task = run.tasks.find((candidate) => candidate.id === taskId)
  if (!task || task.status !== 'running') return run
  const isKnown = eventsSince(run, readSeq).some(
    (event) => event.type === 'agent_blocked' && event.taskId === taskId && event.agent === block.agent && event.why === block.why && event.relay === block.relay
  )
  return isKnown ? run : withEvent(run, { type: 'agent_blocked', taskId, ...block })
}

/** 이어받은 일꾼이 mterm brief로 더 받는 것 (아니면 빈 값) */
export function continuedBrief(task: Task): object {
  if (!task.isContinued) return {}
  const note = task.isReadOnly
    ? 'An earlier worker hit its usage limit before it reported. A result file it left may be unfinished: check it, then do the whole task.'
    : 'An earlier worker hit its usage limit partway through this task. Its unfinished changes are still in your folder. Look at them first (git status, git diff; ' +
      'other tasks may have changed files outside your list), keep what is right, and finish the rest. Do not start over or undo its work without a reason.'
  return { continued: { from: task.relayedFrom, note } }
}
