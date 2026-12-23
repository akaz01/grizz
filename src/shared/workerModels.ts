// 일꾼 모델 배정표와 배정 결과의 모양·표시 글. (메인과 화면이 함께 쓴다)
// 배정표는 이 파일의 WORKER_MODEL_TABLE 한 곳에만 있다: 사용자가 바꾸라고 하면 여기만 고친다.
import { t } from './i18n'
import { AGENT_LABEL, type AgentKind } from './settings'

/** 작업 종류 (지휘자가 task-add --kind 로 고른다) */
export const WORK_KINDS = ['design', 'plan', 'review', 'build', 'research', 'visual'] as const
export type WorkKind = (typeof WORK_KINDS)[number]
export const DEFAULT_WORK_KIND: WorkKind = 'build'

/** Claude 모델 (강한 것부터) */
export const CLAUDE_TIERS = ['fable', 'opus', 'sonnet', 'haiku'] as const
export type ClaudeTier = (typeof CLAUDE_TIERS)[number]
/** Claude Code `--effort` 값 (약한 것부터) */
export const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type ClaudeEffort = (typeof CLAUDE_EFFORTS)[number]

/** Codex `model_reasoning_effort` 값 (약한 것부터) */
export const CODEX_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const
export type CodexEffort = (typeof CODEX_EFFORTS)[number]
/** 자동으로는 고르지 않는 노력 단계 (사용자가 원해서 지휘자가 --effort로 줄 때만) */
export const MANUAL_ONLY_EFFORTS: readonly string[] = ['max', 'ultra']
/** Codex 모델 목록을 읽지 못했을 때 쓸 수 있는 노력 단계 (어느 모델이든 받는 값) */
export const CODEX_EFFORTS_WITHOUT_LIST: readonly CodexEffort[] = ['low', 'medium', 'high']

/** Codex 모델 계열 (slug에 든 낱말로 가린다) */
export const CODEX_FAMILIES = ['astra', 'sol', 'terra', 'luna'] as const
export type CodexFamily = (typeof CODEX_FAMILIES)[number]
/** 고른 계열이 목록에 없을 때 쓰는 계열 */
export const CODEX_FALLBACK_FAMILY: CodexFamily = 'sol'
/** 명령에 붙일 수 있는 Codex 모델 이름 모양 (영소문자·숫자·. -) */
export const CODEX_SLUG_PATTERN = /^[a-z0-9][a-z0-9.-]{0,40}$/
/** 일꾼에게 절대 쓰지 않는 Codex 모델 (Codex의 자동 승인 검토용) */
export const CODEX_REFUSED_SLUGS: readonly string[] = ['codex-auto-review']

/** agy `--effort` 값 (약한 것부터). 모델마다 받는 값이 달라 어느 모델이든 받는 것만 쓴다 */
export const AGY_EFFORTS = ['low', 'medium', 'high'] as const
export type AgyEffort = (typeof AGY_EFFORTS)[number]
/** agy(Gemini) 모델 계열 */
export const AGY_FAMILIES = ['carbon', 'neon', 'helium'] as const
export type AgyFamily = (typeof AGY_FAMILIES)[number]
/** 명령에 붙일 수 있는 agy 모델 이름 모양 (예: gemini-4-carbon) */
export const AGY_SLUG_PATTERN = CODEX_SLUG_PATTERN

export interface ClaudeRule {
  /** 이 일에 가장 맞는 모델 */
  best: ClaudeTier
  /** 이 일을 해낼 수 있는 가장 약한 모델 (대체 사슬은 여기까지만) */
  min: ClaudeTier
  /** 무거운 일(--heavy)이면 오르는 모델 */
  up?: ClaudeTier
  /** 붙일 --effort (null이면 Claude 기본) */
  effort: ClaudeEffort | null
}

export interface CodexRule {
  family: CodexFamily
  effort: CodexEffort
  /** 무거운 일(--heavy)일 때의 노력 단계 */
  heavyEffort: CodexEffort
}

/** 계열의 가장 새 모델을 쓴다. 목록에 그 계열이 없으면 사용자가 agy에서 골라 둔 모델 */
export interface AgyRule {
  family: AgyFamily
  effort: AgyEffort
}

/** 작업 종류마다 AI별 배정. (사용자 지시 2026-12-03: astra가 비싸서 설계만 astra, 계획·검토는 sol) */
export const WORKER_MODEL_TABLE: Readonly<Record<WorkKind, { claude: ClaudeRule; codex: CodexRule; agy: AgyRule }>> = {
  design: {
    claude: { best: 'fable', min: 'opus', effort: 'high' },
    codex: { family: 'astra', effort: 'high', heavyEffort: 'xhigh' },
    agy: { family: 'carbon', effort: 'high' }
  },
  plan: {
    claude: { best: 'opus', min: 'sonnet', effort: 'high' },
    codex: { family: 'sol', effort: 'high', heavyEffort: 'high' },
    agy: { family: 'carbon', effort: 'high' }
  },
  review: {
    claude: { best: 'opus', min: 'opus', up: 'fable', effort: 'high' },
    codex: { family: 'sol', effort: 'high', heavyEffort: 'xhigh' },
    agy: { family: 'carbon', effort: 'high' }
  },
  build: {
    claude: { best: 'sonnet', min: 'sonnet', effort: null },
    codex: { family: 'sol', effort: 'medium', heavyEffort: 'medium' },
    agy: { family: 'neon', effort: 'medium' }
  },
  research: {
    claude: { best: 'haiku', min: 'haiku', effort: null },
    codex: { family: 'luna', effort: 'low', heavyEffort: 'low' },
    agy: { family: 'helium', effort: 'low' }
  },
  visual: {
    claude: { best: 'sonnet', min: 'sonnet', effort: null },
    codex: { family: 'terra', effort: 'medium', heavyEffort: 'medium' },
    agy: { family: 'neon', effort: 'medium' }
  }
}

/** Claude 일꾼 배정: --model, --fallback-model(쉼표 목록), --effort */
export interface ClaudeWorkerModel {
  agent: 'claude'
  model: ClaudeTier
  fallback: ClaudeTier[]
  effort: ClaudeEffort | null
}

/** Codex 일꾼 배정: -m (null이면 사용자 기본 모델), -c model_reasoning_effort */
export interface CodexWorkerModel {
  agent: 'codex'
  model: string | null
  effort: CodexEffort | null
}

/** agy 일꾼 배정: --model (null이면 사용자가 agy에서 골라 둔 모델), --effort (null이면 그 모델의 기본) */
export interface AgyWorkerModel {
  agent: 'agy'
  model: string | null
  effort: AgyEffort | null
}

export type WorkerModel = ClaudeWorkerModel | CodexWorkerModel | AgyWorkerModel

/** 지휘자가 직접 준 --model / --effort (없으면 빈 글) */
export interface ModelRequest {
  model: string
  effort: string
}

const includes = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value)

export const isWorkKind = (value: unknown): value is WorkKind => includes(WORK_KINDS, value)
export const isClaudeTier = (value: unknown): value is ClaudeTier => includes(CLAUDE_TIERS, value)
export const isClaudeEffort = (value: unknown): value is ClaudeEffort => includes(CLAUDE_EFFORTS, value)
export const isCodexEffort = (value: unknown): value is CodexEffort => includes(CODEX_EFFORTS, value)

export const isAgyEffort = (value: unknown): value is AgyEffort => includes(AGY_EFFORTS, value)
/** 명령에 붙여도 되는 agy 모델 이름인지 (있는 모델인지는 알 수 없다: 없는 이름이면 agy가 기본 모델로 뜬다) */
export const isAgySlug = (value: unknown): value is string => typeof value === 'string' && AGY_SLUG_PATTERN.test(value)

/** 명령에 붙여도 되는 Codex 모델 이름인지 (모양이 맞고 거절 목록에 없음) */
export function isCodexSlug(value: unknown): value is string {
  return typeof value === 'string' && CODEX_SLUG_PATTERN.test(value) && !CODEX_REFUSED_SLUGS.includes(value)
}

/** 대체 사슬: 주 모델보다 약한 모델만, 강한 것부터 차례로, 겹치지 않게 */
function isFallbackChain(model: ClaudeTier, fallback: unknown): fallback is ClaudeTier[] {
  if (!Array.isArray(fallback) || fallback.length >= CLAUDE_TIERS.length) return false
  let previous = CLAUDE_TIERS.indexOf(model)
  for (const tier of fallback) {
    if (!isClaudeTier(tier) || CLAUDE_TIERS.indexOf(tier) <= previous) return false
    previous = CLAUDE_TIERS.indexOf(tier)
  }
  return true
}

/** 저장 파일·화면에서 받은 배정을 검사한다. 모양이 하나라도 틀리면 null */
export function parseWorkerModel(raw: unknown): WorkerModel | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const { agent, model, fallback, effort } = raw as Record<string, unknown>
  if (agent === 'claude') {
    if (!isClaudeTier(model) || !isFallbackChain(model, fallback)) return null
    if (effort !== null && !isClaudeEffort(effort)) return null
    return { agent, model, fallback: [...fallback], effort }
  }
  if (agent === 'codex') {
    if (model !== null && !isCodexSlug(model)) return null
    if (effort !== null && !isCodexEffort(effort)) return null
    return { agent, model, effort }
  }
  if (agent === 'agy') {
    if (model !== null && !isAgySlug(model)) return null
    if (effort !== null && !isAgyEffort(effort)) return null
    return { agent, model, effort }
  }
  return null
}

const capitalize = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1)

/** 화면·status에 보일 한 줄 (예: "Claude Sonnet", "Codex gpt-6.2-astra · high"). 배정이 없으면 에이전트 이름만 */
export function workerModelLabel(model: WorkerModel | null, agent: AgentKind): string {
  if (!model) return AGENT_LABEL[agent]
  const effort = model.effort ? ` · ${model.effort}` : ''
  if (model.agent === 'claude') return `Claude ${capitalize(model.model)}${effort}`
  return `${AGENT_LABEL[model.agent]} ${model.model ?? t('기본 모델')}${effort}`
}
