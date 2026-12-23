// 앱이 스스로 탭 목록을 바꾸는 중인지 (지휘자가 일꾼 탭을 닫음 등). 사용자가 탭을 고르거나 닫은 것과 구분한다.
// 앱이 바꾼 때에는 새로 보이는 터미널이 키보드 초점을 가져가지 않는다: 치던 글과 Enter가 엉뚱한 터미널로 들어가지 않게.
let isPushed = false

/** 앱이 바꾼 탭 목록을 반영한다. 화면은 이 차례가 끝나기 전에 다시 그려지므로, 다음 차례에 표시를 내린다. */
export function applyPushedChange(apply: () => void): void {
  isPushed = true
  setTimeout(() => {
    isPushed = false
  }, 0)
  apply()
}

/** 지금 그리는 변화가 앱이 스스로 바꾼 것인지 */
export function isPushedChange(): boolean {
  return isPushed
}
