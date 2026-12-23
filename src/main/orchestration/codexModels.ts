// Codex 일꾼의 모델 고르기. 계정마다 쓸 수 있는 모델이 달라서, Codex가 받아 둔 모델 목록 파일
// (models_cache.json) 한 파일만 읽는다. 같은 폴더의 다른 파일(로그인 정보 등)은 절대 열지 않는다.
// 읽는 칸은 slug·visibility·priority·supported_reasoning_levels의 effort·description 뿐이다.
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { Result } from '../../shared/ipc'
import {
  CODEX_EFFORTS,
  CODEX_EFFORTS_WITHOUT_LIST,
  CODEX_FALLBACK_FAMILY,
  CODEX_FAMILIES,
  isCodexEffort,
  isCodexSlug,
  MANUAL_ONLY_EFFORTS,
  WORKER_MODEL_TABLE,
  type CodexEffort,
  type CodexFamily,
  type CodexWorkerModel,
  type ModelRequest,
  type WorkKind
} from '../../shared/workerModels'
import { cleanLine } from './runModel'

export const CODEX_CACHE_FILE = 'models_cache.json'
/** 이보다 큰 목록 파일은 읽지 않는다 */
export const MAX_CODEX_CACHE_BYTES = 1024 * 1024
/** 목록에서 받는 모델 수 */
const MAX_CODEX_MODELS = 100
/** 설명 한 줄 길이 (자료로만 보여 준다) */
const MAX_DESCRIPTION = 120

export interface CodexModelInfo {
  slug: string
  family: CodexFamily | null
  priority: number
  /** 이 모델이 받는 노력 단계 (약한 것부터, 모르는 값은 뺌) */
  efforts: CodexEffort[]
  description: string
}

/** 일꾼에게 쓸 수 있는 Codex 모델 (보이는 것만, priority 순서) */
export interface CodexCatalog {
  models: CodexModelInfo[]
}

/** Codex 폴더: CODEX_HOME(절대 경로일 때만), 없으면 사용자 폴더의 .codex */
export function codexHomeDir(env: Record<string, string | undefined> = process.env, home: string = homedir()): string {
  const codexHome = env.CODEX_HOME
  return codexHome && isAbsolute(codexHome) ? codexHome : join(home, '.codex')
}

/** 모델 목록 파일 경로 */
export function codexCachePath(env: Record<string, string | undefined> = process.env, home: string = homedir()): string {
  return join(codexHomeDir(env, home), CODEX_CACHE_FILE)
}

/** slug에 든 계열 낱말 (gpt-6.2-astra → astra) */
export function codexFamilyOf(slug: string): CodexFamily | null {
  return slug.split('-').find((part): part is CodexFamily => (CODEX_FAMILIES as readonly string[]).includes(part)) ?? null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function effortsOf(levels: unknown): CodexEffort[] {
  if (!Array.isArray(levels)) return []
  const found = new Set(levels.flatMap((level) => (isRecord(level) && isCodexEffort(level.effort) ? [level.effort] : [])))
  return CODEX_EFFORTS.filter((effort) => found.has(effort))
}

/** 모델 한 줄: 보이는(list) 모델이고 이름이 안전할 때만 */
function parseModel(raw: unknown): CodexModelInfo | null {
  if (!isRecord(raw) || raw.visibility !== 'list' || !isCodexSlug(raw.slug)) return null
  const priority = typeof raw.priority === 'number' && Number.isFinite(raw.priority) ? raw.priority : Number.MAX_SAFE_INTEGER
  return {
    slug: raw.slug,
    family: codexFamilyOf(raw.slug),
    priority,
    efforts: effortsOf(raw.supported_reasoning_levels),
    description: typeof raw.description === 'string' ? cleanLine(raw.description, MAX_DESCRIPTION) : ''
  }
}

/** 목록 파일 내용을 검사한다. 모양이 틀리면(models가 목록이 아님) null */
export function parseCodexCatalog(raw: unknown): CodexCatalog | null {
  if (!isRecord(raw) || !Array.isArray(raw.models)) return null
  const models = raw.models
    .slice(0, MAX_CODEX_MODELS)
    .flatMap((item) => {
      const model = parseModel(item)
      return model ? [model] : []
    })
    .sort((a, b) => a.priority - b.priority)
  return { models }
}

/** 파일을 연 채로 한도+1바이트까지만 읽는다. (크기를 먼저 보고 읽는 사이에 파일이 바뀌어도 한도를 넘지 않게) 넘으면 null */
async function readLimited(path: string, limit: number): Promise<Buffer | null> {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(limit + 1)
    let total = 0
    while (total < buffer.length) {
      const { bytesRead } = await handle.read(buffer, total, buffer.length - total, total)
      if (bytesRead === 0) break
      total += bytesRead
    }
    return total > limit ? null : buffer.subarray(0, total)
  } finally {
    await handle.close()
  }
}

/** 목록 파일을 읽는다. 없거나·너무 크거나·깨졌으면(폴더 포함) null */
export async function readCodexCatalog(path: string): Promise<CodexCatalog | null> {
  try {
    const bytes = await readLimited(path, MAX_CODEX_CACHE_BYTES)
    return bytes ? parseCodexCatalog(JSON.parse(bytes.toString('utf8'))) : null
  } catch {
    return null
  }
}

/**
 * 일꾼 탭을 띄울 때 쓸 Codex 배정: 저장된 모델이 지금 목록에 없으면(목록을 못 읽은 때 포함) -m 없이
 * 사용자 기본 모델로, 노력 단계는 어느 모델이든 받는 값(low·medium·high) 안으로 맞춘다.
 */
export function codexModelForLaunch(model: CodexWorkerModel, catalog: CodexCatalog | null): CodexWorkerModel {
  if (!model.model || catalog?.models.some((candidate) => candidate.slug === model.model)) return model
  const effort = model.effort ? fitEffort(model.effort, CODEX_EFFORTS_WITHOUT_LIST) : null
  return { agent: 'codex', model: null, effort }
}

/** mterm status에 보일 목록 (설명은 Codex가 받아 둔 자료) */
export function codexModelList(catalog: CodexCatalog): { slug: string; about: string }[] {
  return catalog.models.map((model) => ({ slug: model.slug, about: model.description }))
}

/** 계열에서 priority가 가장 작은 모델 */
function pickFamily(catalog: CodexCatalog, family: CodexFamily): CodexModelInfo | null {
  return catalog.models.find((model) => model.family === family) ?? null
}

/**
 * 원하는 노력 단계를 지원하는 값으로 맞춘다: 가장 가까운 아래로, 아래가 없으면 위로(max·ultra 제외).
 * 맞출 값이 없으면 null (붙이지 않음)
 */
export function fitEffort(wanted: CodexEffort, supported: readonly CodexEffort[]): CodexEffort | null {
  const index = CODEX_EFFORTS.indexOf(wanted)
  const below = CODEX_EFFORTS.slice(0, index + 1).filter((effort) => supported.includes(effort))
  if (below.length > 0) return below[below.length - 1]
  return supported.find((effort) => !MANUAL_ONLY_EFFORTS.includes(effort)) ?? null
}

const NO_LIST =
  'Grizz could not read the Codex model list on this PC (models_cache.json), so it cannot check --model; leave out --model to use the user default Codex model'

/** 지휘자가 고른 모델: 보이는 목록에 있어야 한다 */
function chosenModel(slug: string, catalog: CodexCatalog | null): Result<CodexModelInfo> {
  if (!catalog) return { ok: false, error: NO_LIST }
  const found = isCodexSlug(slug) ? catalog.models.find((model) => model.slug === slug) : undefined
  if (found) return { ok: true, data: found }
  const allowed = catalog.models.map((model) => model.slug).join(', ') || '(none)'
  return { ok: false, error: `--model must be one of the Codex models listed for this account: ${allowed}` }
}

/** 지휘자가 고른 노력 단계: 그 모델(모르면 low·medium·high)이 받는 값이어야 한다 */
function chosenEffort(effort: string, supported: readonly CodexEffort[], slug: string | null): Result<CodexEffort> {
  if (isCodexEffort(effort) && supported.includes(effort)) return { ok: true, data: effort }
  const who = slug ?? 'the default Codex model (model list unreadable)'
  return { ok: false, error: `${who} does not support --effort ${effort}; use one of ${supported.join(', ') || '(none)'}` }
}

/** 표에서 고른 모델 (그 계열 → sol → 없으면 null: 사용자 기본 모델) */
function tableModel(kind: WorkKind, catalog: CodexCatalog | null): CodexModelInfo | null {
  if (!catalog) return null
  return pickFamily(catalog, WORKER_MODEL_TABLE[kind].codex.family) ?? pickFamily(catalog, CODEX_FALLBACK_FAMILY)
}

/** Codex 일꾼의 모델·노력 단계를 정한다. (max·ultra는 지휘자가 --effort로 줄 때만) */
export function planCodex(kind: WorkKind, isHeavy: boolean, request: ModelRequest, catalog: CodexCatalog | null): Result<CodexWorkerModel> {
  let model: CodexModelInfo | null
  if (request.model) {
    const chosen = chosenModel(request.model, catalog)
    if (!chosen.ok) return chosen
    model = chosen.data
  } else {
    model = tableModel(kind, catalog)
  }
  const supported = model ? model.efforts : CODEX_EFFORTS_WITHOUT_LIST
  const slug = model?.slug ?? null
  if (request.effort) {
    const effort = chosenEffort(request.effort, supported, slug)
    return effort.ok ? { ok: true, data: { agent: 'codex', model: slug, effort: effort.data } } : effort
  }
  const rule = WORKER_MODEL_TABLE[kind].codex
  const effort = fitEffort(isHeavy ? rule.heavyEffort : rule.effort, supported)
  return { ok: true, data: { agent: 'codex', model: slug, effort } }
}
