// 화면 쪽 지휘 연결: AI 탭의 상태가 바뀌면 메인에 알리고,
// 메인의 부탁(일꾼 화면 읽기·일꾼에게 글 보내기·지휘자 깨우기)을 그 터미널에 전한다.
// 보조 터미널(지휘자가 연 셸 탭)은 화면 읽기에만 응한다. (살아 있는 셸에 글자를 넣지 않는다)
import type { TabReply, TabRequest } from '../../../shared/ipc'
import type { TabRole, TerminalTab } from '../../../shared/workspace'
import { useWorkspace } from '../state/workspaceStore'
import { bridgeRefusal } from './bridgePolicy'
import { existingSession } from './sessionRegistry'
import { setStateReporter } from './terminalSession'

const DEFAULT_PEEK_LINES = 60

const tabOf = (tabId: string): TerminalTab | undefined => useWorkspace.getState().workspace?.tabs.find((tab) => tab.id === tabId)
const roleOf = (tabId: string): TabRole | undefined => tabOf(tabId)?.role

async function answer(request: TabRequest): Promise<TabReply> {
  const { requestId } = request
  // 일꾼 탭과 (읽기만) 보조 터미널, (깨우기만) 지휘자 탭에만 응한다. (지휘자가 보통 탭이나 다른 탭을 건드리지 못하게)
  const refusal = bridgeRefusal(roleOf(request.tabId), request.kind)
  if (refusal) return { requestId, ok: false, error: refusal }
  const session = existingSession(request.tabId)
  if (!session) return { requestId, ok: false, error: 'worker tab not found' }
  if (request.kind === 'peek') return { requestId, ok: true, lines: session.peekLines(request.lines ?? DEFAULT_PEEK_LINES) }
  if (request.kind === 'interrupt') {
    const stopped = session.interruptFromOrchestrator()
    return stopped.ok ? { requestId, ok: true } : { requestId, ok: false, error: stopped.error }
  }
  const text = request.text ?? ''
  const sent = request.kind === 'wake' ? await session.wakeFromGrizz(text) : session.submitFromOrchestrator(text)
  return sent.ok ? { requestId, ok: true } : { requestId, ok: false, error: sent.error }
}

/** 앱을 켤 때 한 번 연결한다. 돌려준 함수를 부르면 연결을 끊는다. */
export function installOrchestrationBridge(): () => void {
  setStateReporter((tabId, snapshot) => {
    // 사용자가 연 AI 탭도 알린다: 앱을 끌 때 일하는 AI가 있는지 본다
    const tab = tabOf(tabId)
    if (!tab || (tab.kind === 'shell' && tab.role !== 'worker' && tab.role !== 'orchestrator')) return
    window.multiterm.tabs.reportState({
      tabId,
      isRunning: snapshot.status === 'running',
      activity: snapshot.activity,
      isAwaitingApproval: snapshot.isAwaitingApproval,
      userTurn: snapshot.userTurn
    })
  })
  const stopListening = window.multiterm.tabs.onRequest((request) => void answer(request).then((reply) => window.multiterm.tabs.reply(reply)))
  return () => {
    setStateReporter(null)
    stopListening()
  }
}
