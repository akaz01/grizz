// 기억하는 양(context)을 쉬운 말로
import { contextPercent, type ContextUse } from '../../../shared/context'
import { t } from '../../../shared/i18n'

const WARN_PERCENT = 75
const DANGER_PERCENT = 90

export function contextLevel(use: ContextUse): 'ok' | 'warn' | 'danger' {
  const percent = contextPercent(use)
  return percent >= DANGER_PERCENT ? 'danger' : percent >= WARN_PERCENT ? 'warn' : 'ok'
}

/** 토큰 수: "8천", "23만" (영어는 "8k", "230k") */
function tokenText(tokens: number): string {
  return tokens < 10_000 ? t('{0}천', Math.max(1, Math.round(tokens / 1000))) : t('{0}만', Math.round(tokens / 10_000))
}

export function contextText(use: ContextUse): string {
  const amount = t('context {0}{1}% 참 ({2} / {3}{4} 토큰)', use.isEstimate ? t('약 ') : '', contextPercent(use), tokenText(use.usedTokens), use.isEstimate ? t('약 ') : '', tokenText(use.limitTokens))
  return use.isEstimate ? t('{0}\n다 차면 AI가 앞의 대화를 스스로 요약해요.', amount) : amount
}
