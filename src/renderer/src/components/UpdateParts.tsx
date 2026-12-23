// 자동 업데이트가 보이는 곳: 왼쪽 아래 한 줄(새 버전을 다 받았을 때만)과 설정 창의 버전 줄
import type { UpdateState } from '../../../shared/update'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'
import { useRestartToUpdate, useUpdate } from '../state/updateStore'

/** 새 버전을 받아 두었을 때만 나오는 "새 버전으로 다시 켜기". isCompact: 접은 막대에서는 아이콘만 */
export function UpdateButton({ isCompact = false }: { isCompact?: boolean }) {
  useLanguage()
  const update = useUpdate((state) => state.update)
  const { isAsking, press, cancel } = useRestartToUpdate()
  if (update?.status !== 'ready') return null
  const label = isAsking ? t('터미널을 끄고 다시 켜기') : t('새 버전으로 다시 켜기')
  const title = isAsking ? t('켜 둔 터미널이 모두 꺼져요. 한 번 더 누르면 다시 켜요.') : t('{0} · 30초쯤 닫혔다가 다시 켜져요', update.next ?? '')
  if (isCompact) {
    return (
      <button type="button" className="rail__btn rail__btn--update" aria-label={label} title={title} onClick={press} onBlur={cancel}>
        ↻
      </button>
    )
  }
  return (
    <button type="button" className="session__open update-row" title={title} onClick={press} onBlur={cancel}>
      <span className="update-row__icon" aria-hidden="true">
        ↻
      </span>
      <span className="session__name">{label}</span>
      {!isAsking && <span className="update-row__version">{update.next}</span>}
    </button>
  )
}

function versionText({ status, version, next = '' }: UpdateState): string {
  if (status === 'checking') return t('{0} · 새 버전이 있는지 보는 중…', version)
  if (status === 'latest') return t('{0} · 최신 버전이에요', version)
  if (status === 'downloading') return t('새 버전 {0} 받는 중… (지금 {1})', next, version)
  if (status === 'ready') return t('새 버전 {0} 준비됐어요 (지금 {1})', next, version)
  if (status === 'failed') return t('{0} · 새 버전을 확인하지 못했어요. 나중에 다시 눌러 주세요.', version)
  return version
}

/** 설정 창의 버전 줄 */
export function VersionSettings() {
  useLanguage()
  const update = useUpdate((state) => state.update)
  const { isAsking, press, cancel } = useRestartToUpdate()
  if (!update) return null
  const isBusy = update.status === 'checking' || update.status === 'downloading'
  return (
    <fieldset className="settings__group">
      <legend>{t('버전')}</legend>
      <div className="settings__row settings__row--version">
        <span role="status">{versionText(update)}</span>
        {update.status === 'ready' ? (
          <button type="button" className="settings__button settings__button--primary" title={t('{0} · 30초쯤 닫혔다가 다시 켜져요', update.next ?? '')} onClick={press} onBlur={cancel}>
            {isAsking ? t('터미널을 끄고 다시 켜기') : t('다시 켜서 바꾸기')}
          </button>
        ) : (
          update.status !== 'off' && (
            <button type="button" className="settings__button" disabled={isBusy} onClick={() => window.multiterm.updates.check()}>
              {t('업데이트 확인')}
            </button>
          )
        )}
      </div>
    </fieldset>
  )
}
