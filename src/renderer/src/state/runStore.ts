// 지휘 상황(진행 칩)을 화면에서 쓰기 위한 저장소. 메인이 바뀔 때마다 알려 준다.
import { create } from 'zustand'
import type { RunSummary } from '../../../shared/ipc'

interface RunsState {
  runs: RunSummary[]
  load(): Promise<void>
}

let stopListening: (() => void) | null = null

export const useRuns = create<RunsState>((set) => ({
  runs: [],
  async load() {
    stopListening?.()
    stopListening = window.multiterm.orchestration.onRunsChanged((runs) => set({ runs }))
    try {
      set({ runs: await window.multiterm.orchestration.getRuns() })
    } catch {
      // 지휘 상황을 못 읽어도 터미널은 그대로 쓸 수 있다.
    }
  }
}))

/** 이 프로젝트의 지휘 (끝나지 않은 것) */
export function runOfProject(runs: RunSummary[], projectId: string | null): RunSummary | undefined {
  return projectId ? runs.find((run) => run.projectId === projectId) : undefined
}
