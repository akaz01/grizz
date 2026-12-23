import { useEffect, useRef, useState } from 'react'
import { CHAT_MODELS, chatModelLabel } from '../../../shared/chat'
import { AGENT_LABEL, type AgentKind } from '../../../shared/settings'
import type { TerminalSession } from '../terminal/terminalSession'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

const storageKey = (tabId: string): string => `multiterm.model.${tabId}`

interface ModelChipProps {
  tabId: string
  kind: AgentKind
  session: TerminalSession
}

/**
 * 지휘 탭을 볼 때 입력창 오른쪽 끝의 작은 "모델 ▾".
 * Claude는 고른 모델로 `/model <이름>` 을 보내고, 다른 AI는 그 AI의 모델 고르기 화면(`/model`)을 연다.
 * 지휘자가 일하는 중에는 보내지 않는다. (하던 일 중간에 끼어들지 않게)
 */
export function ModelChip({ tabId, kind, session }: ModelChipProps) {
  useLanguage()
  const [isOpen, setOpen] = useState(false)
  // App이 탭마다 key로 새로 그리므로, 처음에 그 탭에 저장된 모델을 읽으면 된다.
  const [chosen, setChosen] = useState(() => localStorage.getItem(storageKey(tabId)) ?? 'default')
  const [hint, setHint] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!isOpen) return
    const onMouseDown = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onMouseDown)
    return () => window.removeEventListener('mousedown', onMouseDown)
  }, [isOpen])

  /** 지휘자가 쉬고 있을 때만 보낸다. */
  function sendWhenIdle(command: string): boolean {
    const snapshot = session.getSnapshot()
    if (snapshot.status !== 'running' || snapshot.activity !== 'quiet' || snapshot.isAwaitingApproval) {
      setHint(t('지휘자가 일하는 중이에요. 끝난 뒤에 바꿔 주세요.'))
      window.setTimeout(() => setHint(null), 3000)
      return false
    }
    session.submitText(command)
    return true
  }

  function choose(value: string): void {
    setOpen(false)
    if (!sendWhenIdle(`/model ${value}`)) return
    localStorage.setItem(storageKey(tabId), value)
    setChosen(value)
  }

  const chosenLabel = chatModelLabel(chosen)

  return (
    <div className="modelchip" ref={rootRef}>
      {hint && <span className="modelchip__hint">{hint}</span>}
      <button
        type="button"
        className="modelchip__button"
        aria-haspopup={kind === 'claude' ? 'menu' : undefined}
        aria-expanded={kind === 'claude' ? isOpen : undefined}
        title={kind === 'claude' ? t('지휘자(Claude)의 모델 바꾸기') : t('지휘자({0})의 모델 고르기 화면 열기', AGENT_LABEL[kind])}
        onClick={() => (kind === 'claude' ? setOpen((open) => !open) : void sendWhenIdle('/model'))}
      >
        {t('모델')}{kind === 'claude' ? `: ${chosenLabel}` : ''} ▾
      </button>
      {isOpen && (
        <ul className="modelchip__menu" role="menu" aria-label={t('모델 고르기')}>
          {CHAT_MODELS.map((model) => (
            <li key={model.value}>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={model.value === chosen}
                className={`modelchip__item${model.value === chosen ? ' modelchip__item--on' : ''}`}
                onClick={() => choose(model.value)}
              >
                {chatModelLabel(model.value)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
