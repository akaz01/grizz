// 지휘(오케스트레이션) 작업판의 규칙. 원래 값은 건드리지 않고 항상 새 값을 돌려준다.
// 작업판은 지휘자 AI의 기억이 아니라 앱이 가진다. 그래야 지휘자가 꺼져도 이어갈 수 있다.
import type { Result } from '../../shared/ipc'
import { DEFAULT_WORK_KIND, workerModelLabel, type WorkerModel, type WorkKind } from '../../shared/workerModels'
import type { AgentKind } from '../../shared/settings'
import { recordReview, restartBlocker, reviewsOf, reviewStartBlocker, STOPPED_BY_ORCHESTRATOR, WORKER_EXITED, type TaskReview, type Verdict } from './reviewGate'

export type { AgentKind }

export type TaskStatus = 'waiting' | 'running' | 'done' | 'failed' | 'stopped'
/**
 * 격리(별도 작업 폴더) 작업의 합치기 상태
 * none: 격리 아님 · pending: 끝났고 합치기 전 · merged: 합침 · kept: 합치지 않고 브랜치만 남김
 */
export type MergeState = 'none' | 'pending' | 'merged' | 'kept'

export interface Task {
  /** 지휘자가 붙인 이름 (예: T1) */
  id: string
  title: string
  agent: AgentKind
  /** 작업 종류 (일꾼 모델 배정의 기준) */
  kind: WorkKind
  /** 무거운 일 (검토는 더 강한 모델, Codex는 더 높은 노력 단계) */
  isHeavy: boolean
  /** 일꾼 모델 배정 (null이면 배정 없음: 사용자 기본 모델. 5단계 전에 만든 작업) */
  workerModel: WorkerModel | null
  /** 사용자가 열어 둔 탭에 맡겨 일하는 중이거나 일했던 작업 (그 탭의 모델 그대로라 배정을 쓰지 않는다) */
  isAdopted: boolean
  /** 모델 실패로 보이는 시도를 이미 한 번 돌려받았다 (작업마다 한 번만) */
  isAttemptReturned: boolean
  /** 지시문 파일 (프로젝트 폴더 기준 경로, 참고용) */
  briefFile: string
  /**
   * 작업을 등록할 때 앱이 따로 보관한 지시문 내용. 일꾼은 이것을 받는다.
   * (등록 뒤에 누가 파일을 바꿔치기해도 일꾼에게 가는 지시는 바뀌지 않는다)
   */
  briefText: string
  /** 이 작업들이 끝나야 시작할 수 있다. */
  dependsOn: string[]
  /** 이 작업이 고칠 파일·폴더 (겹치는 작업은 동시에 돌리지 않는다) */
  files: string[]
  /** 파일을 고치지 않는 작업 (조사·검토). 다른 작업과 겹치지 않는다. */
  isReadOnly: boolean
  /** git 별도 작업 폴더(worktree)에서 일한다. 다른 작업과 파일이 겹쳐도 동시에 돌 수 있다. */
  isIsolated: boolean
  /** 격리 작업의 브랜치·작업 폴더(절대 경로) */
  branch: string | null
  worktreeDir: string | null
  mergeState: MergeState
  status: TaskStatus
  /** 일꾼을 띄운 횟수 */
  attempts: number
  workerTabId: string | null
  summary: string | null
  resultFile: string | null
  reason: string | null
  /** 검토 작업이면 검토할 작업의 이름 (--review-of) */
  reviewOf: string | null
  /** 검토 작업이 맡은 커밋 (띄울 때 앱이 정한다)과 내린 판정 */
  reviewedCommit: string | null
  verdict: Verdict | null
  /** 격리 작업이 받은 마지막 검토 (다시 고쳐 끝내면 비운다) */
  review: TaskReview | null
  /** 검토의 지적을 고치러 다시 띄운 횟수 */
  reworks: number
  /** 끝났을 때 잰, 합치기 전에 검토가 필요한 까닭 (필요 없으면 null) */
  reviewNeeded: string | null
  /** 사용량 한도에 걸려 이 작업을 넘겨준 AI들 (이어달리기, 오래된 것부터) */
  relayedFrom: AgentKind[]
  /** 지금 일꾼이 다른 AI가 하던 일을 이어받은 것인지 */
  isContinued: boolean
}

/** 일꾼의 AI가 막힌 까닭과, 앱이 한 일 */
export interface AgentBlock {
  agent: AgentKind
  why: 'limit' | 'login'
  /** asking_user: 이어받아도 되는지 묻는 중 · user_waits: 사용자가 기다리기를 고름 · no_agent: 맡을 AI가 없음 · failed: 넘기지 못함 · none: 이어받을 일이 아님 */
  relay: 'asking_user' | 'user_waits' | 'no_agent' | 'failed' | 'none'
}

export type RunEventBody =
  /** verdict: 검토 작업의 판정. reviewNeeded: 합치기 전에 다른 AI의 검토가 필요한 까닭 */
  | { type: 'task_done'; taskId: string; summary: string; resultFile: string | null; verdict?: Verdict; reviewNeeded?: string }
  | { type: 'task_failed'; taskId: string; reason: string }
  /**
   * 일꾼 셸이 끝났다. 배정 모델이 붙은 일꾼이 시작 직후(EARLY_EXIT_MS 안)에 끝났으면 hint와 그 모델 표시를 붙이고,
   * attemptReturned는 그 시도를 시도 횟수에서 뺐는지 (작업마다 한 번만). 셸을 띄우지도 못했으면 not_started와 까닭(error)
   */
  | { type: 'worker_exited'; taskId: string; hint?: 'model_may_be_unavailable' | 'agent_not_installed' | 'not_started'; model?: string; attemptReturned?: boolean; error?: string }
  | { type: 'worker_closed'; taskId: string }
  /** 일꾼이 사용자의 허락·선택을 기다린다 (지휘자는 사용자에게 그 탭을 보라고 알린다) */
  | { type: 'needs_user'; taskId: string }
  /** 일꾼이 보고 없이 오래 멈춰 있다 (지휘자는 peek으로 보고 send로 다시 지시할 수 있다) */
  | { type: 'stalled'; taskId: string }
  /** 일꾼의 AI가 사용량 한도나 로그인 문제로 멈췄다 */
  | ({ type: 'agent_blocked'; taskId: string } & AgentBlock)
  /** 사용량 한도에 걸린 작업을 다른 AI가 같은 폴더에서 이어받았다 */
  | { type: 'relayed'; taskId: string; from: AgentKind; to: AgentKind; model: string }
  /** 사용자가 [모두 멈춤]으로 일꾼을 멈췄다 (지휘자는 사용자에게 물어야 한다) */
  | { type: 'stopped_by_user'; taskId: string }
  /**
   * 일꾼의 질문이나 다른 작업에 전할 말 (to: orchestrator 또는 작업 이름). 일꾼끼리 직접 주고받지 않고
   * 늘 지휘자를 거친다: 지휘자가 읽고 답하거나(send) 다른 작업에 전할지 정한다. 글은 일꾼이 쓴 자료다.
   */
  | { type: 'message'; taskId: string; to: string; text: string }
  /** 보조 터미널의 셸이 끝났다 (까닭은 reason, exitCode는 셸이 스스로 끝났을 때만 숫자). 지휘자가 끈 것은 알리지 않는다 */
  | ({ type: 'term_exited'; term: string } & TermExit)
  /** 사용자가 보조 터미널 탭을 닫았다 */
  | { type: 'term_closed'; term: string }

/**
 * 보조 터미널이 끝난 까닭
 * exited: 명령이 스스로 끝남 · not-started: 셸을 만들지 못함 · restart-refused: 확인 없이 다시 켜려다 막힘
 * screen-closed: 화면 쪽(새로 고침·화면에서 끔)에서 셸이 꺼짐 · approval-expired: 확인받은 명령이 60초 안에 켜지지 않음
 */
export type TermExitReason = 'exited' | 'not-started' | 'restart-refused' | 'screen-closed' | 'approval-expired'

export interface TermExit {
  /** 셸의 종료 코드 (reason이 exited일 때만 숫자, 아니면 null) */
  exitCode: number | null
  reason: TermExitReason
  /** 일꾼 셸을 띄우지 못한 까닭 (사용자에게 보인 글) */
  error?: string
}

/** 보조 터미널에서 생긴 일 */
export type TermEventBody = Extract<RunEventBody, { type: 'term_exited' | 'term_closed' }>

/**
 * 지휘자에게 전할 일. 번호(seq)가 붙고, 지휘자가 "여기까지 받았다"(wait --since)고 알려야 지운다.
 * 그래서 기다리던 연결이 끊겨도 일을 잃지 않는다. (같은 일을 두 번 받을 수는 있다)
 */
export type RunEvent = RunEventBody & { seq: number }

export interface Run {
  id: string
  projectId: string
  orchestratorTabId: string | null
  status: 'active' | 'paused' | 'finished'
  createdAt: number
  tasks: Task[]
  /** 지휘자가 아직 받았다고 확인하지 않은 일 */
  events: RunEvent[]
  /** 다음 일에 붙일 번호 */
  nextSeq: number
  /** 지휘자가 여기까지 받았다고 확인한 번호 */
  ackedSeq: number
  /** 지휘마다 처음 일꾼을 띄울 때 사용자가 허용했는지 */
  workersApproved: boolean
  /** 사용량 한도에 걸린 작업을 다른 AI가 이어받아도 된다고 사용자가 허락했는지 (지휘마다 한 번) */
  relayApproved?: boolean
  /** 목록이 넘쳐 지휘자가 받기 전에 버린 일의 수 (다음 wait에서 알리고 0으로) */
  droppedEvents?: number
  /** 이 지휘에서 동시에 일하는 일꾼 수 한도 (없으면 RUN_LIMITS.maxRunningWorkers). 늘리기는 사용자가 허용한 것만 */
  maxWorkers?: number
}

export const RUN_LIMITS = {
  /** 한 지휘에서 동시에 일하는 일꾼 수 */
  maxRunningWorkers: 5,
  maxTasks: 20,
  /** 검토 작업(--review-of)은 따로 센다: 작업 칸이 다 차서 검토를 못 더해 합치지도 끝내지도 못하는 일이 없게 */
  maxReviews: 20,
  /** 작업 하나에 일꾼을 띄울 수 있는 횟수 (첫 시도 + 다시 1번) */
  maxAttempts: 2,
  maxEvents: 200
} as const

/** 일꾼 셸이 이 시간 안에 끝나면 배정 모델을 쓸 수 없었을 수 있다고 본다 */
export const EARLY_EXIT_MS = 20_000

/** 사용자가 허용해도 넘을 수 없는 동시 일꾼 수 */
export const WORKER_LIMIT_CEILING = 10

/** 이 지휘의 동시 일꾼 수 한도 */
export function workerLimitOf(run: Run): number {
  return run.maxWorkers ?? RUN_LIMITS.maxRunningWorkers
}

/** 한도로 쓸 수 있는 값인지 (1~10의 정수) */
export function isWorkerLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= WORKER_LIMIT_CEILING
}

/** 한도를 바꾼 새 지휘. (사용자 확인은 부르는 쪽이 먼저 받는다) 기본값이면 칸을 지운다 */
export function setWorkerLimit(run: Run, max: number): Result<Run> {
  if (!isWorkerLimit(max)) return fail(`--max must be a whole number from 1 to ${WORKER_LIMIT_CEILING}`)
  if (run.status === 'finished') return fail('this run is finished')
  const { maxWorkers: _previous, ...rest } = run
  return ok(max === RUN_LIMITS.maxRunningWorkers ? rest : { ...rest, maxWorkers: max })
}

/** 보조 터미널에서 생긴 일을 지휘자에게 전할 목록에 넣는다. (끝난 지휘는 그대로) */
export function noteTermEvent(run: Run, body: TermEventBody): Run {
  return run.status === 'finished' ? run : withEvent(run, body)
}

const TASK_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,15}$/
const MAX_TITLE_LENGTH = 60
const MAX_FILES = 30
const MAX_SUMMARY_LENGTH = 300
/** 일꾼이 지휘자에게 한 번에 보낼 수 있는 글 길이 */
export const MAX_MESSAGE_LENGTH = 2000
/** 작업 하나가 남길 수 있는, 지휘자가 아직 받지 않은 글의 수 (같은 질문을 되풀이해 목록을 채우지 않게) */
export const MAX_PENDING_MESSAGES = 5
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g
/**
 * 보이지 않는 글자: 폭 없는 글자·방향 바꾸기·태그 글자(\p{Cf}), 줄·문단 구분 문자, 변형 선택자.
 * 사람 눈에는 안 보이지만 AI는 읽으므로, 숨은 지시를 넣는 데 쓰일 수 있다.
 */
// oxlint-disable-next-line no-misleading-character-class -- 변형 선택자를 일부러 하나씩 찾는다
const INVISIBLE_CHARS = /[\p{Cf}\u2028\u2029\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu
/** 목록이 넘칠 때 먼저 버리는 일 (상태를 알리는 일은 지휘자가 받기 전까지 남긴다) */
const DROPPABLE_EVENTS: ReadonlySet<RunEventBody['type']> = new Set(['message', 'stalled'])

const ok = (data: Run): Result<Run> => ({ ok: true, data })
const fail = (error: string): Result<Run> => ({ ok: false, error })

export function createRun(input: { id: string; projectId: string; orchestratorTabId: string; now: number }): Run {
  return {
    id: input.id,
    projectId: input.projectId,
    orchestratorTabId: input.orchestratorTabId,
    status: 'active',
    createdAt: input.now,
    tasks: [],
    events: [],
    nextSeq: 1,
    ackedSeq: 0,
    workersApproved: false
  }
}

/** 여러 줄 글: 줄바꿈은 남기고 다른 제어 글자·보이지 않는 글자는 지운다. */
export function cleanText(text: string, max: number): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE_CHARS, '')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, ' ')
    .trim()
    .slice(0, max)
}

/** 한 줄짜리 글: 제어 문자·보이지 않는 글자를 빼고 길이를 자른다. */
export function cleanLine(text: string, max: number): string {
  return text.replace(INVISIBLE_CHARS, '').replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

/** 경로를 비교하기 좋게 (소문자, / 구분, 끝 / 제거, 앞 ./ 제거) */
function pathKey(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\.$/, '').replace(/\/+$/, '').toLowerCase()
}

/** 한쪽이 다른 쪽의 안에 있거나 같으면 겹친다. (src 와 src/login 은 겹침, "." 은 전체) */
export function filesOverlap(a: readonly string[], b: readonly string[]): boolean {
  return a.some((left) =>
    b.some((right) => {
      const x = pathKey(left)
      const y = pathKey(right)
      return x === y || x === '' || y === '' || x.startsWith(`${y}/`) || y.startsWith(`${x}/`)
    })
  )
}

export function replaceTask(run: Run, task: Task): Run {
  return { ...run, tasks: run.tasks.map((candidate) => (candidate.id === task.id ? task : candidate)) }
}

/**
 * 지휘자에게 전할 일을 더한다. 목록이 넘치면 글(message)·멈춤(stalled)부터 오래된 것을 버리고,
 * 그것이 없을 때만 가장 오래된 일을 버린다. 버린 수는 다음 wait에서 지휘자에게 알린다.
 */
export function withEvent(run: Run, body: RunEventBody): Run {
  const event = { ...body, seq: run.nextSeq } as RunEvent
  let events = [...run.events, event]
  let dropped = 0
  while (events.length > RUN_LIMITS.maxEvents) {
    const droppable = events.findIndex((candidate) => DROPPABLE_EVENTS.has(candidate.type))
    const index = droppable >= 0 ? droppable : 0
    events = events.filter((_, position) => position !== index)
    dropped += 1
  }
  return {
    ...run,
    nextSeq: run.nextSeq + 1,
    events,
    ...(dropped > 0 ? { droppedEvents: (run.droppedEvents ?? 0) + dropped } : {})
  }
}

export interface NewTask {
  id: string
  title: string
  agent: AgentKind
  briefFile: string
  briefText: string
  dependsOn: string[]
  files: string[]
  isReadOnly: boolean
  isIsolated: boolean
  /** 없으면 build */
  kind?: WorkKind
  isHeavy?: boolean
  /** 없으면 배정 없음 */
  workerModel?: WorkerModel | null
  /** 검토할 작업의 이름 (검토 작업만. planReview로 확인한 것) */
  reviewOf?: string | null
}

export function addTask(run: Run, input: NewTask): Result<Run> {
  if (run.status === 'finished') return fail('this run is finished')
  if (!TASK_ID_PATTERN.test(input.id)) return fail('task id must look like T1 (letters, digits, - or _, max 16)')
  if (run.tasks.some((task) => task.id.toLowerCase() === input.id.toLowerCase())) return fail(`task ${input.id} already exists`)
  const sameSort = run.tasks.filter((task) => (task.reviewOf !== null) === Boolean(input.reviewOf)).length
  if (input.reviewOf && sameSort >= RUN_LIMITS.maxReviews) return fail(`a run can have at most ${RUN_LIMITS.maxReviews} reviews; ask the user what to do`)
  if (!input.reviewOf && sameSort >= RUN_LIMITS.maxTasks) return fail(`a run can have at most ${RUN_LIMITS.maxTasks} tasks`)
  const title = cleanLine(input.title, MAX_TITLE_LENGTH)
  if (!title) return fail('title is required')
  const missing = input.dependsOn.find((id) => !run.tasks.some((task) => task.id === id))
  if (missing) return fail(`unknown task in --after: ${missing}`)
  const files = input.files.map((file) => file.trim()).filter(Boolean)
  if (files.length > MAX_FILES) return fail(`at most ${MAX_FILES} entries in --files`)
  if (!input.isReadOnly && !input.isIsolated && files.length === 0) {
    return fail('pass --files with the files/folders this task may edit, --readonly if it edits nothing, or --isolate')
  }
  const task: Task = {
    id: input.id,
    title,
    agent: input.agent,
    kind: input.kind ?? DEFAULT_WORK_KIND,
    isHeavy: input.isHeavy === true,
    workerModel: input.workerModel ?? null,
    isAdopted: false,
    isAttemptReturned: false,
    briefFile: input.briefFile,
    briefText: input.briefText,
    // 검토는 검토할 작업이 끝나야 시작하고, 그 작업의 요약·보고서를 이어받는다
    dependsOn: [...new Set([...(input.reviewOf ? [input.reviewOf] : []), ...input.dependsOn])],
    files,
    isReadOnly: input.isReadOnly,
    isIsolated: input.isIsolated,
    branch: null,
    worktreeDir: null,
    mergeState: 'none',
    status: 'waiting',
    attempts: 0,
    workerTabId: null,
    summary: null,
    resultFile: null,
    reason: null,
    reviewOf: input.reviewOf ?? null,
    reviewedCommit: null,
    verdict: null,
    review: null,
    reworks: 0,
    reviewNeeded: null,
    relayedFrom: [],
    isContinued: false
  }
  return ok({ ...run, tasks: [...run.tasks, task] })
}

/** 일꾼을 띄워도 되는지 확인한다. 된다면 그 작업을 돌려준다. */
export function checkStart(run: Run, taskId: string): Result<Task> {
  const refuse = (error: string): Result<Task> => ({ ok: false, error })
  if (run.status === 'finished') return refuse('this run is finished')
  const task = run.tasks.find((candidate) => candidate.id === taskId)
  if (!task) return refuse(`unknown task ${taskId}`)
  if (task.status === 'running') return refuse(`task ${taskId} is already running`)
  // 끝난 작업은 검토에서 고칠 것이 나왔을 때만 다시 띄운다 (시도 횟수는 고칠 때마다 새로 센다)
  const isRework = task.status === 'done'
  const doneBlocker = isRework ? restartBlocker(task) : null
  if (doneBlocker) return refuse(doneBlocker)
  if (!isRework && task.attempts >= RUN_LIMITS.maxAttempts) {
    return refuse(`task ${taskId} already used ${RUN_LIMITS.maxAttempts} attempts; ask the user what to do`)
  }
  const blocker = task.dependsOn.find((id) => run.tasks.find((other) => other.id === id)?.status !== 'done')
  if (blocker) return refuse(`task ${taskId} must wait until ${blocker} is done`)
  const reviewBlocker = reviewStartBlocker(run, task)
  if (reviewBlocker) return refuse(reviewBlocker)
  const running = run.tasks.filter((other) => other.status === 'running')
  const limit = workerLimitOf(run)
  if (running.length >= limit) {
    return refuse(`at most ${limit} workers at once; wait for one to finish`)
  }
  // 격리 작업은 따로 떨어진 폴더에서 일하므로 다른 작업과 겹치지 않는다.
  const clash =
    task.isReadOnly || task.isIsolated
      ? undefined
      : running.find((other) => !other.isReadOnly && !other.isIsolated && filesOverlap(task.files, other.files))
  if (clash) return refuse(`task ${taskId} edits the same files as running task ${clash.id}; start it after ${clash.id}`)
  return { ok: true, data: task }
}

export function markStarted(
  run: Run,
  taskId: string,
  workerTabId: string,
  worktree: { dir: string; branch: string } | null = null,
  /** 사용자가 열어 둔 탭에 맡긴 것 (worker-adopt) */
  isAdopted = false,
  /** 검토 작업이면 검토할 커밋 */
  reviewedCommit: string | null = null
): Result<Run> {
  const checked = checkStart(run, taskId)
  if (!checked.ok) return checked
  const task = checked.data
  if (task.isIsolated && !worktree) return fail(`task ${taskId} needs an isolated folder`)
  if (task.reviewOf && !reviewedCommit) return fail(`task ${taskId} needs a commit to review`)
  const isRework = task.status === 'done'
  return ok(
    replaceTask(run, {
      ...task,
      status: 'running',
      attempts: isRework ? 1 : task.attempts + 1,
      reworks: task.reworks + (isRework ? 1 : 0),
      reviewedCommit,
      isAdopted,
      isContinued: false,
      workerTabId,
      summary: null,
      resultFile: null,
      reason: null,
      ...(worktree ? { worktreeDir: worktree.dir, branch: worktree.branch } : {}),
      // 고치러 다시 띄운 작업에는 이미 끝낸 일이 있다: 도중에 멈춰도 합치기 전인 채로 남긴다 (finish가 말없이 지나치지 않게)
      mergeState: task.mergeState === 'pending' ? ('pending' as const) : ('none' as const)
    })
  )
}

/**
 * 시작 표시를 되돌린다: 지금도 그 탭이 그 작업을 맡아 일하는 중일 때만, 그 작업 하나만 예전 모습으로.
 * (다른 작업의 변화와 사건 목록·번호는 그대로 둔다: 기다리는 사이에 생긴 일을 지우지 않게)
 */
export function unmarkStarted(run: Run, previous: Task, tabId: string): Run {
  const current = run.tasks.find((candidate) => candidate.id === previous.id)
  if (!current || current.status !== 'running' || current.workerTabId !== tabId) return run
  return replaceTask(run, previous)
}

/** 격리 작업의 브랜치를 합쳤다(merged) 또는 합치지 않고 남겼다(kept). 작업 폴더는 없어졌다. */
export function markMergeState(run: Run, taskId: string, mergeState: 'merged' | 'kept'): Result<Run> {
  const task = run.tasks.find((candidate) => candidate.id === taskId)
  if (!task || !task.isIsolated) return fail(`task ${taskId} is not an isolated task`)
  return ok(replaceTask(run, { ...task, mergeState, worktreeDir: null }))
}

/** 보고는 그 작업을 맡은 일꾼 탭만 할 수 있다. */
function runningTaskOf(run: Run, taskId: string, tabId: string): Task | null {
  const task = run.tasks.find((candidate) => candidate.id === taskId)
  return task && task.status === 'running' && task.workerTabId === tabId ? task : null
}

export function completeTask(
  run: Run,
  input: { taskId: string; tabId: string; summary: string; resultFile: string | null; verdict?: Verdict | null; reviewNeeded?: string | null }
): Result<Run> {
  const task = runningTaskOf(run, input.taskId, input.tabId)
  if (!task) return fail('this task is not running in your tab')
  const summary = cleanLine(input.summary, MAX_SUMMARY_LENGTH)
  if (!summary) return fail('--summary is required (one line)')
  if (task.reviewOf && !input.verdict) return fail('a review must end with --verdict pass or --verdict changes')
  const verdict = task.reviewOf ? (input.verdict ?? null) : null
  const reviewNeeded = task.isIsolated ? (input.reviewNeeded ?? null) : null
  const done: Task = {
    ...task,
    verdict,
    // 새로 끝낸 일에는 앞선 검토의 판정이 이어지지 않는다
    review: null,
    reviewNeeded,
    status: 'done',
    summary,
    resultFile: input.resultFile,
    mergeState: task.isIsolated ? 'pending' : 'none'
  }
  return ok(
    withEvent(recordReview(replaceTask(run, done), done), {
      type: 'task_done',
      taskId: task.id,
      summary,
      resultFile: input.resultFile,
      ...(verdict ? { verdict } : {}),
      ...(reviewNeeded ? { reviewNeeded } : {})
    })
  )
}

export function failTask(run: Run, input: { taskId: string; tabId: string; reason: string }): Result<Run> {
  const task = runningTaskOf(run, input.taskId, input.tabId)
  if (!task) return fail('this task is not running in your tab')
  const reason = cleanLine(input.reason, MAX_SUMMARY_LENGTH) || 'no reason given'
  return ok(withEvent(replaceTask(run, { ...task, status: 'failed', reason }), { type: 'task_failed', taskId: task.id, reason }))
}

/**
 * 일꾼 탭의 셸이 끝났거나 탭이 닫혔을 때. 일하던 작업은 멈춘 것으로 본다.
 * earlyLaunchModel: 앱이 새로 띄운 일꾼의 셸이 시작 직후(EARLY_EXIT_MS 안)에 끝났고, 띄울 때 명령에 모델 인자가
 * 실제로 붙었으면 그 배정 (아니면 null: 힌트 없음)
 * isAgentMissing: 곧바로 끝났고, 이 컴퓨터에 그 AI가 설치되어 있지 않다 (모델 탓이 아니다)
 * exit: 셸이 스스로 끝난 것이 아닐 때의 까닭 (띄우지 못함 · 화면이 새로 고쳐져 꺼짐)
 */
export function workerGone(
  run: Run,
  tabId: string,
  how: 'exited' | 'closed',
  earlyLaunchModel: WorkerModel | null = null,
  isAgentMissing = false,
  exit: TermExit | null = null
): Run {
  const task = run.tasks.find((candidate) => candidate.status === 'running' && candidate.workerTabId === tabId)
  if (!task) return run
  // 화면 때문에 꺼진 것은 그 AI의 탓이 아니다 (WORKER_EXITED는 검토를 맡지 못하는 AI를 가릴 때도 쓴다)
  const exited = exit?.reason === 'screen-closed' ? 'the Grizz window was reloaded' : WORKER_EXITED
  const reason = how === 'exited' ? exited : 'worker tab closed'
  if (how === 'closed') return withEvent(replaceTask(run, { ...task, status: 'stopped', reason }), { type: 'worker_closed', taskId: task.id })
  if (exit?.reason === 'not-started' || exit?.reason === 'restart-refused') {
    const event = { type: 'worker_exited' as const, taskId: task.id, hint: 'not_started' as const, error: cleanLine(exit.error ?? '', MAX_SUMMARY_LENGTH) }
    return withEvent(replaceTask(run, { ...task, status: 'stopped', reason }), event)
  }
  if (isAgentMissing) {
    return withEvent(replaceTask(run, { ...task, status: 'stopped', reason }), { type: 'worker_exited', taskId: task.id, hint: 'agent_not_installed' })
  }
  // 모델 인자를 붙여 띄운 일꾼이 곧바로 끝났으면, 계정에 그 모델이 없었을 수 있다고 알리고 그 시도를 한 번만 돌려준다.
  const isModelSuspect = earlyLaunchModel !== null && !task.isAdopted
  const returns = isModelSuspect && !task.isAttemptReturned
  const stopped: Task = {
    ...task,
    status: 'stopped',
    reason,
    ...(returns ? { attempts: Math.max(0, task.attempts - 1), isAttemptReturned: true } : {})
  }
  const hint = isModelSuspect
    ? { hint: 'model_may_be_unavailable' as const, model: workerModelLabel(earlyLaunchModel, task.agent), attemptReturned: returns }
    : {}
  return withEvent(replaceTask(run, stopped), { type: 'worker_exited', taskId: task.id, ...hint })
}

/** 일꾼의 질문·전할 말을 지휘자에게 남긴다. (받는 곳: orchestrator 또는 같은 지휘의 다른 작업) */
export function postMessage(run: Run, input: { taskId: string; tabId: string; to: string; text: string }): Result<Run> {
  const task = runningTaskOf(run, input.taskId, input.tabId)
  if (!task) return fail('this task is not running in your tab')
  const to = input.to || 'orchestrator'
  if (to !== 'orchestrator' && (to === task.id || !run.tasks.some((candidate) => candidate.id === to))) {
    return fail('--to must be orchestrator or the id of another task in this run (see mterm brief: teammates)')
  }
  const pending = run.events.filter((event) => event.type === 'message' && event.taskId === task.id).length
  if (pending >= MAX_PENDING_MESSAGES) {
    return fail(`the orchestrator has not read your last ${pending} messages yet; end your turn and wait for its answer`)
  }
  const text = cleanText(input.text, MAX_MESSAGE_LENGTH)
  if (!text) return fail('the message is empty')
  return ok(withEvent(run, { type: 'message', taskId: task.id, to, text }))
}

/** 이 작업이 기다린(after) 작업들의 결과: 앞 작업의 요약과 보고서를 넘겨받는다. (검토 작업은 같은 일의 앞선 검토도) */
export function inputsOf(run: Run, task: Task): { id: string; title: string; summary: string | null; resultFile: string | null }[] {
  const earlierReviews = task.reviewOf ? reviewsOf(run, task.reviewOf).filter((review) => review.id !== task.id).map((review) => review.id) : []
  return [...new Set([...task.dependsOn, ...earlierReviews])].flatMap((id) => {
    const before = run.tasks.find((candidate) => candidate.id === id)
    return before && before.status === 'done' ? [{ id: before.id, title: before.title, summary: before.summary, resultFile: before.resultFile }] : []
  })
}

/** 지금 함께 일하는 다른 작업들 (이름·제목·맡은 파일만. 서로의 화면이나 탭은 알려 주지 않는다) */
export function teammatesOf(run: Run, task: Task): { id: string; title: string; files: string[]; readonly: boolean }[] {
  return run.tasks
    .filter((candidate) => candidate.status === 'running' && candidate.id !== task.id)
    .map((candidate) => ({ id: candidate.id, title: candidate.title, files: candidate.files, readonly: candidate.isReadOnly }))
}

/** 지휘자가 일꾼을 멈출 때 (탭은 호출한 쪽이 닫는다) */
export function stopTask(run: Run, taskId: string): Result<Run> {
  const task = run.tasks.find((candidate) => candidate.id === taskId)
  if (!task) return fail(`unknown task ${taskId}`)
  if (task.status !== 'running') return fail(`task ${taskId} is not running`)
  return ok(replaceTask(run, { ...task, status: 'stopped', reason: STOPPED_BY_ORCHESTRATOR }))
}

/** 사용자가 [모두 멈춤]을 눌렀다: 일하는 작업을 모두 멈춤으로 바꾸고 지휘자에게 알린다. */
export function stopAllByUser(run: Run): { run: Run; stoppedTabIds: string[] } {
  const running = run.tasks.filter((task) => task.status === 'running')
  let next = run
  for (const task of running) {
    next = withEvent(replaceTask(next, { ...task, status: 'stopped', reason: 'stopped by the user' }), {
      type: 'stopped_by_user',
      taskId: task.id
    })
  }
  return { run: next, stoppedTabIds: running.flatMap((task) => (task.workerTabId ? [task.workerTabId] : [])) }
}

/**
 * 일꾼 지켜보기에서 생긴 일을 지휘자에게 전할 목록에 넣는다. (일하는 작업일 때만)
 * 같은 작업의 같은 알림이 아직 읽지 않은 채 남아 있으면 또 넣지 않는다. (허락 질문이 켜졌다 꺼졌다 해도 목록을 채우지 않게)
 * @param readSeq 지휘자가 여기까지 읽어 갔다. 읽은 뒤에 또 생긴 일은 새 소식이다
 */
export function noteWorkerEvent(run: Run, taskId: string, type: 'needs_user' | 'stalled', readSeq = run.ackedSeq): Run {
  const task = run.tasks.find((candidate) => candidate.id === taskId)
  if (!task || task.status !== 'running') return run
  if (eventsSince(run, readSeq).some((event) => event.type === type && event.taskId === taskId)) return run
  return withEvent(run, { type, taskId })
}

/** since 번호보다 뒤의 일들 */
export function eventsSince(run: Run, since: number): RunEvent[] {
  return run.events.filter((event) => event.seq > since)
}

/** 지휘자가 since 번호까지 받았다고 확인했다. 그 일들은 지운다. */
export function ackEvents(run: Run, since: number): Run {
  const ackedSeq = Math.min(Math.max(run.ackedSeq, since), run.nextSeq - 1)
  if (ackedSeq === run.ackedSeq && !run.events.some((event) => event.seq <= ackedSeq)) return run
  return { ...run, ackedSeq, events: run.events.filter((event) => event.seq > ackedSeq) }
}

/** 격리 작업의 결과가 아직 합치거나 정리되지 않고 작업 폴더에 있는지 (도중에 멈춘 작업도: 하던 일이 그 폴더에만 있다) */
function hasOpenFolder(task: Task): boolean {
  return task.mergeState === 'pending' || (task.isIsolated && task.mergeState === 'none' && task.worktreeDir !== null)
}

/** 지휘를 끝낸다. 일하는 일꾼이나 합치기 전 격리 작업이 있으면 끝낼 수 없다. */
export function finishRun(run: Run): Result<Run> {
  const running = run.tasks.find((task) => task.status === 'running')
  if (running) return fail(`task ${running.id} is still running; wait for it or stop it first`)
  // 끝낸 지휘에서는 merge·discard를 쓸 수 없어, 합치기 전 작업 폴더가 아무 표시 없이 남게 된다.
  const unmerged = run.tasks.find((task) => task.mergeState === 'pending')
  if (unmerged) return fail(`task ${unmerged.id} has work that is not merged yet; run mterm merge or mterm discard first`)
  const left = run.tasks.find(hasOpenFolder)
  if (left) return fail(`task ${left.id} stopped before it was done and its isolated folder is still there; start it again, or run mterm discard --task ${left.id} (its changes are kept on a branch)`)
  return ok({ ...run, status: 'finished' })
}

/** 지휘자 탭이 없고 일하는 작업도 합치기 전 작업도 없으면, 새로 "+ 지휘"를 눌렀을 때 새 지휘로 시작해도 된다. */
export function isIdleRun(run: Run): boolean {
  return run.status === 'finished' || (run.orchestratorTabId === null && run.tasks.every((task) => task.status !== 'running' && task.status !== 'waiting' && !hasOpenFolder(task)))
}

/** 지휘자에게 보여 줄 요약 */
export function summarizeTasks(run: Run): object[] {
  return run.tasks.map((task) => ({
    id: task.id,
    title: task.title,
    agent: task.agent,
    kind: task.kind,
    heavy: task.isHeavy,
    // 배정 결과 (사용자가 열어 둔 탭에 맡긴 작업은 그 탭의 모델 그대로라 null)
    model: task.isAdopted ? null : workerModelLabel(task.workerModel, task.agent),
    status: task.status,
    attempts: task.attempts,
    after: task.dependsOn,
    files: task.files,
    readonly: task.isReadOnly,
    isolated: task.isIsolated,
    ...(task.isIsolated
      ? {
          branch: task.branch,
          merge: task.mergeState,
          ...(task.reviewNeeded ? { reviewNeeded: task.reviewNeeded } : {}),
          ...(task.review ? { review: { by: task.review.by, verdict: task.review.verdict } } : {}),
          ...(task.reworks > 0 ? { reworks: task.reworks } : {})
        }
      : {}),
    ...(task.reviewOf ? { reviewOf: task.reviewOf, verdict: task.verdict } : {}),
    summary: task.summary,
    resultFile: task.resultFile,
    reason: task.reason
  }))
}

/**
 * 앱을 다시 켜면 일꾼 셸은 모두 끝난 상태이므로, 일하던 작업을 멈춘 것으로 바꾼다.
 * 사용자가 늘려 준 일꾼 한도도 기본으로 되돌린다. (허용은 그때 그 자리에서만: 다시 켠 뒤에는 다시 묻는다)
 */
export function afterRestart(run: Run): Run {
  const tasks = run.tasks.map((task) =>
    task.status === 'running' ? { ...task, status: 'stopped' as const, reason: 'Grizz was restarted' } : task
  )
  const { maxWorkers: _raised, ...rest } = run
  return { ...rest, tasks, status: run.status === 'active' ? 'paused' : run.status, orchestratorTabId: null }
}
