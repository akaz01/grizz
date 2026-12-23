// 상태 점을 두르는 고리: AI가 이 대화에서 기억하는 양(context)이 많이 찼을 때만 나온다
import type { CSSProperties, ReactNode } from 'react'
import { contextPercent, type ContextUse } from '../../../shared/context'
import { contextLevel, contextText } from '../state/contextText'
import { useLanguage } from '../state/language'

interface ContextRingProps {
  /** 모르면 undefined: 점만 보인다 */
  use: ContextUse | undefined
  children: ReactNode
}

export function ContextRing({ use, children }: ContextRingProps) {
  useLanguage()
  if (!use || contextLevel(use) === 'ok') return children
  const style = { '--used': `${contextPercent(use)}%` } as CSSProperties
  const text = contextText(use)
  return (
    <span className={`ctx-ring ctx-ring--${contextLevel(use)}`} style={style} title={text} role="img" aria-label={text}>
      {children}
    </span>
  )
}
