import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useUi } from '../state/uiStore'
import { findLabel, NOTHING_FOUND, type TerminalSearch } from '../terminal/terminalSearch'
import type { TerminalSession } from '../terminal/terminalSession'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/** 단추를 눌러도 초점은 입력칸에 둔다. (이어서 Enter·Esc를 쓸 수 있게) */
const keepFocus = (event: MouseEvent): void => event.preventDefault()

interface TerminalFindProps {
  session: TerminalSession
}

/** 터미널에서 글자 찾기 (Ctrl+Shift+F): 이 터미널에서 열었을 때만 오른쪽 위에 겹쳐 뜬다. (터미널 크기는 그대로) */
export function TerminalFind({ session }: TerminalFindProps) {
  const isOpen = useUi((state) => state.findTabId === session.tabId)
  return isOpen ? <FindBar key={session.tabId} session={session} /> : null
}

function FindBar({ session }: TerminalFindProps) {
  useLanguage()
  const closeFind = useUi((state) => state.closeFind)
  const [query, setQuery] = useState('')
  const [result, setResult] = useState(NOTHING_FOUND)
  const searchRef = useRef<TerminalSearch | null>(null)

  useEffect(() => {
    const search = session.openSearch(setResult)
    searchRef.current = search
    return () => {
      searchRef.current = null
      search.close()
    }
  }, [session])

  function change(next: string): void {
    setQuery(next)
    searchRef.current?.find(next)
  }

  function move(direction: 'older' | 'newer'): void {
    searchRef.current?.move(query, direction)
  }

  function close(): void {
    closeFind()
    session.focus()
  }

  // 한글 조합 중의 Enter·Esc는 글자를 확정하거나 지우는 키다.
  function handleEnter(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    move(event.shiftKey ? 'newer' : 'older')
  }

  function handleEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation() // 뒤에 열린 다른 창까지 함께 닫히지 않게
    close()
  }

  const isMissing = query !== '' && result.count === 0
  return (
    // Esc는 입력칸에서도 단추에서도 듣는다.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div className="term-find" role="search" aria-label={t('터미널에서 찾기')} onKeyDown={handleEscape}>
      <input
        className="term-find__input"
        aria-label={t('찾을 글')}
        placeholder={t('터미널에서 찾기')}
        value={query}
        autoFocus
        spellCheck={false}
        onChange={(event) => change(event.target.value)}
        onKeyDown={handleEnter}
      />
      <span className={`term-find__count${isMissing ? ' term-find__count--none' : ''}`} role="status">
        {findLabel(query, result)}
      </span>
      <button type="button" className="term-find__btn" title={t('위로 (Enter)')} aria-label={t('위로 찾기')} disabled={result.count === 0} onMouseDown={keepFocus} onClick={() => move('older')}>
        ↑
      </button>
      <button type="button" className="term-find__btn" title={t('아래로 (Shift+Enter)')} aria-label={t('아래로 찾기')} disabled={result.count === 0} onMouseDown={keepFocus} onClick={() => move('newer')}>
        ↓
      </button>
      <button type="button" className="term-find__btn" title={t('닫기 (Esc)')} aria-label={t('찾기 닫기')} onMouseDown={keepFocus} onClick={close}>
        ×
      </button>
    </div>
  )
}
