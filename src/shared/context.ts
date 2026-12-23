// AI가 한 대화에서 기억하고 있는 양(context)의 모양

export interface ContextUse {
  /** 지금 기억하고 있는 양 (토큰) */
  usedTokens: number
  /** 이만큼 차면 AI가 스스로 요약하거나 더 담지 못한다 (토큰) */
  limitTokens: number
  /** limitTokens가 어림값인지 (Claude는 전체 크기를 적어 두지 않는다) */
  isEstimate: boolean
}

/** 탭 번호마다의 양. 확실히 알 수 있는 탭만 들어 있다. */
export type ContextReport = Record<string, ContextUse>

export function contextPercent({ usedTokens, limitTokens }: ContextUse): number {
  return Math.min(100, Math.round((usedTokens / limitTokens) * 100))
}
