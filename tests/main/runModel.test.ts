import { describe, expect, it } from 'vitest'
import {
  addTask,
  afterRestart,
  checkStart,
  cleanLine,
  cleanText,
  completeTask,
  createRun,
  failTask,
  filesOverlap,
  markStarted,
  MAX_PENDING_MESSAGES,
  postMessage,
  RUN_LIMITS,
  ackEvents,
  eventsSince,
  finishRun,
  isIdleRun,
  noteWorkerEvent,
  stopTask,
  workerGone,
  type NewTask,
  type Run,
  type RunEvent
} from '../../src/main/orchestration/runModel'
import { WORKER_EXITED } from '../../src/main/orchestration/reviewGate'

const base = (): Run => createRun({ id: 'r1', projectId: 'p1', orchestratorTabId: 'tab-o', now: 0 })

function task(id: string, extra: Partial<NewTask> = {}): NewTask {
  return {
    id,
    title: `${id} 일`,
    agent: 'claude',
    briefFile: `.multiterm/runs/r1/${id}.md`,
    briefText: `# ${id}`,
    dependsOn: [],
    files: [`src/${id}`],
    isReadOnly: false,
    isIsolated: false,
    ...extra
  }
}

function must<T>(result: { ok: true; data: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(result.error)
  return result.data
}

function withTasks(...tasks: NewTask[]): Run {
  return tasks.reduce((run, input) => must(addTask(run, input)), base())
}

describe('addTask', () => {
  it('작업을 추가하고, 원래 값은 바꾸지 않는다', () => {
    const run = base()
    const next = must(addTask(run, task('T1')))
    expect(run.tasks).toHaveLength(0)
    expect(next.tasks[0]).toMatchObject({ id: 'T1', status: 'waiting', attempts: 0 })
  })

  it.each([
    ['이름 모양이 틀림', task('1T')],
    ['제목 없음', task('T1', { title: '   ' })],
    ['모르는 선행 작업', task('T1', { dependsOn: ['T9'] })],
    ['고칠 파일도 읽기 전용도 아님', task('T1', { files: [] })]
  ])('거절: %s', (_name, input) => {
    expect(addTask(base(), input).ok).toBe(false)
  })

  it('같은 이름(대소문자 무시)은 두 번 못 넣고, 개수 한도가 있다', () => {
    const run = withTasks(task('T1'))
    expect(addTask(run, task('t1')).ok).toBe(false)
    let many = base()
    for (let i = 0; i < RUN_LIMITS.maxTasks; i++) many = must(addTask(many, task(`T${i}`)))
    expect(addTask(many, task('Tx')).ok).toBe(false)
  })

  it('제목의 제어 문자는 지운다', () => {
    const run = must(addTask(base(), task('T1', { title: 'a\u001b[31mb\nc' })))
    expect(run.tasks[0].title).toBe('a [31mb c')
  })
})

describe('filesOverlap', () => {
  it('같은 경로, 안쪽 경로, 전체(.)는 겹친다', () => {
    expect(filesOverlap(['src/login'], ['src'])).toBe(true)
    expect(filesOverlap(['SRC\\Login\\'], ['src/login'])).toBe(true)
    expect(filesOverlap(['.'], ['docs'])).toBe(true)
    expect(filesOverlap(['src/login'], ['src/logout'])).toBe(false)
    expect(filesOverlap(['src/log'], ['src/login'])).toBe(false)
  })
})

describe('checkStart / markStarted', () => {
  it('선행 작업이 끝나야 시작한다', () => {
    const run = withTasks(task('T1'), task('T2', { dependsOn: ['T1'] }))
    expect(checkStart(run, 'T2').ok).toBe(false)
    const started = must(markStarted(run, 'T1', 'w1'))
    const done = must(completeTask(started, { taskId: 'T1', tabId: 'w1', summary: '끝', resultFile: null }))
    expect(checkStart(done, 'T2').ok).toBe(true)
  })

  it('같은 파일을 고치는 작업은 동시에 돌리지 않지만, 읽기 전용은 괜찮다', () => {
    const run = must(
      markStarted(
        withTasks(task('T1', { files: ['src'] }), task('T2', { files: ['src/a'] }), task('T3', { isReadOnly: true, files: [] })),
        'T1',
        'w1'
      )
    )
    expect(checkStart(run, 'T2')).toMatchObject({ ok: false })
    expect(checkStart(run, 'T3').ok).toBe(true)
  })

  it('동시에 일하는 일꾼은 5명까지다', () => {
    let run = withTasks(task('T1'), task('T2'), task('T3'), task('T4'), task('T5'), task('T6'))
    for (const id of ['T1', 'T2', 'T3', 'T4']) run = must(markStarted(run, id, `w-${id}`))
    expect(checkStart(run, 'T5').ok).toBe(true)
    run = must(markStarted(run, 'T5', 'w-T5'))
    expect(checkStart(run, 'T6')).toMatchObject({ ok: false, error: expect.stringContaining('at most 5 workers') })
  })

  it('시도 횟수 한도를 넘으면 더 띄우지 않는다', () => {
    let run = withTasks(task('T1'))
    for (let i = 0; i < RUN_LIMITS.maxAttempts; i++) {
      run = must(markStarted(run, 'T1', `w${i}`))
      run = workerGone(run, `w${i}`, 'exited')
    }
    expect(run.tasks[0]).toMatchObject({ status: 'stopped', attempts: RUN_LIMITS.maxAttempts })
    expect(checkStart(run, 'T1').ok).toBe(false)
  })

  it('끝난 지휘에는 더 일을 넣거나 띄울 수 없다', () => {
    const run = { ...withTasks(task('T1')), status: 'finished' as const }
    expect(addTask(run, task('T2')).ok).toBe(false)
    expect(checkStart(run, 'T1').ok).toBe(false)
  })
})

describe('보고', () => {
  const running = (): Run => must(markStarted(withTasks(task('T1')), 'T1', 'w1'))

  it('맡은 일꾼 탭만 완료를 보고할 수 있고, 지휘자에게 전할 일이 쌓인다', () => {
    expect(completeTask(running(), { taskId: 'T1', tabId: 'other', summary: 'x', resultFile: null }).ok).toBe(false)
    const done = must(completeTask(running(), { taskId: 'T1', tabId: 'w1', summary: ' 로그인 완성 ', resultFile: 'r.md' }))
    expect(done.tasks[0]).toMatchObject({ status: 'done', summary: '로그인 완성', resultFile: 'r.md' })
    expect(eventsSince(done, 0)).toEqual([{ type: 'task_done', taskId: 'T1', summary: '로그인 완성', resultFile: 'r.md', seq: 1 }])
  })

  it('요약이 비면 거절, 실패 보고는 이유를 남긴다', () => {
    expect(completeTask(running(), { taskId: 'T1', tabId: 'w1', summary: '  ', resultFile: null }).ok).toBe(false)
    const failed = must(failTask(running(), { taskId: 'T1', tabId: 'w1', reason: '권한 없음' }))
    expect(failed.tasks[0]).toMatchObject({ status: 'failed', reason: '권한 없음' })
    expect(failed.events[0]).toEqual({ type: 'task_failed', taskId: 'T1', reason: '권한 없음', seq: 1 })
  })

  it('일꾼 탭이 닫히면 작업은 멈춤이 되고, 지휘자가 멈춘 경우는 알림이 없다', () => {
    const closed = workerGone(running(), 'w1', 'closed')
    expect(closed.tasks[0].status).toBe('stopped')
    expect(closed.events[0]).toEqual({ type: 'worker_closed', taskId: 'T1', seq: 1 })
    const stopped = must(stopTask(running(), 'T1'))
    expect(stopped.tasks[0].status).toBe('stopped')
    expect(stopped.events).toEqual([])
    expect(workerGone(base(), 'nobody', 'exited')).toEqual(base())
  })
})

describe('일 번호와 확인 (wait --since)', () => {
  it('일마다 번호가 붙고, 확인한 번호까지만 지운다 (확인 전에는 다시 받을 수 있다)', () => {
    let run = must(markStarted(withTasks(task('T1'), task('T2')), 'T1', 'w1'))
    run = must(markStarted(run, 'T2', 'w2'))
    run = noteWorkerEvent(run, 'T1', 'needs_user')
    run = noteWorkerEvent(run, 'T2', 'stalled')
    expect(eventsSince(run, 0).map((event) => event.seq)).toEqual([1, 2])
    expect(eventsSince(run, 1).map((event) => event.type)).toEqual(['stalled'])
    const acked = ackEvents(run, 1)
    expect(acked.events.map((event) => event.seq)).toEqual([2])
    expect(acked.ackedSeq).toBe(1)
    // 아직 생기지 않은 번호까지 확인했다고 해도 다음 일을 잃지 않는다
    expect(ackEvents(acked, 99).ackedSeq).toBe(2)
  })

  it('일하지 않는 작업에는 지켜보기 알림을 붙이지 않는다', () => {
    expect(noteWorkerEvent(withTasks(task('T1')), 'T1', 'needs_user').events).toEqual([])
  })
})

describe('지휘 끝내기', () => {
  it('일하는 일꾼이 있으면 끝낼 수 없고, 끝난 지휘는 새 지휘로 바꿔도 된다', () => {
    const running = must(markStarted(withTasks(task('T1')), 'T1', 'w1'))
    expect(finishRun(running).ok).toBe(false)
    const finished = must(finishRun(must(stopTask(running, 'T1'))))
    expect(finished.status).toBe('finished')
    expect(isIdleRun(finished)).toBe(true)
    // 지휘자 탭이 닫혔고 남은 일이 없으면 새로 시작해도 된다. 기다리는 작업이 있으면 이어서 한다.
    expect(isIdleRun({ ...must(stopTask(running, 'T1')), orchestratorTabId: null })).toBe(true)
    expect(isIdleRun({ ...withTasks(task('T1')), orchestratorTabId: null })).toBe(false)
  })

  it('합치기 전 격리 작업이 있으면 끝낼 수 없다 (끝낸 지휘에서는 merge·discard를 못 써서 작업 폴더가 남는다)', () => {
    const started = must(markStarted(withTasks(task('T1', { isIsolated: true })), 'T1', 'w1', { dir: 'C:/wt/T1', branch: 'mterm/r1/T1' }))
    const done = must(completeTask(started, { taskId: 'T1', tabId: 'w1', summary: '끝', resultFile: null }))
    expect(finishRun(done)).toMatchObject({ ok: false, error: expect.stringContaining('not merged') })
  })
})

describe('화면 때문에 꺼진 일꾼', () => {
  it('검토하던 AI를 "검토를 못 하는 AI"로 세지 않는다 (만든 AI가 자기 일을 검토하게 되지 않게)', () => {
    const started = must(markStarted(withTasks(task('T1')), 'T1', 'w1'))
    const closed = workerGone(started, 'w1', 'exited', null, false, { exitCode: null, reason: 'screen-closed' })
    expect(closed.tasks[0]).toMatchObject({ status: 'stopped' })
    expect(closed.tasks[0].reason).not.toBe(WORKER_EXITED)
    expect(workerGone(started, 'w1', 'exited').tasks[0].reason).toBe(WORKER_EXITED)
  })
})

describe('afterRestart', () => {
  it('일하던 작업은 멈춤, 지휘는 잠시 멈춤으로 바꾸고 지휘자 탭 연결을 끊는다', () => {
    const run = afterRestart(must(markStarted(withTasks(task('T1')), 'T1', 'w1')))
    expect(run).toMatchObject({ status: 'paused', orchestratorTabId: null })
    expect(run.tasks[0]).toMatchObject({ status: 'stopped', reason: 'Grizz was restarted' })
  })
})

describe('협업 글 지키기 (보안 검토 반영)', () => {
  const running = (): Run => must(markStarted(must(markStarted(withTasks(task('T1'), task('T2')), 'T1', 'w1')), 'T2', 'w2'))

  it('보이지 않는 글자(폭 없는 글자·방향 바꾸기·태그 글자·줄 구분 문자)를 지운다', () => {
    const hidden = '버튼​색‮을 정해\u{E0041}\u{E0042}주세요﻿'
    expect(cleanText(hidden, 100)).toBe('버튼색을정해주세요')
    expect(cleanLine(`한⁦줄 글`, 100)).toBe('한줄글')
    // 줄바꿈은 남긴다
    expect(cleanText('첫 줄\r\n둘째 줄', 100)).toBe('첫 줄\n둘째 줄')
  })

  it('지휘자가 아직 받지 않은 글은 작업마다 MAX_PENDING_MESSAGES개까지만 받고, 받은 뒤에는 다시 받는다', () => {
    let run = running()
    for (let index = 0; index < MAX_PENDING_MESSAGES; index += 1) {
      run = must(postMessage(run, { taskId: 'T1', tabId: 'w1', to: 'orchestrator', text: `질문 ${index}` }))
    }
    expect(postMessage(run, { taskId: 'T1', tabId: 'w1', to: 'orchestrator', text: '또 질문' })).toMatchObject({ ok: false })
    // 다른 작업은 따로 센다
    expect(postMessage(run, { taskId: 'T2', tabId: 'w2', to: 'T1', text: 'T1에게' }).ok).toBe(true)
    const acked = ackEvents(run, run.nextSeq - 1)
    expect(postMessage(acked, { taskId: 'T1', tabId: 'w1', to: 'orchestrator', text: '새 질문' }).ok).toBe(true)
  })

  /** 받지 않은 일이 가득 찬 작업판 (맨 앞은 허락 필요 알림, 나머지는 make가 만든 일) */
  function full(make: (seq: number) => RunEvent): Run {
    const events: RunEvent[] = [{ type: 'needs_user', taskId: 'T2', seq: 1 }]
    for (let seq = 2; seq <= RUN_LIMITS.maxEvents; seq += 1) events.push(make(seq))
    return { ...running(), events, nextSeq: RUN_LIMITS.maxEvents + 1 }
  }

  it('목록이 넘치면 글부터 버리고, 받지 않은 허락 필요 알림과 새 완료 보고는 남기며 버린 수를 센다', () => {
    const run = full((seq) => ({ type: 'message', taskId: 'T2', to: 'orchestrator', text: `글 ${seq}`, seq }))
    const done = must(completeTask(run, { taskId: 'T1', tabId: 'w1', summary: 'T1 끝', resultFile: null }))
    expect(done.events).toHaveLength(RUN_LIMITS.maxEvents)
    expect(done.events[0]).toMatchObject({ type: 'needs_user' })
    expect(done.events.at(-1)).toMatchObject({ type: 'task_done', taskId: 'T1' })
    expect(done.events.some((event) => event.type === 'message' && event.seq === 2)).toBe(false)
    expect(done.droppedEvents).toBe(1)
  })

  it('버릴 글이 없으면 가장 오래된 일을 버린다', () => {
    const run = full((seq) => ({ type: 'task_failed', taskId: 'T2', reason: `이유 ${seq}`, seq }))
    const done = must(completeTask(run, { taskId: 'T1', tabId: 'w1', summary: 'T1 끝', resultFile: null }))
    expect(done.events).toHaveLength(RUN_LIMITS.maxEvents)
    expect(done.events[0]).toMatchObject({ type: 'task_failed', seq: 2 })
    expect(done.droppedEvents).toBe(1)
  })
})

describe('지켜보기 알림 겹치지 않기', () => {
  it('같은 작업의 같은 알림이 아직 받지 않은 채 있으면 또 넣지 않고, 받은 뒤에는 다시 넣는다', () => {
    let run = must(markStarted(withTasks(task('T1')), 'T1', 'w1'))
    for (let index = 0; index < 10; index += 1) run = noteWorkerEvent(run, 'T1', 'needs_user')
    run = noteWorkerEvent(run, 'T1', 'stalled')
    expect(run.events.map((event) => event.type)).toEqual(['needs_user', 'stalled'])
    const acked = ackEvents(run, run.nextSeq - 1)
    expect(noteWorkerEvent(acked, 'T1', 'needs_user').events.map((event) => event.type)).toEqual(['needs_user'])
  })

  it('변형 선택자(글을 숨기는 데 쓰이는 보이지 않는 글자)도 지운다', () => {
    expect(cleanText('숨\uFE0F은\u{E0100}글', 100)).toBe('숨은글')
  })
})
