import { keysOf } from '../shortcuts/macKeys'
// 전문가형 파일 찾기 (Ctrl+Shift+P): 이름 몇 글자로 프로젝트 파일을 찾아 보거나, 아래 입력칸에 @경로를 넣는다.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { previewKindOf } from '../../../shared/previewKind'
import { filterFiles } from '../state/fileViewModel'
import { insertIntoInputBar } from '../state/inputBridge'
import { useUi } from '../state/uiStore'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

export function FileFinder({ projectId }: { projectId: string }) {
  useLanguage()
  const setFinderOpen = useUi((state) => state.setFinderOpen)
  const openFileView = useUi((state) => state.openFileView)
  const [files, setFiles] = useState<string[] | null>(null)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)
  const close = (): void => setFinderOpen(false)

  useEffect(() => {
    let isAlive = true
    window.multiterm.files
      .list(projectId)
      .then((list) => {
        if (isAlive) setFiles(list)
      })
      .catch(() => {
        if (isAlive) setFiles([])
      })
    return () => {
      isAlive = false
    }
  }, [projectId])

  const results = useMemo(() => (files ? filterFiles(files, query) : []), [files, query])
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const view = (path: string): void => {
    openFileView(projectId, path, previewKindOf(path) === 'text' ? 'diff' : 'preview')
    close()
  }
  const mention = (path: string): void => {
    insertIntoInputBar(path)
    close()
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Escape') {
      event.stopPropagation() // 뒤에 열린 파일 보기까지 닫히지 않게
      return close()
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setSelected((current) => (results.length === 0 ? 0 : (current + step + results.length) % results.length))
      return
    }
    if (event.key === 'Enter' && results[selected]) {
      event.preventDefault()
      if (event.altKey) mention(results[selected])
      else view(results[selected])
    }
  }

  return (
    <div className="finder" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <div className="finder__panel" role="dialog" aria-label={t('파일 찾기')}>
        <input
          className="finder__input"
          aria-label={t('파일 이름으로 찾기')}
          placeholder={t('파일 이름으로 찾기')}
          value={query}
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="finder-list"
          aria-activedescendant={results[selected] ? `finder-${selected}` : undefined}
          onChange={(event) => {
            setQuery(event.target.value)
            setSelected(0)
          }}
          onKeyDown={handleKey}
        />
        <ul className="finder__list" id="finder-list" role="listbox" ref={listRef}>
          {files === null && <li className="finder__note">{t('파일 목록을 읽는 중…')}</li>}
          {files !== null && results.length === 0 && <li className="finder__note">{t('맞는 파일이 없어요.')}</li>}
          {results.map((path, index) => {
            const slash = path.lastIndexOf('/')
            return (
              <li
                key={path}
                id={`finder-${index}`}
                role="option"
                aria-selected={index === selected}
                className={`finder__item${index === selected ? ' finder__item--on' : ''}`}
                onMouseEnter={() => setSelected(index)}
                onMouseDown={(event) => {
                  event.preventDefault()
                  if (event.altKey) mention(path)
                  else view(path)
                }}
              >
                <span className="finder__name">{path.slice(slash + 1)}</span>
                <span className="finder__dir">{slash >= 0 ? path.slice(0, slash) : ''}</span>
              </li>
            )
          })}
        </ul>
        <div className="finder__foot">
          <span>
            <kbd>Enter</kbd>{' '}{t('바뀐 줄 보기')}
          </span>
          <span>
            <kbd>{keysOf('Alt+Enter')}</kbd>{' '}{t('AI에게 말하기 (@경로)')}
          </span>
          <span>
            <kbd>Esc</kbd>{' '}{t('닫기')}
          </span>
        </div>
      </div>
    </div>
  )
}
