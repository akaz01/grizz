// "모두 자동 수락"을 처음 켤 때 한 번만 뜨는 안내. (그다음부터는 바로 켜지고, 유지할지는 고르는 목록에서 바꾼다)
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { t, type TextKey } from '../../../shared/i18n'
import { useLanguage } from '../state/language'
import { closeOnBackdrop, useDialogKeys } from './useDialogKeys'

interface AcceptAllDialogProps {
  /** 지금 방식의 이름 (유지하지 않으면 다시 켤 때 돌아갈 곳) */
  before: TextKey
  onAccept(isKept: boolean): void
  onClose(): void
}

export function AcceptAllDialog({ before, onAccept, onClose }: AcceptAllDialogProps) {
  useLanguage()
  const [isKept, setKept] = useState(false)
  const dialogRef = useDialogKeys<HTMLDivElement>(onClose)
  const title = t('모두 자동 수락을 켤까요?')
  // 단추가 좁은 입력칸 안에 있어, 창은 화면 전체에 띄운다
  return createPortal(
    <div className="help-backdrop" role="presentation" onMouseDown={(event) => closeOnBackdrop(event, onClose)}>
      <div ref={dialogRef} tabIndex={-1} className="acceptall" role="dialog" aria-modal="true" aria-label={title}>
        <div className="help__title">{title}</div>
        <p>{t('프로젝트 안의 일은 지우기, 올리기, 외부로 보내기도 묻지 않고 바로 해요. 프로젝트 밖의 파일, 컴퓨터 전체 설치, 컴퓨터 설정은 늘 물어봐요. 언제든 같은 단추에서 다시 바꿀 수 있어요.')}</p>
        <label className="acceptall__keep">
          <input type="checkbox" checked={isKept} onChange={(event) => setKept(event.target.checked)} />
          <span>
            {t('앱을 다시 켜도 유지')}
            <small>{t('고르지 않으면 다시 켤 때 이전 방식({0})으로 돌아가요.', t(before))}</small>
          </span>
        </label>
        <div className="acceptall__actions">
          <button type="button" onClick={onClose}>
            {t('취소')}
          </button>
          <button type="button" className="acceptall__on" onClick={() => onAccept(isKept)}>
            {t('켜기')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
