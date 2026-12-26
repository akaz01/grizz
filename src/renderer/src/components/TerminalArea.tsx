import { useEffect } from 'react'
import { GLOBAL_SHELL_ID } from '../../../shared/ipc'
import { activeProjectOf, useWorkspace } from '../state/workspaceStore'
import { existingSession } from '../terminal/sessionRegistry'
import { useSessionSnapshot } from '../terminal/useSessionSnapshot'
import { useUi } from '../state/uiStore'
import { useChat } from '../state/chatStore'
import { centerTabOf } from '../state/layout'
import { BrandMark } from './BrandMark'
import { PlusIcon } from './icons'
import { ViewSwitch } from './Composer'
import { GlobalShellView } from './GlobalShell'
import { GridView } from './GridView'
import { TerminalFind } from './TerminalFind'
import { TerminalPane } from './TerminalPane'
import { WorkCard } from './WorkCard'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/** 가운데 영역: 선택한 탭의 터미널, 또는 처음 사용 안내 (지휘 채팅은 오른쪽 지휘석에 있다) */
export function TerminalArea() {
  useLanguage()
  const workspace = useWorkspace((state) => state.workspace)
  const project = activeProjectOf(workspace)
  const chatViews = useChat((state) => state.views)
  const tab = centerTabOf(workspace, chatViews)

  const viewMode = useUi((state) => state.viewMode)
  const isGlobalShellActive = useUi((state) => state.isGlobalShellActive)

  // 다른 터미널로 옮기면 찾기 칸을 닫는다. (돌아왔을 때 빈 칸이 다시 떠서 초점을 가져가지 않게)
  const shownId = isGlobalShellActive ? GLOBAL_SHELL_ID : (tab?.id ?? null)
  useEffect(() => {
    const { findTabId, closeFind } = useUi.getState()
    if (findTabId !== null && findTabId !== shownId) closeFind()
  }, [shownId])

  if (isGlobalShellActive) return <GlobalShellView />
  if (!workspace) return <div className="empty">{t('불러오는 중…')}</div>
  if (!project) return <Welcome />
  if (viewMode === 'grid') return <GridView />
  if (!tab) return <StartChoices projectId={project.id} projectName={project.name} />
  return <ActiveTerminal tabId={tab.id} canShowChat={tab.role === 'orchestrator' && tab.kind === 'claude'} />
}

function Welcome() {
  useLanguage()
  const pickFolder = useWorkspace((state) => state.pickFolder)
  return (
    <div className="empty welcome">
      <BrandMark size={60} />
      <h1 className="empty__title welcome__title">{t('Grizz에 오신 걸 환영해요')}</h1>
      <p className="welcome__lead">{t('폴더를 추가하면 그 안에서 터미널을 열고 원하는 AI를 쓸 수 있어요')}</p>
      <button type="button" className="empty__primary welcome__add" onClick={() => void pickFolder()}>
        <PlusIcon size={14} />
        {t('폴더 추가')}
      </button>
      <p className="welcome__drop">{t('창에 폴더를 끌어다 놓아도 돼요')}</p>
    </div>
  )
}

/** 열린 탭이 없는 프로젝트: 폴더 추가 · 터미널 추가 두 가지만 (AI는 터미널에서 원하는 것을 켠다) */
function StartChoices({ projectId, projectName }: { projectId: string; projectName: string }) {
  useLanguage()
  const run = useWorkspace((state) => state.run)
  const pickFolder = useWorkspace((state) => state.pickFolder)
  return (
    <div className="empty">
      <h1 className="empty__title">{projectName}</h1>
      <p className="empty__text">{t('무엇을 열까요?')}</p>
      <div className="choices">
        <button type="button" className="choice choice--folder" onClick={() => void pickFolder()}>
          <span className="choice__title">{t('폴더 추가')}</span>
          <span className="choice__desc">{t('다른 프로젝트 폴더를 목록에 더해요')}</span>
        </button>
        <button type="button" className="choice choice--shell" onClick={() => void run({ type: 'createTab', projectId, kind: 'shell' })}>
          <span className="choice__title">{t('터미널 추가')}</span>
          <span className="choice__desc">{t('열고 claude 나 codex 를 입력하면 AI가 켜져요')}</span>
        </button>
      </div>
    </div>
  )
}

function ActiveTerminal({ tabId, canShowChat }: { tabId: string; canShowChat: boolean }) {
  useLanguage()
  const session = existingSession(tabId)
  const { status, message } = useSessionSnapshot(session)
  const setChatView = useChat((state) => state.setView)
  const setOrchPanelOpen = useUi((state) => state.setOrchPanelOpen)
  const tab = useWorkspace((state) => state.workspace?.tabs.find((candidate) => candidate.id === tabId))
  const isStopped = status === 'exited' || status === 'error'
  if (!session) return null
  return (
    <div className="terminal-area">
      <TerminalPane session={session} />
      {/* AI가 오래 일하고 끝나면 맨 위에 "끝난 일" 카드 (터미널 크기는 그대로, 위에 겹쳐 보인다) */}
      {tab && <WorkCard key={tab.id} session={session} tab={tab} />}
      <TerminalFind session={session} />
      {canShowChat && (
        // 오른쪽 Orchestrator 입력 영역과 같은 [대화 | Terminal] 단추 (지금은 Terminal 쪽이 켜짐)
        <div className="terminal-area__switch">
          <ViewSwitch
            view="terminal"
            onChat={() => {
              // 같은 대화를 쓰는 터미널의 Claude를 끄고 채팅으로 이어 간다.
              session.stop()
              setChatView(tabId, 'chat')
              setOrchPanelOpen(true)
            }}
          />
        </div>
      )}
      {isStopped && (
        <div className="terminal-area__stopped" role="status">
          <span>{status === 'error' ? (message ?? t('터미널을 시작하지 못했어요.')) : t('터미널이 끝났어요.')}</span>
          <button type="button" onClick={() => session.restart()}>
            {t('다시 시작')}
          </button>
        </div>
      )}
    </div>
  )
}
