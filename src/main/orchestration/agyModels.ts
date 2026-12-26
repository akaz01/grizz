// agy 일꾼의 모델 고르기. agy에는 "그 계열의 최신"을 뜻하는 별명이 없으므로, `agy models` 목록에서
// 일에 맞는 계열의 가장 새 버전을 고른다. (새 모델이 나오면 앱을 고치지 않아도 따라간다)
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { CODEX_EFFORTS, isAgySlug, WORKER_MODEL_TABLE, type AgyFamily, type CodexEffort, type WorkKind } from '../../shared/workerModels'
import { IS_MAC } from '../../shared/platform'
import { findProgram } from '../git/gitPath'
import { fitEffort } from './codexModels'

/** 받은 목록을 다시 묻지 않는 시간 (목록 받기는 3~4초 걸리고 인터넷을 쓴다) */
export const AGY_LIST_TTL_MS = 6 * 60 * 60 * 1000
/** 목록을 못 받았을 때 다시 묻기까지의 시간 */
export const AGY_LIST_RETRY_MS = 5 * 60 * 1000
/** 목록을 기다리는 시간 (mterm이 task-add의 답을 기다리는 시간보다 짧아야 한다: control.ts의 clientTimeoutMs) */
export const AGY_LIST_TIMEOUT_MS = 12_000
const MAX_LIST_BYTES = 256 * 1024
const MAX_AGY_MODELS = 100

export interface AgyModelInfo {
  slug: string
  /** gemini-4-carbon-high → carbon */
  family: string
  /** 버전 숫자들 (4.5 → [4, 5], 버전이 없는 이름은 []) */
  version: number[]
  effort: CodexEffort
}

export interface AgyCatalog {
  /** 앱이 스스로 고를 수 있는 Gemini 모델 */
  models: AgyModelInfo[]
  /** 목록의 모든 이름 (agy가 함께 주는 다른 회사 모델 포함: 직접 준 이름을 확인할 때 쓴다) */
  names: string[]
}

/** gemini-<버전>-<계열>-<깊이>. 다른 회사의 모델과 여러 일꾼을 부리는 orchestrator는 고르지 않는다 */
const MODEL_NAME = /^gemini-(?:(\d{1,4}(?:\.\d{1,4}){0,2})-)?([a-z]{1,20})-(low|medium|high|xhigh)$/

/** `agy models`의 출력("이름 TAB 설명" 줄들)을 읽는다. 아는 모델이 하나도 없으면 null */
export function parseAgyModels(output: string): AgyCatalog | null {
  const names = output
    .split(/\r?\n/)
    .map((line) => line.split('\t')[0].trim())
    .filter(isAgySlug)
    .slice(0, MAX_AGY_MODELS)
  const models = names.flatMap((slug) => {
    const match = MODEL_NAME.exec(slug)
    return match ? [{ slug, family: match[2], version: (match[1] ?? '').split('.').filter(Boolean).map(Number), effort: match[3] as CodexEffort }] : []
  })
  return models.length > 0 ? { models, names } : null
}

/** 버전 비교: 새 것이 앞 */
function newerFirst(a: AgyModelInfo, b: AgyModelInfo): number {
  const at = [0, 1, 2].find((index) => (a.version[index] ?? 0) !== (b.version[index] ?? 0))
  return at === undefined ? 0 : (b.version[at] ?? 0) - (a.version[at] ?? 0)
}

/** 그 계열의 가장 새 버전에서, 원하는 깊이(없으면 가장 가까운 것)의 모델 이름. 그 계열이 없으면 null */
function newestOf(catalog: AgyCatalog, family: AgyFamily, wanted: CodexEffort): string | null {
  const [newest, ...others] = catalog.models.filter((model) => model.family === family).sort(newerFirst)
  if (!newest) return null
  const same = [newest, ...others.filter((model) => newerFirst(model, newest) === 0)]
  // fitEffort는 약한 것부터 적힌 목록을 받는다 (agy가 적은 순서는 정해져 있지 않다)
  const effort = fitEffort(wanted, CODEX_EFFORTS.filter((level) => same.some((model) => model.effort === level)))
  return same.find((model) => model.effort === effort)?.slug ?? null
}

/** 표에서 고른 모델 이름 (고를 수 없으면 null: 사용자가 agy에서 고른 모델) */
export function agyModelFor(kind: WorkKind, effort: CodexEffort, catalog: AgyCatalog | null): string | null {
  return catalog ? newestOf(catalog, WORKER_MODEL_TABLE[kind].agy.family, effort) : null
}

/** 지휘자가 직접 준 이름을 쓸 수 없는 까닭 (쓸 수 있으면 null). 깊이를 뺀 이름(gemini-4-carbon)도 받는다 */
export function agyModelProblem(name: string, effort: string, catalog: AgyCatalog | null): string | null {
  if (!catalog) return null
  if (catalog.names.includes(name)) {
    return effort ? `${name} already names its effort; leave out --effort` : null
  }
  const efforts = CODEX_EFFORTS.filter((level) => catalog.names.includes(`${name}-${level}`))
  if (efforts.length > 0) {
    return !effort || efforts.some((level) => level === effort) ? null : `--effort for ${name} must be ${efforts.join('|')}`
  }
  return `--model must be one of the agy models of this account: ${catalog.names.join(', ')}`
}

/** PATH에서 찾은 진짜 agy로 목록을 받는다. (작업 폴더에 놓인 agy.exe를 부르지 않게 전체 경로로) */
function runAgyModels(): Promise<string> {
  const program = findProgram(IS_MAC ? 'agy' : 'agy.exe', process.env.PATH ?? '')
  if (!program) return Promise.reject(new Error('agy is not on PATH'))
  return new Promise((resolve, reject) => {
    const options = { cwd: homedir(), timeout: AGY_LIST_TIMEOUT_MS, maxBuffer: MAX_LIST_BYTES, windowsHide: true, encoding: 'utf8' as const }
    execFile(program, ['models'], options, (error, stdout) => (error ? reject(error) : resolve(stdout)))
  })
}

/**
 * 목록을 읽는 함수. 뒤에서 도는 타이머 없이, agy에 일을 맡길 때만 묻고 한동안 기억한다.
 * 실패하면 전에 받은 목록(없으면 null)을 쓴다.
 */
export function createAgyModelReader(run: () => Promise<string> = runAgyModels, now: () => number = Date.now): () => Promise<AgyCatalog | null> {
  let known: AgyCatalog | null = null
  let freshUntil = -Infinity
  let pending: Promise<AgyCatalog | null> | null = null
  const load = async (): Promise<AgyCatalog | null> => {
    const read = await run().then(parseAgyModels, () => null)
    freshUntil = now() + (read ? AGY_LIST_TTL_MS : AGY_LIST_RETRY_MS)
    known = read ?? known
    return known
  }
  return () => {
    if (now() < freshUntil) return Promise.resolve(known)
    pending ??= load().finally(() => {
      pending = null
    })
    return pending
  }
}
