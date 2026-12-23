import type { SystemStats } from '../../../shared/stats'
import type { WorkspaceState } from '../../../shared/workspace'
import { memoryPercent, moodWord } from '../state/pcBear'
import { useSystemStats } from '../state/statusHooks'
import { useWorkspace } from '../state/workspaceStore'
import { existingSession } from '../terminal/sessionRegistry'
import { PcBear } from './PcBear'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

const GB = 1024 ** 3
const CPU_HEAVY = 90
const MEMORY_HEAVY = 85

/** 지금 실행 중인 터미널 수 (2초마다 다시 그릴 때 새로 센다) */
function countRunning(workspace: WorkspaceState | null): number {
  return (workspace?.tabs ?? []).filter((tab) => existingSession(tab.id)?.getSnapshot().status === 'running').length
}

/** 마우스를 올리면 보이는 정확한 숫자 */
function detailOf(stats: SystemStats, running: number): string {
  const memory = memoryPercent(stats)
  const detail = t('CPU {0}% · 메모리 {1}/{2}GB ({3}%) · 실행 중인 터미널 {4}개', stats.cpuPercent, (stats.usedMemBytes / GB).toFixed(1), (stats.totalMemBytes / GB).toFixed(0), memory, running)
  const isHeavy = stats.cpuPercent >= CPU_HEAVY || memory >= MEMORY_HEAVY
  return isHeavy ? t('{0}\n안 쓰는 터미널이나 프로그램을 닫아 주세요.', detail) : detail
}

interface PcStatusProps {
  /** 접은 목록: 곰돌이만 작게 */
  isCompact?: boolean
}

/** 왼쪽 아래: 컴퓨터가 바쁜 만큼 움직이는 곰돌이와 한마디. 숫자가 바뀌어도 이 부품만 다시 그린다. */
export function PcStatus({ isCompact = false }: PcStatusProps) {
  useLanguage()
  const workspace = useWorkspace((state) => state.workspace)
  const pc = useSystemStats()
  const className = `pc${isCompact ? ' pc--compact' : ''}`
  if (!pc) return <div className={className} />
  const title = detailOf(pc.stats, countRunning(workspace))
  return (
    <div className={className} title={title}>
      <PcBear mood={pc.bear.mood} belly={pc.bear.belly} />
      {!isCompact && (
        <span className="pc__text">
          <b className="pc__word">{moodWord(pc.bear.mood)}</b>
          <span className="pc__numbers">
            {t('CPU {0}% · 메모리 {1}%', pc.stats.cpuPercent, memoryPercent(pc.stats))}
          </span>
        </span>
      )}
    </div>
  )
}
