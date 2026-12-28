// 화면 보기 상태: 탭 보기/격자 보기, 격자 범위, 쪽 번호 (이 컴퓨터에만 기억)
import { create } from 'zustand'
import type { GridScope } from './gridLayout'

export type ViewMode = 'tabs' | 'grid'
/** 왼쪽 목록이 보여 주는 것 */
export type SidebarView = 'terminals' | 'files'
/** 파일 보기의 모습: 종류에 맞는 보기 · 바뀐 부분만 · 파일 전체(글자 그대로) */
export type FileViewMode = 'preview' | 'diff' | 'full'

const VIEW_KEY = 'multiterm.viewMode'
const SCOPE_KEY = 'multiterm.gridScope'
const SIDEBAR_VIEW_KEY = 'multiterm.sidebarView'
const ORCH_PANEL_KEY = 'multiterm.orchPanelOpen'
const RUN_LIST_KEY = 'multiterm.runListOpen'
const RUN_DONE_KEY = 'multiterm.runDoneOpen'

interface UiState {
  viewMode: ViewMode
  gridScope: GridScope
  gridPage: number
  /** 탭 막대 맨 앞의 PowerShell 탭을 보고 있는지 (다른 탭을 누르면 꺼진다) */
  isGlobalShellActive: boolean
  /** 오른쪽 지휘석을 펼쳐 두었는지 (접으면 탭 막대의 지휘석 단추로 다시 편다) */
  isOrchPanelOpen: boolean
  /** Orchestrator 대화창 위의 일꾼 목록을 펴 두었는지 */
  isRunListOpen: boolean
  setRunListOpen(isOpen: boolean): void
  /** 그 목록에서 한 줄로 모은 "끝난 일"을 펴 두었는지 */
  isRunDoneOpen: boolean
  setRunDoneOpen(isOpen: boolean): void
  /** Ctrl만 잠깐 누르고 있는지 (왼쪽 패널에 Ctrl+숫자 번호를 보여 준다) */
  isCtrlHeld: boolean
  setCtrlHeld(isHeld: boolean): void
  sidebarView: SidebarView
  setSidebarView(view: SidebarView): void
  /** 가운데에 열어 둔 파일 (없으면 null). opened: 연 차례 (같은 파일을 다시 누르면 새로 읽는다) */
  fileView: { projectId: string; path: string; mode: FileViewMode; opened: number } | null
  openFileView(projectId: string, path: string, mode?: FileViewMode): void
  closeFileView(): void
  /** 파일 찾기 창이 열려 있는지 */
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
  isRunListOpen: localStorage.getItem(RUN_LIST_KEY) !== 'false',
  setRunListOpen(isRunListOpen) {
    localStorage.setItem(RUN_LIST_KEY, String(isRunListOpen))
    set({ isRunListOpen })
  },
  isRunDoneOpen: localStorage.getItem(RUN_DONE_KEY) === 'true',
  setRunDoneOpen(isRunDoneOpen) {
    localStorage.setItem(RUN_DONE_KEY, String(isRunDoneOpen))
    set({ isRunDoneOpen })
  },
  isCtrlHeld: false,
  setCtrlHeld(isCtrlHeld) {
    if (get().isCtrlHeld !== isCtrlHeld) set({ isCtrlHeld })
  },
  sidebarView: localStorage.getItem(SIDEBAR_VIEW_KEY) === 'files' ? 'files' : 'terminals',
  setSidebarView(sidebarView) {
    localStorage.setItem(SIDEBAR_VIEW_KEY, sidebarView)
    set({ sidebarView })
  },
  fileView: null,
  openFileView: (projectId, path, mode = 'diff') => set({ fileView: { projectId, path, mode, opened: (get().fileView?.opened ?? 0) + 1 } }),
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
