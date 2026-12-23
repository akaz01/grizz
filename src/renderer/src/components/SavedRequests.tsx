// 입력칸 옆의 작은 책갈피 단추: 자주 쓰는 부탁을 골라 넣고, 지금 쓴 글을 저장한다. (목록은 열었을 때만 그린다)
import { useEffect, useRef, useState } from 'react'
import { isSaved } from '../../../shared/savedRequests'
import { titleOf } from '../state/savedRequests'
import { useSettings } from '../state/settingsStore'
import { BookmarkIcon } from './icons'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/** "지울까요?"가 뜬 바로 뒤의 누름은 더블클릭으로 보고 넘긴다. */
const DOUBLE_CLICK_GUARD_MS = 300

interface SavedRequestsProps {
  /** 입력칸에 지금 쓴 글 */
  draft: string
  isDisabled: boolean
  /** 고른 부탁을 입력칸에 넣는다. (보내지는 않는다) */
  onPick: (request: string) => void
}

export function SavedRequests({ draft, isDisabled, onPick }: SavedRequestsProps) {
  useLanguage()
  const [isOpen, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<HTMLButtonElement>(null)
  // 열어 둔 사이 터미널이나 Orchestrator가 꺼지면 닫는다. (안 보이는 목록이 Esc를 가로채지 않게)
  if (isDisabled && isOpen) setOpen(false)

  useEffect(() => {
    if (!isOpen) return
    // 바깥을 누르거나, 단축키로 연 다른 창(설정·파일 찾기)으로 초점이 가면 닫는다.
    const closeIfOutside = (event: Event): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    // 먼저 받아서 멈춘다. (Esc가 터미널 속 AI에게 가면 하던 일이 멈출 수 있다)
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopImmediatePropagation()
      setOpen(false)
      openerRef.current?.focus()
    }
    window.addEventListener('mousedown', closeIfOutside, true)
    document.addEventListener('focusin', closeIfOutside)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', closeIfOutside, true)
      document.removeEventListener('focusin', closeIfOutside)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [isOpen])

  return (
    <div className="saved" ref={rootRef}>
      <button
        ref={openerRef}
        type="button"
        className="saved__opener"
        aria-label={t('자주 쓰는 부탁')}
        aria-expanded={isOpen}
        title={t('자주 쓰는 부탁: 골라서 입력칸에 넣거나, 지금 쓴 글을 저장해요')}
        disabled={isDisabled}
        onClick={() => setOpen((open) => !open)}
      >
        <BookmarkIcon size={14} />
      </button>
      {isOpen && (
        <SavedList
          draft={draft}
          onPick={(request) => {
            setOpen(false)
            onPick(request)
          }}
        />
      )}
    </div>
  )
}

function SavedList({ draft, onPick }: Pick<SavedRequestsProps, 'draft' | 'onPick'>) {
  useLanguage()
  const list = useSettings((state) => state.settings.savedRequests)
  const loadError = useSettings((state) => state.error)
  const changeRequest = useSettings((state) => state.changeRequest)
  const [problem, setProblem] = useState<string | null>(null)
  /** 지우기를 한 번 누른 부탁 (잘못 눌러 지우지 않게 두 번 눌러야 지운다) */
  const [deleting, setDeleting] = useState<{ request: string; at: number } | null>(null)

  async function change(action: 'save' | 'remove', request: string): Promise<void> {
    setProblem(await changeRequest(action, request))
  }

  function remove(request: string, at: number): void {
    if (deleting?.request !== request) {
      setDeleting({ request, at })
      return
    }
    if (at - deleting.at < DOUBLE_CLICK_GUARD_MS) return
    setDeleting(null)
    void change('remove', request)
  }

  const hasDraft = draft.trim() !== ''
  const isAlreadySaved = isSaved(list, draft)
  const message = problem ?? loadError
  return (
    <div className="saved__list" role="group" aria-label={t('자주 쓰는 부탁')}>
      {list.length === 0 && <p className="saved__empty">{t('자주 하는 부탁을 입력칸에 쓰고 저장해 두세요. 예) 테스트하고 커밋해 줘')}</p>}
      {list.length > 0 && (
        <ul className="saved__items">
          {list.map((request) => {
            const { line, more } = titleOf(request)
            const isDeleting = deleting?.request === request
            return (
              <li key={request} className="saved__item">
                <button type="button" className="saved__pick" title={request} onClick={() => onPick(request)}>
                  <span className="saved__line">{line}</span>
                  {more > 0 && <span className="saved__more">{t('+{0}줄', more)}</span>}
                </button>
                <button
                  type="button"
                  className={`saved__delete${isDeleting ? ' saved__delete--sure' : ''}`}
                  aria-label={`${isDeleting ? t('정말 지우기') : t('지우기')}: ${line}`}
                  title={isDeleting ? t('한 번 더 누르면 지워요') : t('지우기')}
                  onClick={(event) => remove(request, event.timeStamp)}
                >
                  {isDeleting ? t('지울까요?') : '×'}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <button type="button" className="saved__save" disabled={!hasDraft || isAlreadySaved} onClick={() => void change('save', draft)}>
        {hasDraft && isAlreadySaved ? t('저장되어 있어요') : t('지금 쓴 글 저장')}
      </button>
      {message && (
        <p className="saved__problem" role="alert">
          {message}
        </p>
      )}
    </div>
  )
}
