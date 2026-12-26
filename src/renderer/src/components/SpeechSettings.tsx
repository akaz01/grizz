// 설정 창의 "음성 입력" 묶음: 받아쓰기 모델 · 누르고 말하는 키 · 마이크 · 받아쓴 뒤 바로 보내기
import { IS_MAC } from '../../../shared/platform'
import { useEffect, useState } from 'react'
import { SPEECH_KEYS } from '../../../shared/settings'
import { cancelModelDownload, downloadModel, refreshModelStatus, useSpeechModel } from '../speech/speechModel'
import { useSettings } from '../state/settingsStore'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

const mb = (bytes: number): number => Math.round(bytes / 1024 / 1024)

/** 이 컴퓨터의 마이크 목록 (꽂거나 빼면 다시 읽는다) */
function useMicrophones(): MediaDeviceInfo[] {
  const [mics, setMics] = useState<MediaDeviceInfo[]>([])
  useEffect(() => {
    const load = (): void => {
      navigator.mediaDevices
        .enumerateDevices()
        // "default"·"communications"는 Windows 기본 마이크를 가리키는 별칭이라 따로 보이지 않는다.
        // 권한을 받기 전에는 번호 없는 항목이 올 수 있어 뺀다. (기본 마이크와 겹친다)
        .then((devices) =>
          setMics(devices.filter((device) => device.kind === 'audioinput' && !['', 'default', 'communications'].includes(device.deviceId)))
        )
        .catch(() => setMics([]))
    }
    load()
    navigator.mediaDevices.addEventListener('devicechange', load)
    return () => navigator.mediaDevices.removeEventListener('devicechange', load)
  }, [])
  return mics
}

/** 받아쓰기 모델: 있는지 · 받는 중 · 내려받기 */
function ModelStatus() {
  useLanguage()
  const status = useSpeechModel((state) => state.status)
  const error = useSpeechModel((state) => state.error)
  useEffect(() => {
    void refreshModelStatus()
  }, [])

  if (!status) return <p className="settings__hint">{t('받아쓰기 모델을 확인하는 중…')}</p>
  if (status.progress) {
    const percent = Math.min(100, Math.floor((status.progress.received / status.progress.total) * 100))
    return (
      <div className="settings__row">
        <span>
          {t('받아쓰기 모델 내려받는 중…')} {percent}% ({mb(status.progress.received)} / {mb(status.progress.total)}MB)
        </span>
        <button type="button" className="settings__button" onClick={cancelModelDownload}>
          {t('멈추기')}
        </button>
      </div>
    )
  }
  if (status.isInstalled) {
    return <p className="settings__hint">{t('받아쓰기 모델이 설치되어 있어요 ({0}MB). 받아쓰기는 이 컴퓨터 안에서만 해요.', mb(status.bytes))}</p>
  }
  return (
    <>
      <div className="settings__row">
        <span>{t('받아쓰기 모델이 아직 없어요. 한 번만 내려받으면 돼요 ({0}MB).', mb(status.bytes))}</span>
        <button type="button" className="settings__button settings__button--primary" onClick={() => void downloadModel()}>
          {error ? t('다시 받기') : t('내려받기')}
        </button>
      </div>
      {error && <p className="settings__error">{error}</p>}
    </>
  )
}

export function SpeechSettings() {
  useLanguage()
  const settings = useSettings((state) => state.settings)
  const update = useSettings((state) => state.update)
  const mics = useMicrophones()
  const isChosenMicMissing = settings.speechMicId !== '' && !mics.some((mic) => mic.deviceId === settings.speechMicId)

  return (
    <fieldset className="settings__group">
      <legend>{t('음성 입력 (말로 입력하기)')}</legend>
      <ModelStatus />

      <div className="settings__choices" role="radiogroup" aria-label={t('누른 채로 말하는 키')}>
        {SPEECH_KEYS.map((key) => (
          <label key={key} className={`settings__choice${settings.speechKey === key ? ' settings__choice--on' : ''}`}>
            <input type="radio" name="speechKey" checked={settings.speechKey === key} onChange={() => void update({ speechKey: key })} />
            {key}
          </label>
        ))}
      </div>
      <p className="settings__hint">{IS_MAC
          ? t('{0}를 누른 채로 말하고 손을 떼면 받아쓴 글이 입력칸에 들어가요. 맥북에서는 fn을 함께 눌러요.', settings.speechKey)
          : t('{0}를 누른 채로 말하고 손을 떼면, 그때 고른 입력칸에 받아쓴 글이 들어가요.', settings.speechKey)}</p>

      <div className="settings__row">
        <select
          className="settings__select"
          aria-label={t('쓸 마이크')}
          value={settings.speechMicId}
          onChange={(event) => void update({ speechMicId: event.target.value })}
        >
          <option value="">{IS_MAC ? t('맥 기본 마이크') : t('Windows 기본 마이크')}</option>
          {mics.map((mic, index) => (
            <option key={mic.deviceId} value={mic.deviceId}>
              {mic.label || t('마이크 {0}', index + 1)}
            </option>
          ))}
          {isChosenMicMissing && <option value={settings.speechMicId}>{t('고른 마이크 (지금 연결되어 있지 않음)')}</option>}
        </select>
        <button type="button" className="settings__button" onClick={() => window.multiterm.speech.openMicSettings()}>
          {IS_MAC ? t('마이크 설정 열기') : t('Windows 마이크 설정 열기')}
        </button>
      </div>
      {isChosenMicMissing && <p className="settings__hint">{IS_MAC ? t('고른 마이크가 없으면 맥 기본 마이크로 받아써요.') : t('고른 마이크가 없으면 Windows 기본 마이크로 받아써요.')}</p>}

      <label className="settings__check">
        <input type="checkbox" checked={settings.speechAutoSend} onChange={(event) => void update({ speechAutoSend: event.target.checked })} />
        {t('받아쓴 뒤 바로 보내기')}
      </label>
      <p className="settings__hint">
        {settings.speechAutoSend
          ? t('고칠 틈 없이 바로 실행돼요. 잘못 알아들은 말도 그대로 가니 조심하세요.')
          : t('받아쓴 글은 입력칸에만 들어가요. 확인하고 고친 뒤 Enter로 보내요.')}
      </p>
    </fieldset>
  )
}
