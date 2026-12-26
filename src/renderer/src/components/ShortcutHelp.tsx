import { keysOf, tKeys } from '../shortcuts/macKeys'
import { IS_MAC } from '../../../shared/platform'
import { SHORTCUT_HELP } from '../shortcuts/shortcutMap'
import { useSettings } from '../state/settingsStore'
import { closeOnBackdrop, useDialogKeys } from './useDialogKeys'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/** F1로 여닫는 단축키 도움말 (창 바깥을 누르거나 F1 · Esc를 누르면 닫힘) */
export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  useLanguage()
  const talkKey = useSettings((state) => state.settings.speechKey)
  const dialogRef = useDialogKeys<HTMLDivElement>(onClose)
  return (
    // 배경(창 바깥)을 누르면 닫힌다. 키보드로는 F1이나 Esc로 닫는다.
    <div className="help-backdrop" role="presentation" onMouseDown={(event) => closeOnBackdrop(event, onClose)}>
      <div ref={dialogRef} tabIndex={-1} className="help" role="dialog" aria-label={t('단축키 도움말')}>
        <div className="help__title">{t('단축키')}</div>
        <table className="help__table">
          <tbody>
            {SHORTCUT_HELP.map(({ keys, keysText, action }) => (
              <tr key={keys}>
                <td className="help__keys">{keysText ? tKeys(keysText, talkKey) : keysOf(keys)}</td>
                <td>{tKeys(action)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="help__foot">{IS_MAC ? t('⌘C 복사 · ⌘V 붙여넣기 · ⌘Q 앱 끄기 · ⌃C 등 그 밖의 키는 모두 터미널로 전달돼요') : t('Ctrl+C(선택 시 복사) · 그 밖의 키는 모두 터미널로 전달돼요')}</div>
      </div>
    </div>
  )
}
