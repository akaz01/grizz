// Orchestrator의 요청을 어디까지 묻지 않고 수락할지 고르는 작은 단추. (대화 입력칸의 모델 옆, 터미널로 볼 때는 아래 입력칸의 모델 옆)
import { useEffect, useRef, useState } from 'react'
import { AUTO_ACCEPT_MODES, type AutoAcceptMode } from '../../../shared/autoAccept'
import type { TerminalTab } from '../../../shared/workspace'
import { useSettings } from '../state/settingsStore'
import { useWorkspace } from '../state/workspaceStore'
import type { TerminalSession } from '../terminal/terminalSession'
import { useSessionSnapshot } from '../terminal/useSessionSnapshot'
import { AcceptAllDialog } from './AcceptAllDialog'
import { CheckIcon, ChevronIcon, ShieldIcon } from './icons'
import { IS_AUTO_ACCEPT_READY } from '../../../shared/platform'
import { t, type TextKey } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

const MODE_TEXT: Record<AutoAcceptMode, { name: TextKey; hint: TextKey }> = {
  ask: { name: '매번 묻기', hint: '하나하나 물어봐요' },
  auto: { name: '자동 수락', hint: '시험·빌드·읽기·파일 고치기는 바로 하고, 나머지는 물어봐요. 시험과 빌드를 돌리면 AI가 고친 코드도 함께 실행돼요' },
  all: { name: '모두 자동 수락', hint: '아무것도 묻지 않아요. 지우기·올리기도 바로 해요' }
}

/** 지금 도는 셸이 켜질 때의 값 (켠 뒤에 바꾼 탭만). startCount가 다르면 그 뒤에 다시 켠 것이라 지난 이야기다 */
const launchedModes = new Map<string, { startCount: number; mode: AutoAcceptMode }>()

/** 고른 값이 아직 도는 셸에 적용되지 않았는지. (단추에는 "매번 묻기"인데 실제로는 모두 수락하는 일이 숨지 않게) */
function isPending(session: TerminalSession | undefined, isRunning: boolean, chosen: AutoAcceptMode): boolean {
  const launched = session && launchedModes.get(session.tabId)
  return isRunning && !!launched && launched.startCount === session.startCount && launched.mode !== chosen
}

interface AutoAcceptChipProps {
  tab: Pick<TerminalTab, 'id' | 'kind' | 'autoAccept' | 'acceptBefore' | 'isAcceptKept'>
  /** 켤 때 정해지는 곳(터미널로 보는 Claude·Gemini)이면 그 터미널: 껐다 켜야 바뀐다고 알린다 */
  fixedAtStart?: TerminalSession
}

export function AutoAcceptChip({ tab, fixedAtStart }: AutoAcceptChipProps) {
  useLanguage()
  const { status } = useSessionSnapshot(fixedAtStart)
  const run = useWorkspace((state) => state.run)
  const [isOpen, setOpen] = useState(false)
  const [isAsking, setAsking] = useState(false)
  const hasSeenAcceptAll = useSettings((state) => state.settings.hasSeenAcceptAll)
  const updateSettings = useSettings((state) => state.update)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const chosen = tab.autoAccept ?? 'ask'

  useEffect(() => {
    if (!isOpen) return
    const onMouseDown = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.stopPropagation() // 목록만 닫는다 (뒤에 열린 파일 보기는 그대로)
      setOpen(false)
    }
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [isOpen])

  function choose(mode: AutoAcceptMode): void {
    setOpen(false)
    if (mode === chosen) return
    if (mode === 'all' && !hasSeenAcceptAll) {
      buttonRef.current?.focus() // 안내 창을 닫으면 이 단추로 돌아온다 (목록은 사라진다)
      setAsking(true)
    } else apply(mode)
  }

  function apply(mode: AutoAcceptMode, isKept?: boolean): void {
    // 이 셸이 켜질 때의 값은 처음 바꿀 때 한 번만 적는다. (여러 번 바꿔도 처음 값과 견준다)
    if (fixedAtStart && launchedModes.get(tab.id)?.startCount !== fixedAtStart.startCount) {
      launchedModes.set(tab.id, { startCount: fixedAtStart.startCount, mode: chosen })
    }
    void run({ type: 'setAutoAccept', tabId: tab.id, mode, ...(isKept === undefined ? {} : { isKept }) })
  }

  const isWaiting = isPending(fixedAtStart, status === 'running' || status === 'starting', chosen)
  const name = isWaiting ? t('{0} · 다시 켜면 적용', t(MODE_TEXT[chosen].name)) : t(MODE_TEXT[chosen].name)
  return (
    <div className="acceptpick" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`acceptpick__button acceptpick__button--${chosen}`}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={t('허락: {0}', name)}
        title={t('Orchestrator의 요청을 어디까지 묻지 않고 수락할지 골라요')}
        onClick={() => setOpen((open) => !open)}
      >
        <ShieldIcon size={13} />
        <span className="acceptpick__name">{name}</span>
        <ChevronIcon size={12} className="modelpick__chev" />
      </button>
      {isOpen && (
        <div className="acceptpick__menu" role="menu" aria-label={t('허락 방식 고르기')}>
          {(IS_AUTO_ACCEPT_READY ? AUTO_ACCEPT_MODES : AUTO_ACCEPT_MODES.filter((mode) => mode === 'ask')).map((mode) => (
            <button
              key={mode}
              type="button"
              role="menuitemradio"
              aria-checked={mode === chosen}
              className={`acceptpick__item${mode === chosen ? ' acceptpick__item--on' : ''}`}
              onClick={() => choose(mode)}
            >
              <span className="acceptpick__item-name">
                {t(MODE_TEXT[mode].name)}
                {mode === 'auto' && <em>{t('추천')}</em>}
              </span>
              <span className="acceptpick__item-hint">{t(MODE_TEXT[mode].hint)}</span>
              {mode === chosen && <CheckIcon size={14} className="acceptpick__check" />}
            </button>
          ))}
          {chosen === 'all' && (
            <label className="acceptpick__keep">
              {/* 이 칸이 생기기 전에 고른 것(acceptBefore 없음)은 유지되고 있다 */}
              <input type="checkbox" checked={tab.isAcceptKept ?? !tab.acceptBefore} onChange={(event) => apply('all', event.target.checked)} />
              {t('앱을 다시 켜도 유지')}
            </label>
          )}
          <div className="acceptpick__foot">
            {!IS_AUTO_ACCEPT_READY && <div>{t('맥에서는 아직 매번 물어봐요. 안전 확인이 준비되면 열려요.')}</div>}
            {tab.kind === 'agy' && <div>{t('Gemini(agy)에서는 대화 중에 바뀐 스크립트도 묻지 않고 실행해요.')}</div>}
            {fixedAtStart ? t('터미널로 볼 때는 Orchestrator를 껐다 켜면 바뀌어요.') : t('Workers가 묻는 것은 그대로예요.')}
          </div>
        </div>
      )}
      {isAsking && (
        <AcceptAllDialog
          before={MODE_TEXT[chosen].name}
          onClose={() => setAsking(false)}
          onAccept={(isKept) => {
            setAsking(false)
            void updateSettings({ hasSeenAcceptAll: true })
            apply('all', isKept)
          }}
        />
      )}
    </div>
  )
}
