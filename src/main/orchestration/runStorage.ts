// 지휘 작업판을 사용자 데이터 폴더에 저장하고 읽는다. (에이전트가 건드릴 수 없는 곳)
// 망가진 파일은 건너뛴다. 저장은 임시 파일에 쓴 뒤 이름을 바꿔 반쯤 쓴 파일이 남지 않게 한다.
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isAbsolute } from 'node:path'
import { DEFAULT_WORK_KIND, isWorkKind, parseWorkerModel, type WorkerModel } from '../../shared/workerModels'
import { AGENT_KINDS } from '../../shared/settings'
import { writeWithRetry } from '../safeFile'
import { isVerdict, type TaskReview } from './reviewGate'
import { isWorkerLimit, RUN_LIMITS, type AgentKind, type MergeState, type Run, type Task, type TaskStatus } from './runModel'

const RUN_ID_PATTERN = /^r-[0-9a-f]{8}$/
const TASK_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,15}$/
/** 일꾼에게 주는 지시문 보관본의 최대 크기 */
export const MAX_BRIEF_CHARS = 32 * 1024
const TASK_STATUSES: readonly TaskStatus[] = ['waiting', 'running', 'done', 'failed', 'stopped']
const RUN_STATUSES: readonly Run['status'][] = ['active', 'paused', 'finished']
const MERGE_STATES: readonly MergeState[] = ['none', 'pending', 'merged', 'kept']
const BRANCH_PATTERN = /^mterm\/r-[0-9a-f]{8}\/[A-Za-z][A-Za-z0-9_-]{0,15}$/
const COMMIT_PATTERN = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/
/** 검토가 필요한 까닭의 최대 길이 */
const MAX_NEED_LENGTH = 200

type Fields = Record<string, unknown>
const isRecord = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])

/** 결과 파일은 그 지휘 폴더 안이어야 한다. (저장 파일을 고쳐 엉뚱한 파일을 가리키지 못하게) */
function insideRunFolder(path: string | null, runId: string): string | null {
  if (path === null) return null
  const prefix = `.multiterm/runs/${runId}/`
  return path.startsWith(prefix) && !path.slice(prefix.length).split('/').includes('..') ? path : null
}

/** 일꾼 모델 배정: 검사를 통과하고 그 작업의 에이전트와 같을 때만 (아니면 배정 없음) */
function savedWorkerModel(raw: unknown, agent: AgentKind): WorkerModel | null {
  const model = parseWorkerModel(raw)
  return model && model.agent === agent ? model : null
}

const savedTaskId = (raw: unknown): string | null => (typeof raw === 'string' && TASK_ID_PATTERN.test(raw) ? raw : null)
const savedCommit = (raw: unknown): string | null => (typeof raw === 'string' && COMMIT_PATTERN.test(raw) ? raw : null)

/** 받은 검토: 하나라도 모양이 틀리면 버린다 (통과로 치지 않는다) */
function savedReview(raw: unknown): TaskReview | null {
  if (!isRecord(raw)) return null
  const by = savedTaskId(raw.by)
  const commit = savedCommit(raw.commit)
  return by && commit && isVerdict(raw.verdict) ? { by, verdict: raw.verdict, commit } : null
}

function parseTask(raw: unknown, runId: string): Task | null {
  if (!isRecord(raw)) return null
  const id = text(raw.id)
  const title = text(raw.title)
  const briefFile = text(raw.briefFile)
  const briefText = text(raw.briefText)
  if (!id || !TASK_ID_PATTERN.test(id) || !title || !briefFile || briefText === null || briefText.length > MAX_BRIEF_CHARS) {
    return null
  }
  if (!AGENT_KINDS.includes(raw.agent as AgentKind) || !TASK_STATUSES.includes(raw.status as TaskStatus)) return null
  return {
    id,
    title,
    agent: raw.agent as AgentKind,
    kind: isWorkKind(raw.kind) ? raw.kind : DEFAULT_WORK_KIND,
    isHeavy: raw.isHeavy === true,
    workerModel: savedWorkerModel(raw.workerModel, raw.agent as AgentKind),
    isAdopted: raw.isAdopted === true,
    isAttemptReturned: raw.isAttemptReturned === true,
    briefFile,
    briefText,
    dependsOn: texts(raw.dependsOn),
    files: texts(raw.files),
    isReadOnly: raw.isReadOnly === true,
    isIsolated: raw.isIsolated === true,
    branch: typeof raw.branch === 'string' && BRANCH_PATTERN.test(raw.branch) ? raw.branch : null,
    worktreeDir: typeof raw.worktreeDir === 'string' && isAbsolute(raw.worktreeDir) ? raw.worktreeDir : null,
    mergeState: MERGE_STATES.includes(raw.mergeState as MergeState) ? (raw.mergeState as MergeState) : 'none',
    status: raw.status as TaskStatus,
    attempts: typeof raw.attempts === 'number' && Number.isInteger(raw.attempts) && raw.attempts >= 0 ? raw.attempts : 0,
    workerTabId: text(raw.workerTabId),
    summary: text(raw.summary),
    resultFile: insideRunFolder(text(raw.resultFile), runId),
    reason: text(raw.reason),
    reviewOf: savedTaskId(raw.reviewOf),
    reviewedCommit: savedCommit(raw.reviewedCommit),
    verdict: isVerdict(raw.verdict) ? raw.verdict : null,
    review: savedReview(raw.review),
    reworks: typeof raw.reworks === 'number' && Number.isInteger(raw.reworks) && raw.reworks >= 0 ? raw.reworks : 0,
    reviewNeeded: text(raw.reviewNeeded)?.slice(0, MAX_NEED_LENGTH) ?? null,
    relayedFrom: AGENT_KINDS.filter((agent) => texts(raw.relayedFrom).includes(agent)),
    isContinued: raw.isContinued === true
  }
}

/** 저장 파일 하나를 읽는다. 모양이 틀리면 null. (지휘자에게 아직 전하지 않은 일은 버린다) */
export function parseRun(raw: unknown): Run | null {
  if (!isRecord(raw)) return null
  const id = text(raw.id)
  const projectId = text(raw.projectId)
  if (!id || !RUN_ID_PATTERN.test(id) || !projectId) return null
  if (!RUN_STATUSES.includes(raw.status as Run['status']) || !Array.isArray(raw.tasks)) return null
  const tasks = raw.tasks.map((task) => parseTask(task, id))
  if (tasks.some((task) => task === null) || tasks.length > RUN_LIMITS.maxTasks + RUN_LIMITS.maxReviews) return null
  const nextSeq = typeof raw.nextSeq === 'number' && Number.isInteger(raw.nextSeq) && raw.nextSeq >= 1 ? raw.nextSeq : 1
  return {
    id,
    projectId,
    orchestratorTabId: text(raw.orchestratorTabId),
    status: raw.status as Run['status'],
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
    tasks: tasks as Task[],
    events: [],
    nextSeq,
    ackedSeq: nextSeq - 1,
    workersApproved: raw.workersApproved === true,
    ...(raw.relayApproved === true ? { relayApproved: true } : {}),
    // 사용자가 허용한 일꾼 한도: 1~10의 정수만 믿는다. (아니면 기본 한도)
    ...(isWorkerLimit(raw.maxWorkers) ? { maxWorkers: raw.maxWorkers } : {})
  }
}

export function newRunId(randomHex: string): string {
  return `r-${randomHex.slice(0, 8)}`
}

export async function loadRuns(dir: string): Promise<Run[]> {
  const names = await readdir(dir).catch(() => [] as string[])
  const runs: Run[] = []
  for (const name of names) {
    if (!/^r-[0-9a-f]{8}\.json$/.test(name)) continue
    try {
      const run = parseRun(JSON.parse(await readFile(join(dir, name), 'utf8')))
      if (run) runs.push(run)
    } catch {
      // 망가진 파일은 건너뛴다.
    }
  }
  return runs
}

/** 같은 지휘를 겹쳐 저장하지 않는다 (RunSaver가 한 번에 하나씩 부른다) */
export async function saveRun(dir: string, run: Run): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeWithRetry(join(dir, `${run.id}.json`), JSON.stringify(run, null, 2))
}
