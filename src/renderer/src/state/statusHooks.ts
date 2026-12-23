// 상태 표시줄에 쓰는 정보를 가져오는 훅
import { useEffect, useState } from 'react'
import type { GitStatus, SystemStats } from '../../../shared/stats'
import { nextBear, type BearState } from './pcBear'
import type { ContextReport } from '../../../shared/context'

const GIT_REFRESH_MS = 5000
/** git 폴더가 아니면 드물게만 다시 본다 (나중에 git init을 할 수 있으니 아주 멈추지는 않는다) */
const NOT_REPO_REFRESH_MS = 30_000
/** 이보다 오래된 git 결과는 보이지 않는다 (새로 읽는 동안 몇 시간 전 변경 수가 보이지 않게) */
const GIT_STALE_MS = GIT_REFRESH_MS * 3

const CONTEXT_REFRESH_MS = 30_000

/** 바로 한 번, 그 뒤 일정하게 부른다. 창이 가려져 있으면 쉬다가 다시 보일 때 부른다. */
function refreshWhileVisible(refresh: () => void, everyMs: number): () => void {
  const run = (): void => {
    if (!document.hidden) refresh()
  }
  run()
  const timer = setInterval(run, everyMs)
  document.addEventListener('visibilitychange', run)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', run)
  }
}

/** 탭마다 AI가 기억하고 있는 양. aiTabs(켜진 AI 탭 수)가 0이면 묻지 않고, 수가 바뀌면 바로 다시 묻는다. */
export function useAiContext(aiTabs: number): ContextReport {
  const [report, setReport] = useState<ContextReport>({})
  useEffect(() => {
    if (aiTabs === 0) return
    let cancelled = false
    const stop = refreshWhileVisible(() => {
      window.multiterm.stats.aiContext().then(
        // 바뀐 것이 없으면 탭 줄을 다시 그리지 않는다.
        (next) => !cancelled && setReport((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next)),
        () => {} // 다음번에 다시 읽는다. (그때까지 앞의 고리를 보여 준다)
      )
    }, CONTEXT_REFRESH_MS)
    return () => {
      cancelled = true
      stop()
    }
  }, [aiTabs])
  return report
}

interface PcEntry {
  stats: SystemStats
  bear: BearState
}

/** 마지막으로 받은 값. 목록을 접거나 펴서 곰돌이가 자리를 옮겨도 다음 소식(2초)까지 비어 보이지 않게 이어 쓴다. */
let lastPc: PcEntry | null = null

/** 메인이 2초마다 보내 주는 CPU·RAM 사용량과, 그것으로 정한 곰돌이의 상태 */
export function useSystemStats(): PcEntry | null {
  const [entry, setEntry] = useState(lastPc)
  useEffect(
    () =>
      window.multiterm.stats.onUpdate((stats) => {
        lastPc = { stats, bear: nextBear(lastPc?.bear ?? null, stats) }
        setEntry(lastPc)
      }),
    []
  )
  return entry
}

/** 선택한 프로젝트의 git 브랜치·변경 수. 5초마다, 그리고 프로젝트를 바꾸면 바로 다시 읽는다. 창이 가려져 있으면 쉰다. */
export function useGitStatus(projectId: string | null): GitStatus | null {
  // 결과를 어느 프로젝트 것인지와 함께 둔다. 프로젝트를 바꾸면 새 결과가 올 때까지 "아직 없음"으로 보인다.
  const [entry, setEntry] = useState<{ projectId: string; status: GitStatus; at: number } | null>(null)

  useEffect(() => {
    if (!projectId) return
    const setStatus = (status: GitStatus): void => setEntry({ projectId, status, at: Date.now() })
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let isReading = false

    // 이전 요청이 끝난 뒤에 다음 요청을 예약한다. (느린 저장소에서 요청이 쌓이지 않게)
    const refresh = async (): Promise<void> => {
      clearTimeout(timer)
      if (document.hidden || isReading) return // 다시 보이면 visibilitychange가 부른다.
      isReading = true
      const next = await window.multiterm.stats.gitStatus(projectId).catch((): GitStatus => ({ isRepo: false }))
      isReading = false
      if (cancelled) return
      setStatus(next)
      timer = setTimeout(() => void refresh(), next.isRepo ? GIT_REFRESH_MS : NOT_REPO_REFRESH_MS)
    }
    const onVisibility = (): void => void refresh()
    document.addEventListener('visibilitychange', onVisibility)
    void refresh()

    return () => {
      cancelled = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [projectId])

  // 다른 프로젝트의 결과, 또는 오래전(다시 돌아온 프로젝트를 떠날 때) 결과는 보이지 않는다.
  // oxlint-disable-next-line react/purity -- 결과가 얼마나 오래됐는지 보려고 지금 시각을 읽는다
  const isFresh = entry !== null && Date.now() - entry.at <= GIT_STALE_MS
  return entry && entry.projectId === projectId && isFresh ? entry.status : null
}
