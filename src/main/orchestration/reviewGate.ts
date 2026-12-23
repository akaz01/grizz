// 검토를 통과해야 합치기: 격리 작업의 변경이 크거나 중요하면, 만든 AI가 아닌 다른 AI의 검토를 통과한 그 커밋만 합칠 수 있다.
// 안내 글로 권하는 것이 아니라 앱이 지킨다. 여기는 규칙만 둔다. (git·파일 일은 reviewFiles.ts와 지휘 담당)
import type { Result } from '../../shared/ipc'
import { AGENT_KINDS, type AgentKind } from '../../shared/settings'
import type { WorkKind } from '../../shared/workerModels'
import type { Run, Task } from './runModel'

/** 검토의 판정. pass: 합쳐도 된다 · changes: 고쳐야 한다 */
export type Verdict = 'pass' | 'changes'

/** 격리 작업이 받은 마지막 검토. commit: 검토한 그 커밋 (뒤에 브랜치가 바뀌면 통과도 쓸 수 없다) */
export interface TaskReview {
  by: string
  verdict: Verdict
  commit: string
}

/** 변경의 크기 (lines: 더한 줄 + 지운 줄, chars: 변경 내용의 글자 수) */
export interface ChangeSize {
  files: number
  lines: number
  chars?: number
  /** 크기와 상관없이 검토해야 하는 까닭 */
  special?: string | null
}

/** 이보다 크지 않은 변경은 검토 없이 합친다. (검토는 그만큼 사용량이 더 든다) chars: 아주 긴 줄에 담은 것도 크게 본다 */
export const SMALL_CHANGE = { files: 3, lines: 80, chars: 16_000 } as const
/** 줄로 셀 수 없어도 되는 파일 (그림·글꼴·소리) */
const MEDIA_FILE = /\.(?:png|jpe?g|gif|webp|ico|bmp|woff2?|ttf|otf|mp3|mp4|wav|ogg)$/i
/** git이 다른 파일을 다루는 법을 바꾸는 파일과 비밀 설정 파일: 한 줄이라도 검토한다 */
const SENSITIVE_FILE = /(?:^|\/)(?:\.gitattributes|\.gitmodules|\.env(?:\.[^/]*)?)$/

/** git diff --numstat -z 의 줄들("더함 TAB 지움 TAB 이름")로 크기를 잰다. 바이너리는 줄 수가 "-" 로 온다 */
export function measureChange(rows: readonly string[], chars: number): ChangeSize {
  const files = rows.map((row) => {
    const [added, removed, ...name] = row.split('\t')
    return { name: name.join('\t'), isUncounted: added === '-', lines: (Number(added) || 0) + (Number(removed) || 0) }
  })
  const special = files.some((file) => SENSITIVE_FILE.test(file.name))
    ? 'it changes git settings files or .env files'
    : files.some((file) => file.isUncounted && !MEDIA_FILE.test(file.name))
      ? 'it has a file whose lines git cannot count'
      : null
  return { files: files.length, lines: files.reduce((sum, file) => sum + file.lines, 0), chars, special }
}
/** 검토를 받고 고치기를 되풀이할 수 있는 횟수. 넘으면 사용자가 정한다 */
export const MAX_REWORKS = 2
/** 일꾼의 셸이 스스로 끝났을 때, 지휘자가 멈췄을 때의 까닭 (runModel이 적는다) */
export const WORKER_EXITED = 'worker exited'
export const STOPPED_BY_ORCHESTRATOR = 'stopped by orchestrator'

export const isVerdict = (value: unknown): value is Verdict => value === 'pass' || value === 'changes'

/** 합치기 전에 검토가 필요한 까닭 (필요 없으면 null). 크기를 재지 못했으면 필요한 것으로 본다 */
export function reviewNeed(task: { kind: WorkKind; isHeavy: boolean; reworks?: number }, size: ChangeSize | null): string | null {
  if (!size) return 'Grizz could not measure the change'
  if (size.files === 0) return null
  if ((task.reworks ?? 0) > 0) return 'it was changed after a review'
  if (task.isHeavy) return 'it is a heavy task'
  if (task.kind === 'design') return 'it is a design task'
  if (size.special) return size.special
  if ((size.chars ?? 0) > SMALL_CHANGE.chars && size.lines <= SMALL_CHANGE.lines) return 'it changes very long lines'
  if (size.files > SMALL_CHANGE.files || size.lines > SMALL_CHANGE.lines) return `it changes ${size.files} files, ${size.lines} lines`
  return null
}

/** 이 작업을 만든 AI들: 지금 맡은 AI와, 사용량 한도로 넘겨주기 전에 맡았던 AI */
export const makersOf = (task: Task): AgentKind[] => [task.agent, ...task.relayedFrom]

/** 이 작업을 검토하는 작업들 */
export const reviewsOf = (run: Run, taskId: string): Task[] => run.tasks.filter((task) => task.reviewOf === taskId)

/**
 * 검토를 맡았지만 하지 못한 AI들 (스스로 실패를 알렸거나 셸이 끝나 버림: 설치·로그인·한도 문제).
 * 지휘자가 멈춘 것은 세지 않는다. (멈추기만 하면 같은 AI에게 맡길 수 있게 되지 않도록)
 */
function unableReviewers(run: Run, target: Task): AgentKind[] {
  return reviewsOf(run, target.id)
    .filter((task) => task.agent !== target.agent && (task.status === 'failed' || (task.status === 'stopped' && task.reason === WORKER_EXITED)))
    .map((task) => task.agent)
}

/** 검토를 맡았다가 멈춰진 AI들 (로그인·한도 화면에서 끝나지 않고 서 있었을 수 있다): 다음에는 다른 AI를 먼저 고른다 */
const stoppedReviewers = (run: Run, target: Task): AgentKind[] =>
  reviewsOf(run, target.id)
    .filter((task) => task.status === 'stopped')
    .map((task) => task.agent)

/**
 * 검토할 AI: 만든 AI가 아닌 AI. 사용자가 설정에서 고른 AI(preferred)를 먼저 보고, 멈춰졌던 AI(stopped)는 뒤로 미룬다.
 * 모두 하지 못했을 때(unable)만 넘겨주기 전에 만들던 AI(earlier), 그다음 만든 AI
 */
export function reviewerFor(
  author: AgentKind,
  preferred: readonly AgentKind[],
  unable: readonly AgentKind[] = [],
  stopped: readonly AgentKind[] = [],
  earlier: readonly AgentKind[] = []
): AgentKind {
  const able = [...preferred, ...AGENT_KINDS].filter((agent) => agent !== author && !unable.includes(agent))
  const fresh = able.filter((agent) => !earlier.includes(agent))
  return fresh.find((agent) => !stopped.includes(agent)) ?? fresh[0] ?? able[0] ?? author
}

/** task-add --review-of: 검토할 작업과 맡을 AI를 정한다 (agent: 지휘자가 --agent로 고른 AI) */
export function planReview(run: Run, targetId: string, agent: AgentKind | null, preferred: readonly AgentKind[]): Result<{ agent: AgentKind }> {
  const target = run.tasks.find((task) => task.id === targetId)
  if (!target) return { ok: false, error: `unknown task in --review-of: ${targetId}` }
  if (!target.isIsolated) return { ok: false, error: `--review-of works only for isolated tasks; ${targetId} is not isolated (add a --kind review --readonly task instead)` }
  const picked = reviewerFor(target.agent, preferred, unableReviewers(run, target), stoppedReviewers(run, target), target.relayedFrom)
  // 만든 AI는 다른 AI가 모두 하지 못했을 때만
  const makers = makersOf(target)
  if (agent && agent !== picked && (agent === target.agent || (makers.includes(agent) && !makers.includes(picked)))) {
    return { ok: false, error: `${targetId} was made by ${makers.join(' and ')}; a different agent must review it (leave out --agent and Grizz picks one)` }
  }
  return { ok: true, data: { agent: agent ?? picked } }
}

/** 검토에서 고칠 것이 나와, 끝난 작업을 다시 띄워 이어 고칠 차례인지 */
export function isReworkDue(task: Task): boolean {
  return task.status === 'done' && task.mergeState === 'pending' && task.review?.verdict === 'changes'
}

const askUserAfter = (task: Task): string =>
  `task ${task.id} was already reworked ${MAX_REWORKS} times and ${task.review?.by} still asks for changes; ask the user what to do (merge the branch by hand with git, or mterm discard)`

/** 끝난 작업을 다시 띄울 수 없는 까닭 (고칠 차례이면 null) */
export function restartBlocker(task: Task): string | null {
  if (!isReworkDue(task)) return `task ${task.id} is already done`
  return task.reworks >= MAX_REWORKS ? askUserAfter(task) : null
}

/** 검토 작업을 띄울 수 없는 까닭 (검토 작업이 아니거나 띄워도 되면 null) */
export function reviewStartBlocker(run: Run, task: Task): string | null {
  if (!task.reviewOf) return null
  const target = run.tasks.find((candidate) => candidate.id === task.reviewOf)
  if (!target) return `unknown task ${task.reviewOf}`
  if (target.status !== 'done') return `task ${task.id} must wait until ${target.id} is done`
  if (target.mergeState !== 'pending') return `task ${target.id} is already ${target.mergeState}; there is nothing to review`
  // 검토를 등록한 뒤에 그 AI가 이 작업을 이어받아 만들었을 수 있다
  const makers = makersOf(target)
  if (makers.includes(task.agent) && !makers.includes(reviewerFor(target.agent, [], unableReviewers(run, target), [], target.relayedFrom))) {
    return `${target.id} was made by ${makers.join(' and ')}, so ${task.agent} cannot review it; add a new task with --review-of ${target.id} (leave out --agent)`
  }
  // 고칠 것이 남았는데 다른 검토로 갈아타 통과를 받지 못하게
  if (target.review?.verdict === 'changes') {
    return target.reworks >= MAX_REWORKS ? askUserAfter(target) : `${target.review.by} asked for changes in ${target.id}; run mterm worker-start --task ${target.id} to fix them first`
  }
  // 검토 둘이 함께 돌면 나중 판정이 먼저 판정을 덮는다
  const other = reviewsOf(run, target.id).find((review) => review.id !== task.id && review.status === 'running')
  return other ? `${other.id} is already reviewing ${target.id}; wait for it` : null
}

/** 검토가 끝났다: 검토받은 작업에 판정을 적는다 (그 작업이 아직 합치기를 기다릴 때만) */
export function recordReview(run: Run, review: Task): Run {
  const { reviewOf, verdict, reviewedCommit } = review
  if (!reviewOf || !verdict || !reviewedCommit) return run
  return {
    ...run,
    tasks: run.tasks.map((task) =>
      task.id === reviewOf && task.status === 'done' && task.mergeState === 'pending'
        ? { ...task, review: { by: review.id, verdict, commit: reviewedCommit } }
        : task
    )
  }
}

const isPassed = (task: Task, tip: string): boolean => task.review?.verdict === 'pass' && task.review.commit === tip

/** 지금 이 커밋(tip)을 합칠 수 없는 까닭 (합쳐도 되면 null). need: reviewNeed의 답 */
export function mergeBlocker(run: Run, task: Task, tip: string, need: string | null): string | null {
  const running = reviewsOf(run, task.id).find((review) => review.status === 'running')
  if (running) return `${running.id} is still reviewing ${task.id}; wait for its verdict`
  if (task.review?.verdict === 'changes') {
    return task.reworks >= MAX_REWORKS
      ? askUserAfter(task)
      : `${task.review.by} asked for changes in ${task.id}. Run mterm worker-start --task ${task.id}: a worker continues in the same folder and gets the findings. Then have it reviewed again`
  }
  if (isPassed(task, tip)) return null
  const how = `Add a review: mterm task-add --id <new id> --title "review ${task.id}" --brief-file <file> --review-of ${task.id}, then mterm worker-start`
  if (task.review) return `the branch of ${task.id} changed after ${task.review.by} reviewed it. ${how}`
  return need ? `task ${task.id} needs a passing review by a different agent before it can be merged (${need}). ${how}` : null
}

/** 합친 응답에 넣을, 사용자가 알아야 할 검토의 약한 점 (없으면 null). isByHand: 앱의 문을 거치지 않고 직접 합친 브랜치 */
export function reviewNote(run: Run, task: Task, tip: string, isByHand: boolean): string | null {
  const reviews = reviewsOf(run, task.id)
  const stopped = reviews.filter((review) => review.status === 'stopped' && review.reason === STOPPED_BY_ORCHESTRATOR)
  const reviewer = isPassed(task, tip) ? reviews.find((review) => review.id === task.review?.by)?.agent : undefined
  const notes = [
    ...(isByHand && !isPassed(task, tip) && (task.reviewNeeded || task.review?.verdict === 'changes') ? ['it was merged by hand without a passing review'] : []),
    ...(reviewer && makersOf(task).includes(reviewer) ? ['the same agent made and reviewed it'] : []),
    ...(stopped.length > 0 ? [`you stopped ${stopped.map((review) => review.id).join(', ')} before a verdict`] : [])
  ]
  return notes.length > 0 ? `Tell the user about ${task.id}: ${notes.join('; ')}` : null
}
