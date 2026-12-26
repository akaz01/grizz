// Claude의 hook이 내는 판정의 까닭. (앱과 맥의 hook 프로그램이 함께 쓴다. ASCII만)
export type HookRole = 'orchestrator' | 'worker'

export const ALLOW_REASON = 'Grizz: mterm'
export const AUTO_REASON = 'Grizz: automatic acceptance chosen by the user'
export const ASK_REASON = 'Grizz: the user confirms every shell command of the orchestrator'
/** 모두 자동 수락에서도 묻는 까닭 (hook의 답은 ASCII) */
export const OUTSIDE_REASON = 'Grizz: this reaches outside the project folder or changes settings that control approvals, so it always needs your approval.'
