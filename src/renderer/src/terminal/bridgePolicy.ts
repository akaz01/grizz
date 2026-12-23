// 메인의 부탁(화면 읽기·글 보내기·멈추기)에 어떤 탭이 응하는지. (화면 없이 시험할 수 있게 따로 둔다)
import type { TabRequest } from '../../../shared/ipc'
import type { TabRole } from '../../../shared/workspace'

/**
 * 일꾼 탭은 wake를 뺀 모든 부탁에, 보조 터미널은 화면 읽기(peek)에만 응한다. (살아 있는 셸에 글자를 넣지 않는다)
 * 지휘자 탭은 앱이 소식을 알리는 것(wake)에만 응한다. 그 밖의 탭(사용자의 보통 탭)은 응하지 않는다. 응하지 않으면 그 까닭을 돌려준다.
 */
export function bridgeRefusal(role: TabRole | undefined, kind: TabRequest['kind']): string | null {
  if (kind === 'wake') return role === 'orchestrator' ? null : 'orchestrator tab not found'
  if (role === 'worker') return null
  if (role === 'helper') return kind === 'peek' ? null : 'only reading is allowed for this terminal'
  return 'worker tab not found'
}
