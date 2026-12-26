// 맥의 ⌘Q: 일하는 AI가 있을 때만 한 번 묻는다.
// 메뉴에서 끌 때만 묻는다. 맥을 끄거나 로그아웃할 때, 새 버전을 설치할 때 이 창이 막아서면 안 된다.
import { t } from '../shared/i18n'
import type { WorkspaceState } from '../shared/workspace'
import type { TabSignal } from './orchestration/workerWatch'

/** 화면이 알려 온 상태로 지금 일하는 AI를 센다 */
export class WorkingTabs {
  private working: ReadonlySet<string> = new Set()

  /** 허락을 기다리는 것도 하던 일이 남은 것이다 */
  note(tabId: string, signal: Pick<TabSignal, 'isRunning' | 'activity' | 'isAwaitingApproval'>): void {
    const others = [...this.working].filter((id) => id !== tabId)
    const isWorking = signal.isRunning && (signal.activity === 'busy' || signal.isAwaitingApproval)
    this.working = new Set(isWorking ? [...others, tabId] : others)
  }

  /** 열려 있는 AI 탭 가운데 일하는 것의 수. isChatBusy: 대화창으로 보는 Orchestrator는 메인이 바로 안다 */
  count({ tabs }: Pick<WorkspaceState, 'tabs'>, isChatBusy: (tabId: string) => boolean): number {
    return tabs.filter((tab) => tab.kind !== 'shell' && (this.working.has(tab.id) || isChatBusy(tab.id))).length
  }
}

export interface QuitQuestion {
  message: string
  detail: string
  /** 앞의 것이 기본 단추 */
  buttons: [cancel: string, quit: string]
}

/** 끄기를 골랐을 때 할 일. ask는 끄겠다고 하면 true. 묻는 동안 또 눌러도 창은 하나만 뜬다 */
export function createQuit(countWorking: () => number, ask: (question: QuitQuestion) => Promise<boolean>, quit: () => void): () => Promise<void> {
  let isAsking = false
  return async () => {
    if (isAsking) return
    const count = countWorking()
    if (count === 0) return quit()
    isAsking = true
    try {
      const isSure = await ask({
        message: t('AI {0}개가 일하고 있어요', count),
        detail: t('지금 끄면 하던 일이 멈춰요.\n창만 닫으면 계속 일해요.'),
        buttons: [t('취소'), t('그래도 끄기')]
      })
      if (isSure) quit()
    } finally {
      isAsking = false
    }
  }
}
