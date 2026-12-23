// 입력줄 위에 겹쳐 띄우는 "받아쓰기 모델 내려받기" 말풍선 (새 줄을 만들지 않는다)
// F2를 눌렀는데 모델이 없을 때 · 받는 중(진행률·멈추기) · 실패(다시 받기) · 다 받음
import { useDictation } from '../speech/dictation'
import { useSettings } from '../state/settingsStore'
import { cancelModelDownload, dismissModelOffer, downloadModel, useSpeechModel } from '../speech/speechModel'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

const mb = (bytes: number): number => Math.round(bytes / 1024 / 1024)

/** 이 말풍선이 떠 있는지 (떠 있으면 입력줄의 다른 받아쓰기 말풍선은 숨긴다) */
export function useIsModelBubbleShown(): boolean {
  const isDictating = useDictation((state) => state.phase !== 'idle')
  // "다 받았어요"는 받아쓰기를 쉬는 동안만 (바로 F2를 누르면 녹음 상태가 보여야 한다)
  return useSpeechModel((state) => state.isOffered || !!state.status?.progress || (state.isJustInstalled && !isDictating))
}

export function SpeechModelOffer() {
  useLanguage()
  const progress = useSpeechModel((state) => state.status?.progress ?? null)
  const bytes = useSpeechModel((state) => state.status?.bytes ?? 0)
  const isOffered = useSpeechModel((state) => state.isOffered)
  const error = useSpeechModel((state) => state.error)
  const isJustInstalled = useSpeechModel((state) => state.isJustInstalled)
  const isDictating = useDictation((state) => state.phase !== 'idle')
  const talkKey = useSettings((state) => state.settings.speechKey)

  if (progress) {
    const percent = Math.min(100, Math.floor((progress.received / progress.total) * 100))
    return (
      <div className="input-bar__speech input-bar__offer" role="group" aria-label={t('받아쓰기 모델 내려받기')}>
        {/* 숫자는 자주 바뀌므로 화면 읽기 프로그램에는 진행 막대 값으로만 알린다 */}
        <span>
          {t('받아쓰기 모델 내려받는 중…')}{' '}<span aria-hidden="true">{percent}% ({mb(progress.received)} / {mb(progress.total)}MB)</span>
        </span>
        <span
          className="input-bar__offer-meter"
          role="progressbar"
          aria-label={t('받아쓰기 모델 내려받기 진행')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <span style={{ width: `${percent}%` }} />
        </span>
        <button type="button" onClick={cancelModelDownload}>
          {t('멈추기')}
        </button>
      </div>
    )
  }
  if (isJustInstalled && !isDictating) {
    return (
      <div className="input-bar__speech input-bar__speech--notice" role="status">
        {t('받아쓰기 모델을 다 받았어요. 이제 {0}를 누른 채로 말해 보세요.', talkKey)}
      </div>
    )
  }
  if (!isOffered) return null
  const size = bytes ? `${mb(bytes)}MB` : t('약 550MB')
  return (
    <div className="input-bar__speech input-bar__offer" role="group" aria-label={t('받아쓰기 모델 내려받기')}>
      <span>{error ?? t('말로 입력하려면 받아쓰기 모델({0})을 한 번만 내려받으면 돼요. 받아쓰기는 이 컴퓨터 안에서만 해요.', size)}</span>
      <button type="button" className="input-bar__offer-primary" onClick={() => void downloadModel()}>
        {error ? t('다시 받기') : t('내려받기')}
      </button>
      <button type="button" onClick={dismissModelOffer}>
        {t('나중에')}
      </button>
    </div>
  )
}
