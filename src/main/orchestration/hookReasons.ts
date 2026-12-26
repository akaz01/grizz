// Claude의 hook이 내는 판정의 까닭. (앱과 맥의 hook 프로그램이 함께 쓴다. ASCII만)
export type HookRole = 'orchestrator' | 'worker'

export const ALLOW_REASON = 'Grizz: mterm'
export const AUTO_REASON = 'Grizz: automatic acceptance chosen by the user'
export const ASK_REASON = 'Grizz: the user confirms every shell command of the orchestrator'
