// 받아쓰기 모델 상태 (화면 쪽): 있는지·받는 중인지·내려받기를 권하는 중인지
// F2를 눌렀는데 모델이 없으면 입력줄 위에 "내려받기" 말풍선을 띄운다. 받는 동안 진행률을 보여 준다.
import { create } from 'zustand'
import type { SpeechModelStatus } from '../../../shared/speech'
import { t } from '../../../shared/i18n'

interface SpeechModelState {
  status: SpeechModelStatus | null
  /** F2를 눌렀는데 모델이 없어서 내려받기를 권하는 중 */
  isOffered: boolean
  /** 마지막 내려받기가 실패한 까닭 (다시 받기 단추와 함께 보여 준다) */
  error: string | null
  /** 방금 다 받았다 (잠깐 "다 받았어요"를 보여 준다) */
  isJustInstalled: boolean
}

export const useSpeechModel = create<SpeechModelState>(() => ({ status: null, isOffered: false, error: null, isJustInstalled: false }))

const JUST_INSTALLED_MS = 5_000

export async function refreshModelStatus(): Promise<void> {
  const status = await window.multiterm.speech.modelStatus().catch(() => null)
  if (status) useSpeechModel.setState({ status })
}

/** F2를 눌렀는데 모델이 없을 때: 내려받기를 권한다. */
export function offerModelDownload(): void {
  useSpeechModel.setState({ isOffered: true, error: null })
  void refreshModelStatus()
}

export function dismissModelOffer(): void {
  useSpeechModel.setState({ isOffered: false, error: null })
}

/** 내려받는다. 끊겼으면 이어서 받는다. */
export async function downloadModel(): Promise<void> {
  useSpeechModel.setState({ isOffered: true, error: null })
  const result = await window.multiterm.speech.downloadModel().catch(() => ({ ok: false as const, error: t('모델을 내려받지 못했어요.') }))
  await refreshModelStatus()
  if (!result.ok) {
    // [나중에]로 닫았어도 실패는 다시 띄워 알린다. (다시 받기 단추와 함께)
    useSpeechModel.setState({ isOffered: true, error: result.error })
    return
  }
  useSpeechModel.setState({ isOffered: false, error: null, isJustInstalled: true })
  setTimeout(() => useSpeechModel.setState({ isJustInstalled: false }), JUST_INSTALLED_MS)
}

export function cancelModelDownload(): void {
  window.multiterm.speech.cancelModelDownload()
}

/** 메인이 알려 주는 진행률을 받는다. (다른 곳에서 시작한 내려받기도 보이게) 돌려준 함수를 부르면 그만 받는다. */
export function installSpeechModelListener(): () => void {
  void refreshModelStatus()
  return window.multiterm.speech.onModelProgress((progress) => {
    const status = useSpeechModel.getState().status
    if (status) useSpeechModel.setState({ status: { ...status, progress } })
    if (!progress) void refreshModelStatus()
  })
}
