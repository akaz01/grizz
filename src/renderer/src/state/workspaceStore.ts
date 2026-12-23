// 메인이 관리하는 프로젝트·탭 목록을 화면에서 쓰기 위한 저장소
import { create } from 'zustand'
import { GLOBAL_SHELL_ID, type WorkspaceCommand, type WorkspaceNotice } from '../../../shared/ipc'
import type { Project, TerminalTab, WorkspaceState } from '../../../shared/workspace'
import { existingSession, syncSessions } from '../terminal/sessionRegistry'
import { useDrafts } from './draftStore'
import { applyPushedChange } from './pushedChange'
import { forgetSentOfClosed } from './sentHistory'
import { useUi } from './uiStore'
import { t } from '../../../shared/i18n'

interface WorkspaceUiState {
  workspace: WorkspaceState | null
  /** 사용자에게 보여 줄 안내 (글만 있으면 오류) */
  notice: string | WorkspaceNotice | null
  load(): Promise<void>
  run(command: WorkspaceCommand): Promise<boolean>
  pickFolder(): Promise<void>
  addDroppedFolders(paths: string[]): Promise<void>
  dismissNotice(): void
}

let stopListening: (() => void) | null = null

export const useWorkspace = create<WorkspaceUiState>((set, get) => {
  function apply(workspace: WorkspaceState): void {
    syncSessions(workspace.tabs)
    const openTabIds = [GLOBAL_SHELL_ID, ...workspace.tabs.map((tab) => tab.id)]
    useDrafts.getState().keepOnly(openTabIds)
    forgetSentOfClosed(openTabIds)
    set({ workspace })
  }

  async function handle(promise: Promise<{ ok: true; data: WorkspaceState } | { ok: false; error: string }>): Promise<boolean> {
    try {
      const result = await promise
      if (!result.ok) {
        set({ notice: result.error })
        return false
      }
      apply(result.data)
      return true
    } catch {
      set({ notice: t('요청을 처리하지 못했어요. 앱을 다시 켜 주세요.') })
      return false
    }
  }

  return {
    workspace: null,
    notice: null,
    async load() {
      try {
        // 메인이 바꾼 탭 목록(지휘자가 일꾼 탭을 열고 닫음)을 받아 반영하고, 새 일꾼 탭은 바로 켠다.
        stopListening?.()
        stopListening = window.multiterm.workspace.onChanged(({ state, startTabIds, notice }) => {
          applyPushedChange(() => apply(state))
          if (notice) set({ notice })
          // 보조 터미널만 다시 켤 수 있다: 이미 돌거나 끝났어도 새로 켠다. (다른 탭의 돌던 셸은 끄지 않는다)
          for (const tabId of startTabIds) {
            const isHelperTab = state.tabs.some((tab) => tab.id === tabId && tab.role === 'helper')
            existingSession(tabId)?.startInBackground(isHelperTab)
          }
        })
        apply(await window.multiterm.workspace.get())
      } catch {
        set({ notice: t('프로젝트 목록을 불러오지 못했어요. 앱을 다시 켜 주세요.') })
      }
    },
    run: async (command) => {
      const isDone = await handle(window.multiterm.workspace.run(command))
      // 다른 탭·프로젝트를 고르거나 새 탭을 열면 PowerShell 탭 화면에서 빠져나온다.
      const leavesGlobalShell = ['setActive', 'createTab', 'addProject', 'startOrchestrator'].includes(command.type)
      if (isDone && leavesGlobalShell) {
        useUi.getState().hideGlobalShell()
      }
      return isDone
    },
    async pickFolder() {
      await handle(window.multiterm.workspace.pickFolder())
    },
    async addDroppedFolders(paths) {
      for (const path of paths) await get().run({ type: 'addProject', path })
    },
    dismissNotice: () => set({ notice: null })
  }
})

// ----- 자주 쓰는 계산 -----

export function activeProjectOf(workspace: WorkspaceState | null): Project | null {
  if (!workspace?.activeProjectId) return null
  return workspace.projects.find((project) => project.id === workspace.activeProjectId) ?? null
}

export function tabsOf(workspace: WorkspaceState | null, projectId: string | null | undefined): TerminalTab[] {
  if (!workspace || !projectId) return []
  return workspace.tabs.filter((tab) => tab.projectId === projectId)
}

export function activeTabOf(workspace: WorkspaceState | null): TerminalTab | null {
  const project = activeProjectOf(workspace)
  if (!workspace || !project) return null
  const tabId = workspace.activeTabIds[project.id]
  return workspace.tabs.find((tab) => tab.id === tabId) ?? null
}
