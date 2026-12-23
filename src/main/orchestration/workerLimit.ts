// 일꾼 한도 풀기: 지휘자가 `mterm worker-limit --max N` 으로 한 지휘에서 동시에 일하는 일꾼 수를 바꾼다.
// 줄이기와 기본(5명)까지 되돌리기는 바로 되고, 기본보다 늘리기는 확인 막대에서 사용자가 [허용]해야만 된다.
// 사용자 지시: "동시에 가동할 수 있는 일꾼은 ... 5명", "필요에 따라 사용자에게 요청하면 더 풀어줄게"
import type { ControlArgs } from '../../shared/control'
import type { Result } from '../../shared/ipc'
import type { Project } from '../../shared/workspace'
import type { ApprovalOutcome } from './approvalQueue'
import type { ConfirmDenials } from './confirmDenials'
import { cleanHelperWhy } from './helperModel'
import { readRunText } from './runFiles'
import { RUN_LIMITS, WORKER_LIMIT_CEILING } from './runModel'

/** 한도를 늘리기 전에 사용자에게 보여 주는 내용 */
export interface LimitApprovalRequest {
  projectName: string
  /** 늘리려는 한도 */
  max: number
  /** 지금 한도 */
  current: number
  /** Orchestrator가 적은 이유 */
  why: string
}

export interface WorkerLimitDeps {
  /** 사용자의 답. runId: 지휘가 끝나면 그 지휘의 질문을 거두는 데 쓴다 */
  askApproval(request: LimitApprovalRequest, runId: string): Promise<ApprovalOutcome>
  /** 지휘가 아직 끝나지 않았는지 (확인을 기다리는 사이에 끝났을 수 있다) */
  isRunOpen(runId: string): boolean
  /** 지휘마다의 거절 기록 (보조 터미널 명령과 함께 쓴다: 거절 뒤에는 종류를 바꿔도 묻지 않게) */
  denials: ConfirmDenials
}

const DEFAULT_LIMIT = RUN_LIMITS.maxRunningWorkers
const USAGE = `usage: mterm worker-limit --max N [--why-file <file in the run folder>] (N: 1-${WORKER_LIMIT_CEILING}; above ${DEFAULT_LIMIT} the user must allow it in Grizz, and --why-file is required)`

/** 사용자가 [허용]을 누르지 않았을 때 지휘자에게 알리는 말 (사실대로) */
const NOT_APPROVED: Record<Exclude<ApprovalOutcome, 'approved'>, string> = {
  declined: 'the user declined to raise the worker limit; keep working within the current limit and do not ask again soon, talk to the user instead',
  timeout: 'the user did not answer in time (2 minutes); the limit is unchanged. Ask the user in the conversation before trying again',
  unavailable: 'Grizz could not show the question (no window); the limit is unchanged',
  cancelled: 'the question was withdrawn because the run was stopped; the limit is unchanged'
}

const argText = (args: ControlArgs, name: string): string => (typeof args[name] === 'string' ? (args[name] as string).trim() : '')

/** --max 값: 1~10의 정수 (글자 그대로 숫자만) */
export function parseWorkerLimit(raw: string): Result<number> {
  const max = /^\d{1,2}$/.test(raw) ? Number(raw) : Number.NaN
  if (!Number.isInteger(max) || max < 1 || max > WORKER_LIMIT_CEILING) return { ok: false, error: USAGE }
  return { ok: true, data: max }
}

/** 사용자 확인이 필요한지: 지금보다 늘리면서 기본(5명)을 넘을 때만 */
export function needsLimitApproval(current: number, max: number): boolean {
  return max > current && max > DEFAULT_LIMIT
}

export class WorkerLimitGate {
  /** 사용자에게 묻는 중인 지휘 (한 번에 하나) */
  private readonly asking = new Set<string>()

  constructor(private readonly deps: WorkerLimitDeps) {}

  /** 새 한도를 정한다. 기본보다 늘리는 것은 사용자가 [허용]했을 때만 ok */
  async decide(runId: string, project: Project, args: ControlArgs, current: number): Promise<Result<number>> {
    const max = parseWorkerLimit(argText(args, 'max'))
    if (!max.ok || !needsLimitApproval(current, max.data)) return max
    // 거절 뒤에는 숫자·종류를 바꿔도 묻지 않는다. (파일을 읽기 전에 먼저 본다)
    const denied = this.deps.denials.check(runId, 'limit')
    if (!denied.ok) return denied
    if (this.asking.has(runId)) return { ok: false, error: 'Grizz is already waiting for the user to answer a worker limit request; wait for that answer first' }
    const why = await this.readWhy(runId, project, args)
    if (!why.ok) return why
    return this.ask(runId, { projectName: project.name, max: max.data, current, why: why.data })
  }

  private async readWhy(runId: string, project: Project, args: ControlArgs): Promise<Result<string>> {
    const raw = argText(args, 'why-file')
    if (!raw) return { ok: false, error: `--why-file is required to go above ${DEFAULT_LIMIT} workers: one short line the user sees as your reason` }
    const text = await readRunText(project.path, runId, raw)
    if (!text.ok) return text
    const why = cleanHelperWhy(text.data)
    return why ? { ok: true, data: why } : { ok: false, error: 'the --why-file is empty; write one short line with your reason' }
  }

  private async ask(runId: string, request: LimitApprovalRequest): Promise<Result<number>> {
    if (this.asking.has(runId)) return { ok: false, error: 'Grizz is already waiting for the user to answer a worker limit request; wait for that answer first' }
    this.asking.add(runId)
    const outcome = await this.deps
      .askApproval(request, runId)
      .catch((): ApprovalOutcome => 'unavailable')
      .finally(() => this.asking.delete(runId))
    // 지휘가 끝나 질문을 거둔 것은 사용자의 거절로 세지 않는다.
    if (!this.deps.isRunOpen(runId)) return { ok: false, error: 'this run ended while waiting for the user; the limit is unchanged' }
    this.deps.denials.note(runId, 'limit', outcome)
    if (outcome !== 'approved') return { ok: false, error: NOT_APPROVED[outcome] }
    return { ok: true, data: request.max }
  }
}
