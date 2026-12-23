// F2 누르고 말하기: 누르는 동안 녹음하고, 손을 떼면 받아쓴 글을 아래 입력칸에 넣는다. (보내지는 않는다)
import { create } from 'zustand'
import { SPEECH_MODEL_MISSING, SPEECH_SAMPLE_RATE } from '../../../shared/speech'
import type { Result } from '../../../shared/ipc'
import type { DictationPlace } from '../state/inputBridge'
import type { Arrival, DictationTarget } from './dictationTarget'
import { isMicBlocked, micErrorText } from './micErrors'
import type { MicRecorderEvents } from './micRecorder'
import { t } from '../../../shared/i18n'

export type DictationPhase = 'idle' | 'recording' | 'transcribing'

interface DictationState {
  phase: DictationPhase
  /** 잠깐 보여 줄 안내 (마이크 오류 등). 몇 초 뒤 사라진다. */
  notice: string | null
  /** 안내와 함께 보여 줄 단추 ('mic-settings': Windows 마이크 설정 열기) */
  noticeAction: NoticeAction | null
  /** 지금 녹음·받아쓰는 글이 갈 곳 (F2를 누른 순간 정한다). 쉬는 중이면 null */
  target: DictationTarget | null
}

export type NoticeAction = 'mic-settings'

export const useDictation = create<DictationState>(() => ({ phase: 'idle', notice: null, noticeAction: null, target: null }))

/** 손을 뗀 뒤에도 조금 더 녹음한다 (마지막 글자가 잘리지 않게) */
const TAIL_MS = 200
/** 이보다 짧게 누른 것은 잘못 누른 것으로 본다 */
const MIN_SAMPLES = 0.3 * SPEECH_SAMPLE_RATE
const NOTICE_MS = 6_000
/** 누를 단추가 있는 안내는 더 오래 둔다 */
const ACTION_NOTICE_MS = 15_000
/** 화면을 바꾼 뒤 입력칸이 새로 그려지길 기다리며 다시 넣어 보는 횟수·간격 (최대 약 1초) */
const INSERT_TRIES = 20
const INSERT_RETRY_MS = 50
const TERMINAL: DictationPlace = { kind: 'terminal' }

let noticeTimer: ReturnType<typeof setTimeout> | null = null

function setPhase(phase: DictationPhase): void {
  useDictation.setState(phase === 'idle' ? { phase, target: null } : { phase, notice: null, noticeAction: null })
}

/** 안내를 닫는다. (안내의 단추를 눌렀을 때: 터미널 아래쪽 클릭을 가리지 않게) */
export function dismissDictationNotice(): void {
  if (noticeTimer) clearTimeout(noticeTimer)
  useDictation.setState({ notice: null, noticeAction: null })
}

function showNotice(notice: string, noticeAction: NoticeAction | null = null): void {
  if (noticeTimer) clearTimeout(noticeTimer)
  useDictation.setState({ notice, noticeAction })
  noticeTimer = setTimeout(() => useDictation.setState({ notice: null, noticeAction: null }), noticeAction ? ACTION_NOTICE_MS : NOTICE_MS)
}

/** 녹음기가 해 주어야 하는 일 (시험에서는 가짜로 바꿔 끼운다) */
export interface Recorder {
  start(): Promise<void>
  stop(): Promise<Int16Array>
  cancel(): void
}

/** 누르고 말하기에 필요한 바깥 기능 */
export interface PushToTalkDeps {
  makeRecorder(events: MicRecorderEvents): Recorder
  warm(): Promise<Result<null>>
  transcribe(samples: Int16Array): Promise<Result<string>>
  /** 받아쓴 글을 입력칸에 넣는다. 받을 입력칸이 없으면 false */
  insert(text: string, place: DictationPlace, send: boolean): boolean
  /** 설정 "받아쓴 뒤 바로 보내기"가 켜져 있는지 */
  autoSend(): boolean
  /** 그 터미널이 허락을 기다리는 중인지 (그때 보내면 Enter가 "예"를 눌러 버릴 수 있다) */
  isAwaitingApproval(target: DictationTarget): boolean
  /** F2를 누른 순간 글이 갈 곳 */
  pickTarget(): DictationTarget | null
  /** 받아쓴 글을 넣기 전에 그곳으로 돌아가고, 넣을 입력칸을 알려 준다 */
  returnTo(target: DictationTarget): Arrival
  /** 모델이 아직 없을 때: 내려받기를 권한다 */
  onModelMissing(): void
  /** 소리 크기 0~1 (입력칸 테두리 빛) */
  showLevel(level: number): void
  sleep(ms: number): Promise<void>
  /** 지금 설정된 누르고 말하는 키 (안내 문구에 쓴다) */
  talkKey(): string
}

export interface PushToTalk {
  /** F2를 눌렀다 */
  begin(): void
  /** F2에서 손을 뗐다 (창을 떠났을 때도) */
  finish(): Promise<void>
  /** 화면을 닫을 때: 녹음을 버린다 */
  dispose(): void
}

/**
 * 누르고 말하기의 흐름: 처음 → 녹음 중 → 받아쓰는 중 → 처음.
 * 마이크 실패·엔진 실패·손 뗌·창 떠남·최대 길이가 겹쳐도 한 번만 끝내고, "녹음 중"에 갇히지 않는다.
 */
export function createPushToTalk(deps: PushToTalkDeps): PushToTalk {
  let recorder: Recorder | null = null
  let started: Promise<boolean> = Promise.resolve(false)
  /** 이미 그만둔 녹음 (엔진을 켜지 못함·마이크 실패가 겹쳐도 안내는 한 번만) */
  const aborted = new WeakSet<Recorder>()
  /** 녹음마다 F2를 누른 순간의 대상 */
  const targets = new WeakMap<Recorder, DictationTarget>()

  /** 녹음을 버리고 처음 상태로 (까닭을 알린다) */
  const abort = (current: Recorder, reason: string, action: NoticeAction | null = null): void => {
    if (aborted.has(current)) return
    aborted.add(current)
    current.cancel()
    if (recorder === current) recorder = null
    setPhase('idle')
    deps.showLevel(0)
    explain(reason, action)
  }

  /** 실패 까닭을 알린다. 모델이 없어서면 안내 대신 내려받기 말풍선을 띄운다. */
  const explain = (reason: string, action: NoticeAction | null = null): void => {
    if (reason === SPEECH_MODEL_MISSING) deps.onModelMissing()
    else showNotice(reason, action)
  }

  async function finish(): Promise<void> {
    const current = recorder
    if (!current) return
    recorder = null // 손을 뗄 때와 창을 떠날 때가 겹쳐도 한 번만 끝낸다.
    if (!(await started) || aborted.has(current)) return
    await deps.sleep(TAIL_MS)
    const samples = await current.stop()
    deps.showLevel(0)
    if (samples.length < MIN_SAMPLES) {
      setPhase('idle')
      return showNotice(t('{0}를 누른 채로 말하고, 다 말하면 손을 떼세요.', deps.talkKey()))
    }
    setPhase('transcribing')
    const result = await deps.transcribe(samples).catch((): Result<string> => ({ ok: false, error: t('받아쓰지 못했어요. 다시 해 주세요.') }))
    setPhase('idle')
    if (!result.ok) return explain(result.error)
    if (!result.data) return showNotice(t('말소리를 듣지 못했어요. 마이크 소리가 너무 작지 않은지 확인해 주세요.'))
    await deliver(result.data, targets.get(current) ?? null)
  }

  /** 받아쓴 글을 F2를 누를 때 고른 곳에 넣는다. (그사이 화면을 옮겼으면 그곳으로 돌아간다) */
  async function deliver(text: string, target: DictationTarget | null): Promise<void> {
    const { where, place } = target ? deps.returnTo(target) : { where: 'same' as const, place: TERMINAL }
    // 바로 보내기는 확실히 안전할 때만: 말하는 동안 화면이 그대로였고, 그 터미널이 허락을 기다리지 않을 때.
    // (화면을 옮긴 뒤 보내면 옮겨 간 탭에서 실행될 수 있고, 허락 중에 보내면 Enter가 "예"를 누를 수 있다)
    const wantsSend = deps.autoSend()
    // 누를 때 고른 곳이 없었으면(탭이 없었음) 그사이 연 탭에서 실행될 수 있으니 역시 보내지 않는다.
    const heldBack = !wantsSend ? null : where !== 'same' || !target ? 'moved' : deps.isAwaitingApproval(target) ? 'approval' : null
    const send = wantsSend && heldBack === null
    // 화면을 바꿨으면 그 입력칸이 새로 그려질 때까지 조금 기다리며 다시 넣어 본다.
    const tries = where === 'moved' ? INSERT_TRIES : 1
    for (let attempt = 1; attempt <= tries; attempt++) {
      if (deps.insert(text, place, send)) {
        if (where === 'gone') return showNotice(t('말할 때 고른 탭이 닫혀서, 지금 입력칸에 넣었어요. 확인하고 Enter를 눌러 주세요.'))
        if (heldBack === 'moved') return showNotice(t('말하는 사이 화면이 바뀌어서 바로 보내지 않고 입력칸에 넣었어요. 확인하고 Enter를 눌러 주세요.'))
        if (heldBack === 'approval') return showNotice(t('허락을 기다리는 중이라 바로 보내지 않고 입력칸에 넣었어요.'))
        return
      }
      if (attempt < tries) await deps.sleep(INSERT_RETRY_MS)
    }
    // 끝내 못 넣었으면 받아쓴 글을 버리지 않고 아래 입력창(늘 화면에 있다)에 넣는다. 다른 곳이니 보내지는 않는다.
    if (place.kind !== 'terminal' && deps.insert(text, TERMINAL, false)) {
      return showNotice(t('Orchestrator 입력칸을 찾지 못해서 아래 입력창에 넣었어요. 확인하고 Enter를 눌러 주세요.'))
    }
    showNotice(t('받아쓴 글을 넣을 입력칸이 없어요.'))
  }

  function begin(): void {
    // 받아쓰는 중에는 새로 녹음하지 않는다. (결과가 뒤섞이지 않게)
    if (recorder || useDictation.getState().phase !== 'idle') return
    const current = deps.makeRecorder({ onLevel: deps.showLevel, onLimit: () => void finish() })
    recorder = current
    // 글이 갈 곳은 누른 순간에 정한다. (말하는 사이 다른 탭으로 옮겨도 여기로 간다)
    const target = deps.pickTarget()
    if (target) targets.set(current, target)
    useDictation.setState({ target })
    setPhase('recording')
    // 말하는 동안 받아쓰기 엔진을 켜 둔다. 켤 수 없으면(모델이 없는 등) 다 말하기 전에 바로 알린다.
    void deps.warm().then(
      (result) => {
        if (!result.ok && recorder === current) abort(current, result.error)
      },
      () => undefined
    )
    started = current.start().then(
      () => true,
      (error: unknown) => {
        // 손을 이미 뗐어도(finish가 기다리는 중) 여기서 처음 상태로 되돌린다. (녹음 중에 갇히지 않게)
        // Windows 설정이 마이크를 막았으면 설정 화면을 여는 단추를 함께 보여 준다.
        abort(current, micErrorText(error), isMicBlocked(error) ? 'mic-settings' : null)
        return false
      }
    )
  }

  return { begin, finish, dispose: () => recorder?.cancel() }
}
