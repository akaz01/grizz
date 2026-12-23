// 탭·격자 칸·목록이 함께 쓰는 작은 표시들
import type { Attention } from '../terminal/attention'
import type { SessionSnapshot } from '../terminal/terminalSession'
import { ATTENTION_LABEL, STATUS_LABEL } from '../terminal/useSessionSnapshot'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/** 작은 매듭 표시 (지휘자를 뜻함) */
export function KnotIcon({ size }: { size: number }) {
  return (
    <svg className="knot-icon" width={size} height={size} viewBox="170 170 684 684" aria-hidden="true">
      <rect x="292" y="292" width="440" height="440" rx="72" transform="rotate(45 512 512)" fill="none" stroke="#f2a677" strokeWidth="84" />
      <rect x="292" y="292" width="440" height="440" rx="72" fill="none" stroke="#c9b7ff" strokeWidth="84" />
    </svg>
  )
}

/** Orchestrator가 연 보조 터미널 표시 (상태 점 옆의 작은 매듭) */
export function HelperMark() {
  useLanguage()
  return (
    <span className="helper-mark" title={t('Orchestrator가 연 터미널')} role="img" aria-label={t('Orchestrator가 연 터미널')}>
      <KnotIcon size={10} />
    </span>
  )
}

/** 사용자가 Orchestrator에게 맡긴 탭: 작업 번호 */
export function TaskMark({ taskId }: { taskId: string | undefined }) {
  useLanguage()
  return (
    <span className="tab__task" title={t('Orchestrator에게 맡긴 탭이에요 (작업 {0}). 끝나면 그대로 돌려받아요.', taskId ?? '')}>
      {taskId}
    </span>
  )
}

/** 상태 점: 실행 중이면 탭 종류 색, 출력이 나오는 동안은 깜빡인다. */
export function StatusDot({ status, activity }: Pick<SessionSnapshot, 'status' | 'activity'>) {
  useLanguage()
  const isBusy = status === 'running' && activity === 'busy'
  return (
    <span
      className={`tab__dot tab__dot--${status}${isBusy ? ' tab__dot--busy' : ''}`}
      title={isBusy ? t('작업 중') : t(STATUS_LABEL[status])}
    />
  )
}

/** 확인 필요 표시: 완료(●) 또는 허락 필요(!) */
export function AttentionBadge({ attention }: { attention: Attention }) {
  useLanguage()
  if (attention === 'none') return null
  return (
    <span className={`badge badge--${attention}`} title={t(ATTENTION_LABEL[attention])} aria-label={t(ATTENTION_LABEL[attention])}>
      {attention === 'approval' ? '!' : '●'}
    </span>
  )
}
