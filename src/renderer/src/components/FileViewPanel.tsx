// 파일 보기: 한 파일을 읽기 전용으로. 마지막 커밋과 비교해 더한 줄은 초록, 뺀 줄은 빨강.
import { IS_MAC } from '../../../shared/platform'
import { createContext, lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { FileView } from '../../../shared/ipc'
import { canOpenOutside, hasSource, previewKindOf } from '../../../shared/previewKind'
import { isShortcutFile } from '../../../shared/unsafeText'
import { contentRows, fullRows, parseDiff } from '../state/fileViewModel'
import { insertIntoInputBar } from '../state/inputBridge'
import { useTouched } from '../state/useTouched'
import { useUi, type FileViewMode } from '../state/uiStore'
import { useDialogKeys } from './useDialogKeys'
import { FolderIcon } from './icons'
import { PreviewNote } from './preview/PreviewNote'
import { t, type TextKey } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

const PreviewBody = lazy(() => import('./preview/PreviewBody'))

type Loaded = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; view: FileView }

/** 파일이 바뀌어 보기를 새로 그려도 이어 갈 것들. 파일 보기를 닫으면 사라진다 */
export interface ViewMemoryState {
  /** 엑셀에서 고른 시트 */
  sheet?: number
  /** 그 시트에서 그려 둔 줄 수 */
  sheetRows?: number
}
export interface ViewMemoryStore {
  read(): ViewMemoryState
  keep(change: ViewMemoryState): void
}
function createViewMemory(): ViewMemoryStore {
  let kept: ViewMemoryState = {}
  return { read: () => kept, keep: (change) => void (kept = { ...kept, ...change }) }
}
export const ViewMemory = createContext<ViewMemoryStore>(createViewMemory())

/** 닫았는데 초점이 돌아갈 곳이 없을 때 초점을 둘 곳 (보이는 터미널 → 입력칸 → 파일 목록) */
const FOCUS_FALLBACKS = ['.terminal-pane .xterm-helper-textarea', '.input-bar__field', '.composer__field', 'button.filetree__row--on', 'button.filetree__row']

function focusSomewhere(): void {
  if (document.activeElement && document.activeElement !== document.body) return
  for (const selector of FOCUS_FALLBACKS) {
    const target = [...document.querySelectorAll<HTMLElement>(selector)].find((item) => item.checkVisibility({ visibilityProperty: true }) && !item.matches(':disabled'))
    if (target) return target.focus()
  }
}

/** 문서를 넘기는 칸들 (종류마다 다르다) */
const SCROLLERS = '.md-scroll, .pages, .slides, .docx-host, .sheet-view__scroll'
/** 새 내용이 그려지기를 기다리는 최대 시간 */
const KEEP_PLACE_MS = 4000

/** 새 내용으로 바뀐 뒤 보던 자리로 돌려놓는다. (그 전에 사용자가 직접 넘기면 그대로 둔다) */
function keepPlace(body: HTMLElement | null): void {
  const old = body?.querySelector<HTMLElement>(SCROLLERS)
  if (!body || !old || (old.scrollTop === 0 && old.scrollLeft === 0)) return
  const { scrollTop, scrollLeft } = old
  const until = performance.now() + KEEP_PLACE_MS
  const restore = (): void => {
    const next = body.querySelector<HTMLElement>(SCROLLERS)
    if (next && next !== old && next.scrollHeight > next.clientHeight) {
      if (next.scrollTop === 0) next.scrollTo(scrollLeft, scrollTop)
      return
    }
    if (performance.now() < until && body.isConnected) requestAnimationFrame(restore)
  }
  requestAnimationFrame(restore)
}

interface FileViewPanelProps {
  projectId: string
  path: string
  /** 바뀐 부분만(끝난 일·파일 찾기에서) 또는 종류에 맞는 보기([파일] 목록에서) */
  initialMode: FileViewMode
}

/** 폴더 단추의 설명 */
function revealHint(path: string): string {
  if (IS_MAC) return isShortcutFile(path) ? t('바로가기 파일은 안전을 위해 Finder로 열지 않아요') : t('Finder에서 이 파일을 골라 보여 줘요 (실행하지 않아요)')
  return isShortcutFile(path) ? t('바로가기 파일은 안전을 위해 탐색기로 열지 않아요') : t('탐색기에서 이 파일을 골라 보여 줘요 (실행하지 않아요)')
}

export function FileViewPanel({ projectId, path, initialMode }: FileViewPanelProps) {
  useLanguage()
  const closeFileView = useUi((state) => state.closeFileView)
  const panelRef = useDialogKeys<HTMLElement>(closeFileView, false)
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' })
  const kind = previewKindOf(path)
  const isText = kind === 'text' || hasSource(kind, path)
  // 글자로 볼 수 없는 종류는 늘 보기로, 보기가 따로 없는 글 파일은 전체로 연다.
  const [mode, setMode] = useState<FileViewMode>(!isText ? 'preview' : kind === 'text' && initialMode === 'preview' ? 'full' : initialMode)
  const [isLive, setLive] = useState(false)
  /** 보고 있는 파일이 바뀐 횟수 (바뀌면 다시 읽는다) */
  const [version, setVersion] = useState(0)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [memory] = useState(createViewMemory)
  useTouched(projectId, (paths) => {
    // 웹 페이지는 옆의 그림·모양·스크립트가 바뀌어도 달라진다. 마크다운은 그림만 쓴다 (코드가 바뀔 때마다 다시 읽으면 깜빡이고 긁어 둔 글이 풀린다)
    const usesOther = (other: string): boolean => previewKindOf(other) === 'image' || (kind === 'html' && /\.(css|js|mjs|json)$/i.test(other))
    const isTouched = paths === null || paths.includes(path) || ((kind === 'html' || kind === 'markdown') && paths.some(usesOther))
    if (!isTouched) return
    keepPlace(bodyRef.current)
    setVersion((count) => count + 1)
  })
  const [note, setNote] = useState('')
  /** 원래 프로그램으로 열지 못한 까닭 */
  const [problem, setProblem] = useState('')

  useEffect(() => {
    // 파일이 바뀌면 App이 key로 새로 그리므로, 처음 상태가 이미 "읽는 중"이다.
    if (!isText) return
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
  }, [projectId, path, isText, version])

  // 파일 찾기로 열었으면 닫을 때 초점이 돌아갈 곳(찾기 칸)이 이미 없다: 화면 밖(body)에 두지 않는다
  useEffect(() => () => void requestAnimationFrame(focusSomewhere), [])

  async function openOutside(): Promise<void> {
    const result = await window.multiterm.files.open(projectId, path)
    setProblem(result.ok ? '' : result.error)
  }

  const slash = path.lastIndexOf('/')
  const view = loaded.kind === 'ready' ? loaded.view : null
  // 고를 수 있는 모습들 (하나뿐이면 단추를 보이지 않는다)
  const modes: [FileViewMode, TextKey][] = [
    ...(kind === 'text' ? [] : [['preview', '보기'] as [FileViewMode, TextKey]]),
    ...(view?.diff ? [['diff', '바뀐 부분만'] as [FileViewMode, TextKey]] : []),
    ...(isText && (view?.content ?? null) !== null ? [['full', kind === 'text' ? '파일 전체' : '원본'] as [FileViewMode, TextKey]] : [])
  ]
  const isPreview = mode === 'preview'
  const parsed = !view
    ? null
    : view.diff && (mode === 'diff' || view.content === null)
      ? parseDiff(view.diff)
      : view.content !== null
        ? view.diff
          ? fullRows(view.content, view.diff)
          : contentRows(view.content, view.isNew)
        : null

  return (
    <section ref={panelRef} tabIndex={-1} className="fileview" aria-label={t('{0} 바뀐 줄 보기', path)}>
      <header className="fileview__head">
        <span className="fileview__path">
          <span className="fileview__dir">{slash >= 0 ? path.slice(0, slash + 1) : ''}</span>
          <span className="fileview__name">{path.slice(slash + 1)}</span>
        </span>
        {!isPreview && parsed && (parsed.added > 0 || parsed.removed > 0) && (
          <span className="fileview__count">
            <span className="fileview__add">+{parsed.added}</span> <span className="fileview__del">−{parsed.removed}</span>
          </span>
        )}
        {modes.length > 1 && (
          <span className="fileview__seg" role="group" aria-label={t('보는 방식')}>
            {modes.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}>
                {t(label)}
              </button>
            ))}
          </span>
        )}
        {isPreview && kind === 'html' && (
          // 좁으면 설명 글부터 줄고, [켜기]는 늘 보인다
          <span className="fileview__live">
            <span className="fileview__note-inline">{isLive ? t('스크립트·인터넷 켜짐') : t('스크립트·인터넷 꺼짐')}</span>
            <button type="button" className="fileview__link" title={t('이 파일에만 적용돼요. 켜면 인터넷과 옆의 그림·스크립트 파일을 쓸 수 있어요. Grizz는 건드리지 못해요.')} onClick={() => setLive(!isLive)}>
              {isLive ? t('끄기') : t('켜기')}
            </button>
          </span>
        )}
        {isPreview && note && <span className="fileview__note-inline">{note}</span>}
        {problem && (
          <span className="fileview__note-inline fileview__note-inline--problem" role="alert">
            {problem}
          </span>
        )}
        <span className="fileview__spacer" />
        {/* 좁으면 글 대신 짧은 표시만 남긴다 (CSS): 파일 이름과 닫기가 밀려나지 않게 */}
        <button type="button" className="fileview__btn fileview__btn--main fileview__btn--fold" aria-label={t('@ AI에게 이 파일 말하기')} title={t('아래 입력칸에 이 파일 경로를 넣어요')} onClick={() => insertIntoInputBar(path)}>
          <span className="fileview__long">{t('@ AI에게 이 파일 말하기')}</span>
          <span className="fileview__short" aria-hidden="true">
            @
          </span>
        </button>
        {canOpenOutside(path) && (
          <button type="button" className="fileview__btn fileview__btn--fold fileview__btn--later" aria-label={t('파일 열기')} title={t('원래 프로그램으로 열어요 (한글 문서는 한컴오피스, 엑셀은 Excel 등)')} onClick={() => void openOutside()}>
            <span className="fileview__long">{t('파일 열기')}</span>
            <span className="fileview__short" aria-hidden="true">
              ↗
            </span>
          </button>
        )}
        <button
          type="button"
          className="fileview__btn fileview__btn--icon"
          disabled={isShortcutFile(path)}
          aria-label={t('폴더에서 보기')}
          title={revealHint(path)}
          onClick={() => window.multiterm.files.reveal(projectId, path)}
        >
          <FolderIcon size={15} />
        </button>
        <button type="button" className="fileview__btn" aria-label={t('닫기')} title={t('닫기 (Esc)')} onClick={closeFileView}>
          ✕
        </button>
      </header>
      {isPreview ? (
        <div ref={bodyRef} className="fileview__body fileview__body--preview">
          <ViewMemory value={memory}>
            <Suspense fallback={<PreviewNote loaded={{ state: 'loading' }} />}>
              <PreviewBody version={version} projectId={projectId} path={path} kind={kind} isLive={isLive} onNote={setNote} />
            </Suspense>
          </ViewMemory>
        </div>
      ) : (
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
      )}
    </section>
  )
}
