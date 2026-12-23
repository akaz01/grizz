// 메인이 "이 탭을 뒤에서 켜 달라"고 했을 때 무엇을 할지 정한다. (화면 없이 시험할 수 있게 떼어 냄)
// 이미 돌거나 끝난 터미널을 다시 켜는 것은 보조 터미널(Orchestrator가 사용자 확인을 받아 다시 켠 것)일 때만 한다.
// 보통 탭·일꾼 탭이 이 신호로 꺼졌다 켜지는 일이 없게.

/** 터미널 세션의 상태 (terminalSession.ts의 SessionStatus와 같다) */
export type BackgroundSessionStatus = 'idle' | 'starting' | 'running' | 'exited' | 'error'

/** start: 아직 켜지 않은 셸을 켠다 · restart: 화면을 비우고 새로 켠다 · skip: 아무것도 하지 않는다 */
export type BackgroundStartAction = 'start' | 'restart' | 'skip'

export function backgroundStartAction(status: BackgroundSessionStatus, isHelperTab: boolean): BackgroundStartAction {
  if (status === 'idle') return 'start'
  // 켜는 중이면 그 시작을 그대로 둔다. (메인이 넣어 둔 승인본은 그 시작이 꺼내 쓴다)
  if (status === 'starting') return 'skip'
  return isHelperTab ? 'restart' : 'skip'
}
