// 일꾼 모델 배정: task-add의 --kind/--heavy/--model/--effort를 읽어 AI별 배정을 정하고,
// 일꾼 탭 명령에 붙일 인자 조각을 만든다. 조각은 검사를 통과한 고정 목록 값으로만 만든다.
// (지휘자가 쓴 글자가 그대로 명령에 들어가지 않게. 값은 영숫자·. -뿐이라 셸마다 따옴표가 필요 없다)
import type { ControlArgs } from '../../shared/control'
import type { Result } from '../../shared/ipc'
import {
  AGY_EFFORTS,
  CLAUDE_EFFORTS,
  CLAUDE_TIERS,
  DEFAULT_WORK_KIND,
  isAgyEffort,
  isAgySlug,
  isClaudeEffort,
  isClaudeTier,
  isWorkKind,
  parseWorkerModel,
  WORK_KINDS,
  WORKER_MODEL_TABLE,
  type AgyWorkerModel,
  type ClaudeTier,
  type ClaudeWorkerModel,
  type ModelRequest,
  type WorkerModel,
  type WorkKind
} from '../../shared/workerModels'
import { agyModelFor, agyModelProblem, type AgyCatalog } from './agyModels'
import { planCodex, type CodexCatalog } from './codexModels'
import type { AgentKind } from './runModel'

/** 작업에 저장하는 배정 */
export interface TaskModel {
  kind: WorkKind
  isHeavy: boolean
  workerModel: WorkerModel
}

/** 대체 사슬: best 바로 아래부터 min까지 (min 아래는 넣지 않는다: 그 일을 못 하는 모델로 내려가지 않게) */
export function claudeFallbackChain(best: ClaudeTier, min: ClaudeTier): ClaudeTier[] {
  return CLAUDE_TIERS.slice(CLAUDE_TIERS.indexOf(best) + 1, CLAUDE_TIERS.indexOf(min) + 1)
}

/** 바로 아래 한 단계 (지휘자가 --model을 직접 줬을 때의 대체 사슬) */
function oneBelow(model: ClaudeTier): ClaudeTier[] {
  const next = CLAUDE_TIERS[CLAUDE_TIERS.indexOf(model) + 1]
  return next ? [next] : []
}

/**
 * Claude 일꾼 배정. 계정에 어떤 모델이 있는지 앱은 모르므로 `--model <best> --fallback-model <아래…min>`로 준다.
 * 무거운 일(--heavy)은 그 역할에 up이 있을 때만 up으로 오른다. (지금은 검토만: opus → fable)
 */
export function planClaude(kind: WorkKind, isHeavy: boolean, request: ModelRequest): Result<ClaudeWorkerModel> {
  const rule = WORKER_MODEL_TABLE[kind].claude
  if (request.model && !isClaudeTier(request.model)) {
    return { ok: false, error: '--model for a Claude worker must be fable, opus, sonnet or haiku' }
  }
  if (request.effort && !isClaudeEffort(request.effort)) {
    return { ok: false, error: `--effort for a Claude worker must be one of ${CLAUDE_EFFORTS.join(', ')}` }
  }
  const effort = request.effort ? (request.effort as ClaudeWorkerModel['effort']) : rule.effort
  if (request.model) {
    const model = request.model as ClaudeTier
    return { ok: true, data: { agent: 'claude', model, fallback: oneBelow(model), effort } }
  }
  const best = isHeavy && rule.up ? rule.up : rule.best
  return { ok: true, data: { agent: 'claude', model: best, fallback: claudeFallbackChain(best, rule.min), effort } }
}

/**
 * agy 일꾼 배정: 일에 맞는 계열의 가장 새 모델. (목록의 이름에 깊이가 들어 있어 --effort는 따로 붙이지 않는다)
 * 목록이나 그 계열이 없으면 사용자가 agy에서 골라 둔 모델에 깊이만 맞춘다.
 * 지휘자가 --model을 직접 주면 그 모델이 받는 깊이를 알 수 없으므로, 깊이는 따로 준 것만 붙인다.
 */
export function planAgy(kind: WorkKind, request: ModelRequest, catalog: AgyCatalog | null = null): Result<AgyWorkerModel> {
  if (request.model && !isAgySlug(request.model)) {
    return { ok: false, error: '--model for an agy worker must be a model name like gemini-4-carbon (see: agy models)' }
  }
  if (request.effort && !isAgyEffort(request.effort)) {
    return { ok: false, error: `--effort for an agy worker must be one of ${AGY_EFFORTS.join(', ')}` }
  }
  const asked = isAgyEffort(request.effort) ? request.effort : null
  if (request.model) {
    const problem = agyModelProblem(request.model, request.effort, catalog)
    return problem ? { ok: false, error: problem } : { ok: true, data: { agent: 'agy', model: request.model, effort: asked } }
  }
  const effort = asked ?? WORKER_MODEL_TABLE[kind].agy.effort
  const model = agyModelFor(kind, effort, catalog)
  return { ok: true, data: { agent: 'agy', model, effort: model ? null : effort } }
}

/** 값이 있어야 하는 인자 (없으면 '', 값 없이 플래그만 오면 실패) */
function valueArg(args: ControlArgs, name: string): Result<string> {
  const value = args[name]
  if (value === undefined) return { ok: true, data: '' }
  if (typeof value !== 'string') return { ok: false, error: `--${name} needs a value` }
  return { ok: true, data: value.trim() }
}

/** --kind, --heavy 읽기 */
export function kindArgs(args: ControlArgs): Result<{ kind: WorkKind; isHeavy: boolean }> {
  const kind = valueArg(args, 'kind')
  if (!kind.ok) return kind
  if (kind.data && !isWorkKind(kind.data)) return { ok: false, error: `--kind must be ${WORK_KINDS.join('|')}` }
  if (args.heavy !== undefined && args.heavy !== true) return { ok: false, error: '--heavy takes no value' }
  return { ok: true, data: { kind: (kind.data || DEFAULT_WORK_KIND) as WorkKind, isHeavy: args.heavy === true } }
}

/**
 * task-add의 배정 인자를 읽어 배정을 정한다. 모델 목록은 그 AI의 작업일 때만 읽는다.
 * loadCodex, loadAgy: 목록을 읽는다 (없거나 깨졌으면 null)
 */
export async function resolveTaskModel(
  agent: AgentKind,
  args: ControlArgs,
  loadCodex: () => Promise<CodexCatalog | null>,
  loadAgy: () => Promise<AgyCatalog | null> = async () => null
): Promise<Result<TaskModel>> {
  const kinds = kindArgs(args)
  if (!kinds.ok) return kinds
  const model = valueArg(args, 'model')
  if (!model.ok) return model
  const effort = valueArg(args, 'effort')
  if (!effort.ok) return effort
  const request = { model: model.data, effort: effort.data }
  const { kind, isHeavy } = kinds.data
  const plan = async (): Promise<Result<WorkerModel>> => {
    if (agent === 'codex') return planCodex(kind, isHeavy, request, await loadCodex())
    return agent === 'agy' ? planAgy(kind, request, await loadAgy()) : planClaude(kind, isHeavy, request)
  }
  const planned = await plan()
  return planned.ok ? { ok: true, data: { kind, isHeavy, workerModel: planned.data } } : planned
}

/**
 * 일찍 끝난 까닭이 모델일 수 있는지: 명령에 모델 인자(--model / -m)가 붙은 배정인지. (Codex 기본 모델이면 붙지 않는다)
 * agy는 없는 모델을 줘도 끝나지 않고 기본 모델로 뜨므로 해당하지 않는다.
 */
export function hasModelFlag(model: WorkerModel | null | undefined): boolean {
  const checked = parseWorkerModel(model)
  return checked?.agent === 'claude' || (checked?.agent === 'codex' && checked.model !== null)
}

/**
 * 일꾼 탭 명령에 붙일 인자 조각 (앞에 공백 하나, 없으면 빈 글).
 * 한 번 더 검사해서, 모양이 하나라도 틀리면 아무것도 붙이지 않는다. (사용자 기본 모델로 뜬다)
 */
export function workerModelFlags(model: WorkerModel | null | undefined): string {
  const checked = parseWorkerModel(model)
  if (!checked) return ''
  if (checked.agent === 'claude') {
    const fallback = checked.fallback.length > 0 ? ` --fallback-model ${checked.fallback.join(',')}` : ''
    const effort = checked.effort ? ` --effort ${checked.effort}` : ''
    return ` --model ${checked.model}${fallback}${effort}`
  }
  if (checked.agent === 'agy') {
    return `${checked.model ? ` --model ${checked.model}` : ''}${checked.effort ? ` --effort ${checked.effort}` : ''}`
  }
  const slug = checked.model ? ` -m ${checked.model}` : ''
  const effort = checked.effort ? ` -c model_reasoning_effort=${checked.effort}` : ''
  return `${slug}${effort}`
}
