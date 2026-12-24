import type { Loading } from './usePreview'
import { t } from '../../../../shared/i18n'

/** 읽는 중이거나 읽지 못했을 때 가운데에 보이는 글 */
export function PreviewNote({ loaded }: { loaded: Loading<unknown> }) {
  return (
    <div className="preview-note" role="status">
      {loaded.state === 'error' ? loaded.message : t('읽는 중…')}
    </div>
  )
}
