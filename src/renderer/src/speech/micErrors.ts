// 마이크를 열지 못했을 때 사용자에게 보여 줄 쉬운 말
import { IS_MAC } from '../../../shared/platform'
import { t } from '../../../shared/i18n'

/** 운영체제의 개인 정보 설정이 마이크를 막아서 못 연 것인지 (그러면 설정 화면을 여는 단추를 함께 보여 준다) */
export function isMicBlocked(error: unknown): boolean {
  return error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')
}

export function micErrorText(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    if (IS_MAC) return t('마이크를 쓸 수 없어요. 시스템 설정 › 개인정보 보호 및 보안 › 마이크에서 Grizz를 켜 주세요.')
    return t('마이크를 쓸 수 없어요. Windows 설정 › 개인 정보 및 보안 › 마이크에서 "데스크톱 앱이 마이크에 액세스하도록 허용"을 켜 주세요.')
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return t('마이크를 찾지 못했어요. 마이크가 연결되어 있는지 확인해 주세요.')
  if (name === 'NotReadableError' || name === 'AbortError') return t('다른 프로그램이 마이크를 쓰고 있어서 열지 못했어요.')
  return t('마이크를 켜지 못했어요. ({0})', error instanceof Error ? error.message : String(error))
}
