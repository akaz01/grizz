import { tKeys } from '../shortcuts/macKeys'
// 왼쪽 목록의 부품: 지난 시간 글자와, 접은 모습(좁은 막대).
import type { Project } from '../../../shared/workspace'
import { openTab } from '../state/openTab'
import { useTick } from '../state/sessionClock'
import { elapsedText, type SessionEntry } from '../state/sidebarModel'
import { useWorkspace } from '../state/workspaceStore'
import { CheckIcon, PanelIcon, PlusIcon, SettingsIcon } from './icons'
import { PcStatus } from './PcStatus'
import { UpdateButton } from './UpdateParts'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/**
 * 지난 시간 글자. 공용 시계를 따라 이 작은 부품만 다시 그린다. (목록 전체를 다시 그리지 않게)
 */
export function Elapsed({ since }: { since: number | null }) {
  useLanguage()
  useTick()
  if (since === null) return null
  // oxlint-disable-next-line react/purity -- 공용 시계(useTick)를 따라 다시 그릴 때마다 지금 시각을 읽는 것이 이 부품의 일이다
  return <>{elapsedText(Date.now() - since)}</>
}

interface RailProps {
  entries: readonly SessionEntry[]
  onToggle: () => void
  onOpenSettings: () => void
}

/** 접은 모습: (맨 위) 펴기 · 허락 수 · 프로젝트 첫 글자(배지) · 보는 프로젝트의 탭 상태 · 폴더 추가 · 곰돌이 · 설정 */
export function ProjectRail({ entries, onToggle, onOpenSettings }: RailProps) {
  useLanguage()
  const workspace = useWorkspace((state) => state.workspace)
  const pickFolder = useWorkspace((state) => state.pickFolder)
  const asks = entries.filter((entry) => entry.state === 'ask')
  return (
    <aside className="rail" aria-label={t('프로젝트 목록')}>
      {/* 펴기 단추는 접기 단추처럼 맨 위 제목줄 칸에 둔다. (접었다 펴도 같은 줄에서 누를 수 있게) */}
      <div className="rail__head titlebar-drag">
        <button type="button" className="rail__btn" aria-label={t('프로젝트 목록 펴기')} title={tKeys('프로젝트 목록 펴기 (Ctrl+Shift+B)')} onClick={onToggle}>
          <PanelIcon side="left" />
        </button>
      </div>
      {asks.length > 0 && (
        <button
          type="button"
          className="rail__ask"
          aria-label={t('허락 필요 {0}개, 누르면 그 탭으로', asks.length)}
          title={tKeys('허락을 기다리는 탭으로 가요 (Ctrl+.)')}
          onClick={() => openTab(asks[0].tab)}
        >
          ! {asks.length}
        </button>
      )}
      <div className="rail__projects">
        {workspace?.projects.map((project) => (
          <ProjectChip
            key={project.id}
            project={project}
            isActive={project.id === workspace.activeProjectId}
            entries={entries.filter((entry) => entry.tab.projectId === project.id)}
          />
        ))}
      </div>
      {/* 프로젝트가 없을 때는 가운데 환영 화면에만 폴더 추가가 있다 */}
      {(workspace?.projects.length ?? 0) > 0 && (
        <button type="button" className="rail__btn rail__btn--add" aria-label={t('폴더 추가')} title={t('폴더 추가 (창에 끌어다 놓아도 돼요)')} onClick={() => void pickFolder()}>
          <PlusIcon />
        </button>
      )}
      <span className="rail__spacer" />
      <UpdateButton isCompact />
      <PcStatus isCompact />
      <button type="button" className="rail__btn" aria-label={t('설정')} title={tKeys('설정 (Ctrl+,)')} onClick={onOpenSettings}>
        <SettingsIcon />
      </button>
    </aside>
  )
}

/** 접은 막대에 보일 탭 상태 네모 수 */
const RAIL_MARKS = 12

/** 접은 막대의 프로젝트 하나: 첫 글자 + 배지(허락 수 또는 끝남), 보는 프로젝트면 아래에 탭 상태 네모 */
function ProjectChip({ project, isActive, entries }: { project: Project; isActive: boolean; entries: readonly SessionEntry[] }) {
  useLanguage()
  const run = useWorkspace((state) => state.run)
  const asks = entries.filter((entry) => entry.state === 'ask').length
  const dones = entries.filter((entry) => entry.state === 'done').length
  const note = asks > 0 ? t(' (허락을 기다려요 {0})', asks) : dones > 0 ? t(' (작업이 끝났어요)') : ''
  return (
    <>
      <button
        type="button"
        className={`rail__project${isActive ? ' rail__project--active' : ''}`}
        aria-label={`${project.name}${note}`}
        aria-current={isActive ? 'true' : undefined}
        title={`${project.name}\n${project.path}`}
        onClick={() => void run({ type: 'setActive', projectId: project.id, tabId: null })}
      >
        {Array.from(project.name.trim())[0]?.toUpperCase() ?? '?'}
        {asks > 0 ? (
          <span className="rail__badge rail__badge--ask" aria-hidden="true">
            {asks}
          </span>
        ) : dones > 0 ? (
          <span className="rail__badge rail__badge--done" aria-hidden="true">
            <CheckIcon size={9} />
          </span>
        ) : null}
      </button>
      {isActive && entries.length > 0 && (
        <span className="rail__marks" aria-hidden="true">
          {entries.slice(0, RAIL_MARKS).map((entry) => (
            <i key={entry.tab.id} className={`rail__mark rail__mark--${entry.state}`} />
          ))}
        </span>
      )}
    </>
  )
}
