import { beforeEach, describe, expect, test } from 'vitest'
import type { Result } from '../../src/shared/ipc'
import { SPEECH_MODEL_MISSING } from '../../src/shared/speech'
import { createPushToTalk, useDictation, type PushToTalkDeps, type Recorder } from '../../src/renderer/src/speech/dictation'
import type { DictationTarget } from '../../src/renderer/src/speech/dictationTarget'
import type { MicRecorderEvents } from '../../src/renderer/src/speech/micRecorder'
import type { DictationPlace } from '../../src/renderer/src/state/inputBridge'

/** 뜻대로 움직이는 가짜 녹음기 */
class FakeRecorder implements Recorder {
  isCancelled = false
  stopCount = 0
  private resolveStart!: () => void
  private rejectStart!: (error: unknown) => void
  readonly started = new Promise<void>((resolve, reject) => {
    this.resolveStart = resolve
    this.rejectStart = reject
  })
  constructor(
    readonly events: MicRecorderEvents,
    private readonly samples: Int16Array
  ) {}
  start(): Promise<void> {
    return this.started
  }
  async stop(): Promise<Int16Array> {
    this.stopCount++
    return this.samples
  }
  cancel(): void {
    this.isCancelled = true
  }
  micOpens(): void {
    this.resolveStart()
  }
  micFails(error: unknown): void {
    this.rejectStart(error)
  }
}

const ONE_SECOND = new Int16Array(16_000)
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

interface SetupOptions {
  warm?: Result<null>
  reply?: Result<string>
  accepts?: boolean
  samples?: Int16Array
  /** F2를 누를 때 고른 곳 */
  target?: DictationTarget | null
  /** 받아쓴 뒤 그곳으로 돌아가 본 결과 */
  where?: 'same' | 'moved' | 'gone'
  /** 처음 몇 번은 입력칸이 아직 없다 (화면을 바꾼 직후) */
  missesBeforeAccept?: number
  /** Orchestrator 입력칸이 끝내 나타나지 않는다 */
  noOrchestratorField?: boolean
  /** 설정 "받아쓴 뒤 바로 보내기" */
  autoSend?: boolean
  /** 그 터미널이 허락을 기다리는 중 */
  awaitingApproval?: boolean
}

const CLAUDE_TAB: DictationTarget = { kind: 'terminal', tabId: 'tab-claude', label: 'shop › Claude' }

function setup(options: SetupOptions = {}) {
  const recorders: FakeRecorder[] = []
  const transcribed: Int16Array[] = []
  const inserted: string[] = []
  const places: DictationPlace[] = []
  const sends: boolean[] = []
  const returnedTo: DictationTarget[] = []
  let picks = 0
  let modelOffers = 0
  let misses = options.missesBeforeAccept ?? 0
  let resolveWarm: (result: Result<null>) => void = () => {}
  const deps: PushToTalkDeps = {
    makeRecorder: (events) => {
      const recorder = new FakeRecorder(events, options.samples ?? ONE_SECOND)
      recorders.push(recorder)
      return recorder
    },
    warm: () =>
      options.warm ? Promise.resolve(options.warm) : new Promise<Result<null>>((resolve) => (resolveWarm = resolve)),
    transcribe: async (samples) => {
      transcribed.push(samples)
      return options.reply ?? { ok: true, data: '커밋해 줘' }
    },
    insert: (text, place, send) => {
      if (misses > 0 || (options.noOrchestratorField && place.kind === 'orchestrator')) {
        misses--
        return false
      }
      inserted.push(text)
      places.push(place)
      sends.push(send)
      return options.accepts ?? true
    },
    pickTarget: () => {
      picks++
      return options.target === undefined ? CLAUDE_TAB : options.target
    },
    returnTo: (target) => {
      returnedTo.push(target)
      const where = options.where ?? 'same'
      const place: DictationPlace =
        target.kind === 'orchestrator' && where !== 'gone' ? { kind: 'orchestrator', tabId: target.tabId } : { kind: 'terminal' }
      return { where, place }
    },
    onModelMissing: () => {
      modelOffers++
    },
    showLevel: () => {},
    sleep: async () => {},
    talkKey: () => 'F2',
    autoSend: () => options.autoSend ?? false,
    isAwaitingApproval: () => options.awaitingApproval ?? false
  }
  const talk = createPushToTalk(deps)
  return {
    talk,
    recorders,
    transcribed,
    inserted,
    places,
    sends,
    returnedTo,
    picks: () => picks,
    modelOffers: () => modelOffers,
    finishWarm: (result: Result<null>) => resolveWarm(result)
  }
}

const state = () => useDictation.getState()

beforeEach(() => useDictation.setState({ phase: 'idle', notice: null, noticeAction: null, target: null }))

describe('F2 누르고 말하기', () => {
  test('누르면 녹음 중, 떼면 받아써서 입력칸에 넣고 처음 상태로', async () => {
    const { talk, recorders, inserted } = setup({ warm: { ok: true, data: null } })
    talk.begin()
    expect(state().phase).toBe('recording')
    recorders[0].micOpens()
    await talk.finish()
    expect(inserted).toEqual(['커밋해 줘'])
    expect(state()).toEqual({ phase: 'idle', notice: null, noticeAction: null, target: null })
  })

  test('손 뗌과 창 떠남이 겹쳐도 한 번만 받아쓴다', async () => {
    const { talk, recorders, transcribed } = setup({ warm: { ok: true, data: null } })
    talk.begin()
    recorders[0].micOpens()
    await Promise.all([talk.finish(), talk.finish()])
    expect(transcribed).toHaveLength(1)
    expect(recorders[0].stopCount).toBe(1)
  })

  test('받아쓰는 중에 다시 눌러도 새로 녹음하지 않는다', async () => {
    const { talk, recorders } = setup({ warm: { ok: true, data: null } })
    talk.begin()
    recorders[0].micOpens()
    const finishing = talk.finish()
    talk.begin()
    await finishing
    expect(recorders).toHaveLength(1)
  })

  test('모델이 아직 없으면 다 말하기 전에 녹음을 멈추고, 안내 대신 내려받기 말풍선을 띄운다', async () => {
    const { talk, recorders, transcribed, finishWarm, modelOffers } = setup()
    talk.begin()
    recorders[0].micOpens()
    finishWarm({ ok: false, error: SPEECH_MODEL_MISSING })
    await flush()
    expect(state()).toMatchObject({ phase: 'idle', notice: null })
    expect(modelOffers()).toBe(1)
    expect(recorders[0].isCancelled).toBe(true)
    await talk.finish() // 나중에 손을 떼도 아무 일도 없다
    expect(transcribed).toHaveLength(0)
  })

  test('엔진을 켤 수 없으면(모델 말고 다른 까닭) 녹음을 멈추고 그 까닭을 알린다', async () => {
    const { talk, recorders, finishWarm, modelOffers } = setup()
    talk.begin()
    recorders[0].micOpens()
    finishWarm({ ok: false, error: '음성 엔진 파일이 없어요.' })
    await flush()
    expect(state()).toMatchObject({ phase: 'idle', notice: '음성 엔진 파일이 없어요.' })
    expect(modelOffers()).toBe(0)
  })

  test('손을 뗀 뒤에 마이크 열기가 실패해도 "녹음 중"에 갇히지 않는다', async () => {
    const { talk, recorders, transcribed } = setup({ warm: { ok: true, data: null } })
    talk.begin()
    const finishing = talk.finish() // 마이크가 열리기 전에 손을 뗌
    recorders[0].micFails(new DOMException('denied', 'NotAllowedError'))
    await finishing
    expect(state().phase).toBe('idle')
    expect(state().notice).toContain('마이크를 쓸 수 없어요')
    // Windows 설정이 막은 것이라 설정 화면을 여는 단추를 함께 보여 준다.
    expect(state().noticeAction).toBe('mic-settings')
    expect(transcribed).toHaveLength(0)
  })

  test('엔진 실패와 마이크 실패가 겹치면 먼저 온 안내 하나만 보여 준다', async () => {
    const { talk, recorders, finishWarm } = setup()
    talk.begin()
    finishWarm({ ok: false, error: '엔진 없음' })
    await flush()
    recorders[0].micFails(new DOMException('none', 'NotFoundError'))
    await flush()
    expect(state()).toMatchObject({ phase: 'idle', notice: '엔진 없음', noticeAction: null })
  })

  test('최대 길이에 닿으면 손을 떼기 전에 받아쓰고, 그 뒤 손을 떼도 한 번만', async () => {
    const { talk, recorders, transcribed } = setup({ warm: { ok: true, data: null } })
    talk.begin()
    recorders[0].micOpens()
    recorders[0].events.onLimit()
    await flush()
    await talk.finish()
    expect(transcribed).toHaveLength(1)
  })

  test('너무 짧게 누르면 받아쓰지 않고 쓰는 법을 알려 준다', async () => {
    const { talk, recorders, transcribed } = setup({ warm: { ok: true, data: null }, samples: new Int16Array(1_000) })
    talk.begin()
    recorders[0].micOpens()
    await talk.finish()
    expect(transcribed).toHaveLength(0)
    expect(state().notice).toContain('누른 채로 말하고')
  })

  test('받아쓴 글이 비었거나, 넣을 입력칸이 없으면 그 까닭을 알린다', async () => {
    const empty = setup({ warm: { ok: true, data: null }, reply: { ok: true, data: '' } })
    empty.talk.begin()
    empty.recorders[0].micOpens()
    await empty.talk.finish()
    expect(state().notice).toContain('말소리를 듣지 못했어요')

    const nowhere = setup({ warm: { ok: true, data: null }, accepts: false })
    nowhere.talk.begin()
    nowhere.recorders[0].micOpens()
    await nowhere.talk.finish()
    expect(state().notice).toContain('입력칸이 없어요')
  })
})

describe('글이 갈 곳: F2를 누른 순간에 정한다', () => {
  test('누르는 순간 한 번만 고르고, 녹음 중에는 말풍선에 그곳 이름을 보여 준다', async () => {
    const { talk, recorders, picks, returnedTo, places } = setup({ warm: { ok: true, data: null } })
    talk.begin()
    expect(state().target).toEqual(CLAUDE_TAB)
    recorders[0].micOpens()
    await talk.finish()
    expect(picks()).toBe(1)
    // 받아쓴 뒤 그곳으로 돌아가서 아래 터미널 입력칸에 넣는다.
    expect(returnedTo).toEqual([CLAUDE_TAB])
    expect(places).toEqual([{ kind: 'terminal' }])
    expect(state().target).toBeNull()
  })

  test('Orchestrator 입력칸에서 누르면 그 Orchestrator 입력칸에 넣는다', async () => {
    const orchestrator: DictationTarget = { kind: 'orchestrator', tabId: 'chat-1', label: 'Orchestrator' }
    const { talk, recorders, places } = setup({ warm: { ok: true, data: null }, target: orchestrator })
    talk.begin()
    recorders[0].micOpens()
    await talk.finish()
    expect(places).toEqual([{ kind: 'orchestrator', tabId: 'chat-1' }])
  })

  test('말하는 사이 다른 탭으로 옮겼으면 돌아간 뒤 입력칸이 다시 그려질 때까지 기다려 넣는다', async () => {
    const { talk, recorders, inserted } = setup({ warm: { ok: true, data: null }, where: 'moved', missesBeforeAccept: 3 })
    talk.begin()
    recorders[0].micOpens()
    await talk.finish()
    expect(inserted).toEqual(['커밋해 줘'])
    expect(state().notice).toBeNull()
  })

  test('그 탭이 닫혔으면 지금 터미널 입력칸에 넣고 그렇게 했다고 알린다', async () => {
    const orchestrator: DictationTarget = { kind: 'orchestrator', tabId: 'chat-gone', label: 'Orchestrator' }
    const { talk, recorders, places } = setup({ warm: { ok: true, data: null }, target: orchestrator, where: 'gone' })
    talk.begin()
    recorders[0].micOpens()
    await talk.finish()
    expect(places).toEqual([{ kind: 'terminal' }])
    expect(state().notice).toContain('닫혀서')
  })

  test('글이 갈 터미널이 아예 없어도(프로젝트 없음) 아래 입력칸에 넣는다', async () => {
    const { talk, recorders, places, returnedTo } = setup({ warm: { ok: true, data: null }, target: null })
    talk.begin()
    recorders[0].micOpens()
    await talk.finish()
    expect(returnedTo).toEqual([])
    expect(places).toEqual([{ kind: 'terminal' }])
  })

  test('Orchestrator 입력칸을 끝내 찾지 못하면 받아쓴 글을 버리지 않고 아래 입력창에 넣는다', async () => {
    const orchestrator: DictationTarget = { kind: 'orchestrator', tabId: 'chat-1', label: 'Orchestrator' }
    const { talk, recorders, places, inserted } = setup({
      warm: { ok: true, data: null },
      target: orchestrator,
      where: 'moved',
      noOrchestratorField: true
    })
    talk.begin()
    recorders[0].micOpens()
    await talk.finish()
    expect(inserted).toEqual(['커밋해 줘'])
    expect(places).toEqual([{ kind: 'terminal' }])
    expect(state().notice).toContain('아래 입력창에 넣었어요')
  })

  test('마이크가 없을 때는 설정 단추 없이 까닭만 알린다', async () => {
    const { talk, recorders } = setup({ warm: { ok: true, data: null } })
    talk.begin()
    recorders[0].micFails(new DOMException('none', 'NotFoundError'))
    await flush()
    expect(state()).toMatchObject({ phase: 'idle', noticeAction: null })
    expect(state().notice).toContain('찾지 못했어요')
  })
})

describe('받아쓴 뒤 바로 보내기: 확실히 안전할 때만 보낸다', () => {
  async function speak(options: SetupOptions) {
    const run = setup({ warm: { ok: true, data: null }, autoSend: true, ...options })
    run.talk.begin()
    run.recorders[0].micOpens()
    await run.talk.finish()
    return run
  }

  test('말하는 동안 화면이 그대로면 바로 보낸다', async () => {
    const { sends } = await speak({})
    expect(sends).toEqual([true])
    expect(state().notice).toBeNull()
  })

  test('설정을 끄면 보내지 않는다', async () => {
    const { sends } = await speak({ autoSend: false })
    expect(sends).toEqual([false])
  })

  test('말하는 사이 화면이 바뀌었으면 보내지 않고 입력칸에만 넣는다 (옮겨 간 탭에서 실행되지 않게)', async () => {
    const { sends } = await speak({ where: 'moved' })
    expect(sends).toEqual([false])
    expect(state().notice).toContain('화면이 바뀌어서 바로 보내지 않고')
  })

  test('말한 탭이 닫혔으면 지금 입력칸에 넣기만 한다', async () => {
    const { sends } = await speak({ where: 'gone' })
    expect(sends).toEqual([false])
    expect(state().notice).toContain('닫혀서')
  })

  test('Orchestrator 대신 아래 입력창에 넣을 때는 보내지 않는다', async () => {
    const orchestrator: DictationTarget = { kind: 'orchestrator', tabId: 'chat-1', label: 'Orchestrator' }
    const { sends, places } = await speak({ target: orchestrator, where: 'moved', noOrchestratorField: true })
    expect(places).toEqual([{ kind: 'terminal' }])
    expect(sends).toEqual([false])
  })

  test('그 터미널이 허락을 기다리는 중이면 보내지 않는다 (Enter가 "예"를 누르지 않게)', async () => {
    const { sends } = await speak({ awaitingApproval: true })
    expect(sends).toEqual([false])
    expect(state().notice).toContain('허락을 기다리는 중')
  })
  test('누를 때 고른 탭이 없었으면 보내지 않는다 (그사이 연 탭에서 실행되지 않게)', async () => {
    const { sends, places } = await speak({ target: null })
    expect(places).toEqual([{ kind: 'terminal' }])
    expect(sends).toEqual([false])
  })
})
