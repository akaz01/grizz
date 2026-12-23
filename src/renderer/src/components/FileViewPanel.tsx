// 전문가형 "바뀐 줄 보기": 한 파일을 읽기 전용으로. 마지막 커밋과 비교해 더한 줄은 초록, 뺀 줄은 빨강.
import { useEffect, useState } from 'react'
import type { FileView } from '../../../shared/ipc'
import { isShortcutFile } from '../../../shared/unsafeText'
import { contentRows, parseDiff } from '../state/fileViewModel'
import { insertIntoInputBar } from '../state/inputBridge'
import { useUi } from '../state/uiStore'
import { useDialogKeys } from './useDialogKeys'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

type Loaded = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; view: FileView }

export function FileViewPanel({ projectId, path }: { projectId: string; path: string }) {
  useLanguage()
  const closeFileView = useUi((state) => state.closeFileView)
  const panelRef = useDialogKeys<HTMLElement>(closeFileView, false)
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' })
  const [mode, setMode] = useState<'diff' | 'full'>('diff')

  useEffect(() => {
    // 파일이 바뀌면 App이 key로 새로 그리므로, 처음 상태가 이미 "읽는 중 · 바뀐 부분만"이다.
    let isAlive = true
    window.multiterm.files
      .view(projectId, path)
      .then((result) => {
        if (isAlive) setLoaded(result.ok ? { kind: 'ready', view: result.data } : { kind: 'error', message: result.error })
      })
      .catch(() => {
        if (isAlive) setLoaded({ kind: 'error', message: t('파일을 읽지 못했어요.') })
      })
    return () => {
      isAlive = false
    }
  }, [projectId, path])

  const slash = path.lastIndexOf('/')
  const view = loaded.kind === 'ready' ? loaded.view : null
  const hasBoth = !!view?.diff && view.content !== null
  const parsed = !view
    ? null
    : view.diff && (mode === 'diff' || view.content === null)
      ? parseDiff(view.diff)
      : view.content !== null
        ? contentRows(view.content, view.isNew)
        : null

  return (
    <section ref={panelRef} tabIndex={-1} className="fileview" aria-label={t('{0} 바뀐 줄 보기', path)}>
      <header className="fileview__head">
        <span className="fileview__path">
          <span className="fileview__dir">{slash >= 0 ? path.slice(0, slash + 1) : ''}</span>
          {path.slice(slash + 1)}
        </span>
        {parsed && (parsed.added > 0 || parsed.removed > 0) && (
          <span className="fileview__count">
            <span className="fileview__add">+{parsed.added}</span> <span className="fileview__del">−{parsed.removed}</span>
          </span>
        )}
        {hasBoth && (
          <span className="fileview__seg" role="group" aria-label={t('보는 방식')}>
            <button type="button" aria-pressed={mode === 'diff'} onClick={() => setMode('diff')}>
              {t('바뀐 부분만')}
            </button>
            <button type="button" aria-pressed={mode === 'full'} onClick={() => setMode('full')}>
              {t('파일 전체')}
            </button>
          </span>
        )}
        <span className="fileview__spacer" />
        <button type="button" className="fileview__btn fileview__btn--main" title={t('아래 입력칸에 이 파일 경로를 넣어요')} onClick={() => insertIntoInputBar(path)}>
          {t('@ AI에게 이 파일 말하기')}
        </button>
        <button
          type="button"
          className="fileview__btn"
          disabled={isShortcutFile(path)}
          title={isShortcutFile(path) ? t('바로가기 파일은 안전을 위해 탐색기로 열지 않아요') : t('탐색기에서 이 파일을 골라 보여 줘요 (실행하지 않아요)')}
          onClick={() => window.multiterm.files.reveal(projectId, path)}
        >
          {t('폴더에서 보기')}
        </button>
        <button type="button" className="fileview__btn" aria-label={t('닫기')} title={t('닫기 (Esc)')} onClick={closeFileView}>
          ✕
        </button>
      </header>
      <div className="fileview__body">
        {loaded.kind === 'loading' && <p className="fileview__note">{t('읽는 중…')}</p>}
        {loaded.kind === 'error' && <p className="fileview__note">{loaded.message}</p>}
        {view?.isBinary && <p className="fileview__note">{t('글자로 볼 수 없는 파일이에요. [폴더에서 보기]로 열어 보세요.')}</p>}
        {view?.isTooLarge && !view.diff && <p className="fileview__note">{t('파일이 너무 커서 여기서는 보여 주지 않아요. [폴더에서 보기]로 열어 보세요.')}</p>}
        {view && !view.diff && !view.isNew && view.content !== null && (
          <p className="fileview__note">{t('마지막 저장(커밋)과 다른 곳이 없거나, git을 쓰지 않는 폴더예요. 파일 내용을 보여 드려요.')}</p>
        )}
        {view?.isDeleted && <p className="fileview__note">{t('지워진 파일이에요.')}</p>}
        {parsed && (
          <div className="fileview__code" role="table" aria-label={t('파일 줄')}>
            {parsed.rows.map((row, index) => (
              <div key={index} className={`fileview__row fileview__row--${row.kind}`} role="row">
                <span className="fileview__no" aria-hidden="true">
                  {row.oldNo ?? ''}
                </span>
                <span className="fileview__no" aria-hidden="true">
                  {row.newNo ?? ''}
                </span>
                <span className="fileview__sign" aria-hidden="true">
                  {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : row.kind === 'hunk' ? '⋯' : ''}
                </span>
                <span className="fileview__text">{row.text}</span>
              </div>
            ))}
            {parsed.isTruncated && <p className="fileview__note">{t('너무 길어서 앞부분만 보여 드려요.')}</p>}
          </div>
        )}
      </div>
    </section>
  )
}
