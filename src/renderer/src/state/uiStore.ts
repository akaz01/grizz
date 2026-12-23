// 화면 보기 상태: 탭 보기/격자 보기, 격자 범위, 쪽 번호 (이 컴퓨터에만 기억)
import { create } from 'zustand'
import type { GridScope } from './gridLayout'

export type ViewMode = 'tabs' | 'grid'

const VIEW_KEY = 'multiterm.viewMode'
const SCOPE_KEY = 'multiterm.gridScope'
const ORCH_PANEL_KEY = 'multiterm.orchPanelOpen'

interface UiState {
  viewMode: ViewMode
  gridScope: GridScope
  gridPage: number
  /** 탭 막대 맨 앞의 PowerShell 탭을 보고 있는지 (다른 탭을 누르면 꺼진다) */
  isGlobalShellActive: boolean
  /** 오른쪽 지휘석을 펼쳐 두었는지 (접으면 탭 막대의 지휘석 단추로 다시 편다) */
  isOrchPanelOpen: boolean
  /** Ctrl만 잠깐 누르고 있는지 (왼쪽 패널에 Ctrl+숫자 번호를 보여 준다) */
  isCtrlHeld: boolean
  setCtrlHeld(isHeld: boolean): void
  /** 전문가형: 가운데에 열어 둔 "바뀐 줄 보기" (없으면 null) */
  fileView: { projectId: string; path: string } | null
  openFileView(projectId: string, path: string): void
  closeFileView(): void
  /** 전문가형: 파일 찾기 창이 열려 있는지 */
  isFinderOpen: boolean
  setFinderOpen(isOpen: boolean): void
  /** 글자 찾기 칸이 떠 있는 터미널 (없으면 null) */
  findTabId: string | null
  openFind(tabId: string): void
  closeFind(): void
  setOrchPanelOpen(isOpen: boolean): void
  toggleOrchPanel(): void
  showGlobalShell(): void
  hideGlobalShell(): void
  toggleGlobalShell(): void
  setViewMode(mode: ViewMode): void
  toggleGrid(): void
  setGridScope(scope: GridScope): void
  setGridPage(page: number): void
}

export const useUi = create<UiState>((set, get) => ({
  viewMode: localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'tabs',
  gridScope: localStorage.getItem(SCOPE_KEY) === 'all' ? 'all' : 'project',
  gridPage: 0,
  isGlobalShellActive: false,
  isOrchPanelOpen: localStorage.getItem(ORCH_PANEL_KEY) !== 'false',
  isCtrlHeld: false,
  setCtrlHeld(isCtrlHeld) {
    if (get().isCtrlHeld !== isCtrlHeld) set({ isCtrlHeld })
  },
  fileView: null,
  openFileView: (projectId, path) => set({ fileView: { projectId, path } }),
  closeFileView() {
    if (get().fileView) set({ fileView: null })
  },
  isFinderOpen: false,
  setFinderOpen: (isFinderOpen) => set({ isFinderOpen }),
  findTabId: null,
  openFind: (findTabId) => set({ findTabId }),
  closeFind: () => set({ findTabId: null }),
  setOrchPanelOpen(isOrchPanelOpen) {
    localStorage.setItem(ORCH_PANEL_KEY, String(isOrchPanelOpen))
    set({ isOrchPanelOpen })
  },
  toggleOrchPanel() {
    get().setOrchPanelOpen(!get().isOrchPanelOpen)
  },
  // PowerShell 탭은 한 장짜리 화면이라 격자 보기도 함께 끈다.
  showGlobalShell: () => set({ isGlobalShellActive: true }),
  hideGlobalShell: () => set({ isGlobalShellActive: false }),
  toggleGlobalShell() {
    set({ isGlobalShellActive: !get().isGlobalShellActive })
  },
  setViewMode(viewMode) {
    localStorage.setItem(VIEW_KEY, viewMode)
    // 화면을 바꾸면 터미널을 새로 붙이므로 찾기 칸도 닫는다. (빈 칸만 남지 않게)
    set({ viewMode, isGlobalShellActive: false, findTabId: null })
  },
  toggleGrid() {
    get().setViewMode(get().viewMode === 'grid' ? 'tabs' : 'grid')
  },
  setGridScope(gridScope) {
    localStorage.setItem(SCOPE_KEY, gridScope)
    set({ gridScope, gridPage: 0, findTabId: null })
  },
  setGridPage: (gridPage) => set({ gridPage })
}))
