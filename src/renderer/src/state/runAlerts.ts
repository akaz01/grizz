// Orchestrator가 맡긴 일이 "모두" 끝났는지 지켜본다. 하나씩 끝날 때마다 울리지 않고 한 번만 알리기 위한 기억.
import type { RunSummary, RunTaskSummary } from '../../../shared/ipc'

export interface EndedRun {
  runId: string
  projectId: string
  orchestratorTabId: string | null
  /** 이번에 끝난 일들 (이미 알린 일은 빼고) */
  tasks: RunTaskSummary[]
}

interface Watch extends EndedRun {
  /** 맡긴 것을 봤지만 아직 끝났다고 알리지 않은 일의 번호 */
  owed: ReadonlySet<string>
}

const isActive = (task: RunTaskSummary): boolean => task.status === 'running' || task.status === 'waiting'
const isSettled = (watch: Watch): boolean => watch.owed.size > 0 && !watch.tasks.some(isActive)

/** 지휘를 끝내 목록에서 사라졌다. 일하는 일이 있으면 끝낼 수 없으므로, 일하던 것은 그새 끝난 것이고 기다리던 것은 하지 않은 것이다. */
function closeWatch(watch: Watch): Watch {
  const tasks = watch.tasks.filter((task) => task.status !== 'waiting').map((task): RunTaskSummary => (task.status === 'running' ? { ...task, status: 'done' } : task))
  return { ...watch, tasks, owed: new Set(tasks.filter((task) => watch.owed.has(task.id)).map((task) => task.id)) }
}

function endedOf({ runId, projectId, orchestratorTabId, tasks, owed }: Watch): EndedRun {
  return { runId, projectId, orchestratorTabId, tasks: tasks.filter((task) => owed.has(task.id)) }
}

export class RunAlerts {
  private watches: ReadonlyMap<string, Watch> = new Map()

  /** 새 지휘 상황을 받는다. 모두 끝났는데 아직 알리지 않은 지휘를 돌려준다. (알렸으면 take로 지운다) */
  update(runs: readonly RunSummary[]): EndedRun[] {
    const next = new Map<string, Watch>()
    for (const { runId, projectId, orchestratorTabId, tasks } of runs) {
      const before = this.watches.get(runId)
      const known = new Set(before?.tasks.map((task) => task.id))
      // 처음 본 지휘에서 이미 끝나 있던 일은 지난 일이다. 보는 사이에 생겨 바로 끝난 일은 새 일이다.
      const added = tasks.filter((task) => isActive(task) || (before && !known.has(task.id)))
      next.set(runId, { runId, projectId, orchestratorTabId, tasks, owed: new Set([...(before?.owed ?? []), ...added.map((task) => task.id)]) })
    }
    for (const [runId, watch] of this.watches) {
      if (next.has(runId)) continue
      const closed = closeWatch(watch)
      if (closed.owed.size > 0) next.set(runId, closed)
    }
    this.watches = next
    return [...next.values()].filter(isSettled).map(endedOf)
  }

  /** 이 Orchestrator가 맡긴 일이 모두 끝났으면 꺼내고, 알린 것으로 한다. */
  take(orchestratorTabId: string): EndedRun | null {
    return this.takeWhere((watch) => watch.orchestratorTabId === orchestratorTabId)
  }

  takeRun(runId: string): EndedRun | null {
    return this.takeWhere((watch) => watch.runId === runId)
  }

  /** 이 Orchestrator가 맡긴 일꾼이 지금 일하고 있는지 */
  isWorking(orchestratorTabId: string): boolean {
    return [...this.watches.values()].some(
      (watch) => watch.orchestratorTabId === orchestratorTabId && watch.tasks.some((task) => task.status === 'running')
    )
  }

  private takeWhere(matches: (watch: Watch) => boolean): EndedRun | null {
    const watch = [...this.watches.values()].find((candidate) => matches(candidate) && isSettled(candidate))
    if (!watch) return null
    this.watches = new Map(this.watches).set(watch.runId, { ...watch, owed: new Set() })
    return endedOf(watch)
  }
}
