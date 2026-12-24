// 가운데 파일 보기의 몸통: 종류마다 알맞은 보기를 고른다. 무거운 부품은 그 종류를 처음 열 때만 읽어 온다.
import '../../preview.css'
import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { extensionOf, type PreviewInfo, type PreviewKind } from '../../../../shared/previewKind'
import { PreviewNote } from './PreviewNote'
import type { Loading } from './usePreview'
import { getLanguage, t } from '../../../../shared/i18n'

const MarkdownView = lazy(() => import('./MarkdownView'))
const SheetView = lazy(() => import('./SheetView'))
const HwpView = lazy(() => import('./HwpView'))
const PdfView = lazy(() => import('./PdfView'))
const DocxView = lazy(() => import('./DocxView'))
const SlidesView = lazy(() => import('./SlidesView'))

/** 문서 하나를 그리다 난 오류가 앱 화면 전체를 비우지 않게 여기서 멈춘다. (React는 class로만 만들 수 있다) */
class Fence extends Component<{ children: ReactNode }, { isBroken: boolean }> {
  override state = { isBroken: false }
  static getDerivedStateFromError(): { isBroken: boolean } {
    return { isBroken: true }
  }
  override render(): ReactNode {
    return this.state.isBroken ? <PreviewNote loaded={{ state: 'error', message: t('이 문서를 읽지 못했어요. 암호가 걸렸거나 망가진 파일일 수 있어요.') }} /> : this.props.children
  }
}

const KB = 1024
const sizeText = (bytes: number): string => (bytes < KB ? `${bytes}B` : bytes < KB * KB ? `${(bytes / KB).toFixed(1)}KB` : `${(bytes / KB / KB).toFixed(1)}MB`)

interface PreviewBodyProps {
  /** 파일이 바뀔 때마다 는다: 새 주소를 받아 다시 읽는다 */
  version: number
  projectId: string
  path: string
  kind: PreviewKind
  /** 웹 페이지의 스크립트와 인터넷을 켰는지 */
  isLive: boolean
  /** 머리줄에 보일 짧은 글 (쪽 번호, 그림 크기 등) */
  onNote(note: string): void
}

/** 옆 파일(그림·모양)까지 쓰는 종류 */
const PAGE_KINDS: readonly PreviewKind[] = ['html', 'markdown']

export default function PreviewBody({ version, projectId, path, kind, isLive, onNote }: PreviewBodyProps) {
  const [loaded, setLoaded] = useState<Loading<PreviewInfo>>({ state: 'loading' })
  const scope = !PAGE_KINDS.includes(kind) ? 'file' : isLive ? 'live-page' : 'page'
  useEffect(() => {
    let isAlive = true
    window.multiterm.files.preview(projectId, path, scope).then(
      (result) => isAlive && setLoaded(result.ok ? { state: 'ready', data: result.data } : { state: 'error', message: result.error }),
      () => isAlive && setLoaded({ state: 'error', message: t('파일을 읽지 못했어요.') })
    )
    return () => {
      isAlive = false
    }
  }, [projectId, path, scope, version])

  if (loaded.state !== 'ready') return <PreviewNote loaded={loaded} />
  const info = loaded.data
  return (
    <Fence key={info.url}>
      <Suspense fallback={<PreviewNote loaded={{ state: 'loading' }} />}>
        <View info={info} projectId={projectId} path={path} kind={kind} isLive={isLive} onNote={onNote} />
      </Suspense>
    </Fence>
  )
}

function View({ info, projectId, path, kind, isLive, onNote }: Omit<PreviewBodyProps, 'version'> & { info: PreviewInfo }) {
  switch (kind) {
    case 'markdown':
      return <MarkdownView info={info} projectId={projectId} path={path} />
    case 'html':
      // sandbox: 앱과 다른 출처로 가둔다. 켜도 앱의 화면·저장값·다른 파일에는 손대지 못한다.
      return <iframe className="web-view" title={path} src={info.url} sandbox={isLive ? 'allow-scripts allow-forms' : ''} referrerPolicy="no-referrer" />
    case 'sheet':
    case 'csv':
      return <SheetView info={info} isCsv={kind === 'csv'} />
    case 'hwp':
      return <HwpView info={info} onNote={onNote} />
    case 'pdf':
      return <PdfView info={info} onNote={onNote} />
    case 'docx':
      return <DocxView info={info} />
    case 'slides':
      return <SlidesView info={info} onNote={onNote} />
    case 'image':
      return <ImageView info={info} path={path} onNote={onNote} />
    case 'video':
    case 'audio':
      return <MediaView info={info} kind={kind} />
    default:
      return <FileInfo info={info} path={path} reason={t('이 파일은 화면으로 보여 줄 내용이 없어요.')} />
  }
}

function ImageView({ info, path, onNote }: { info: PreviewInfo; path: string; onNote(note: string): void }) {
  const [isBroken, setBroken] = useState(false)
  if (isBroken) return <FileInfo info={info} path={path} reason={t('이 그림은 여기서 열 수 없어요.')} />
  return (
    <div className="image-view">
      <img src={info.url} alt={path} onError={() => setBroken(true)} onLoad={({ currentTarget: image }) => image.naturalWidth > 0 && onNote(`${image.naturalWidth} × ${image.naturalHeight}`)} />
    </div>
  )
}

function MediaView({ info, kind }: { info: PreviewInfo; kind: 'video' | 'audio' }) {
  // 자막은 파일에 따로 없으면 만들 수 없다
  // oxlint-disable-next-line jsx-a11y/media-has-caption
  return <div className="image-view">{kind === 'video' ? <video src={info.url} controls /> : <audio src={info.url} controls />}</div>
}

/** 보여 줄 내용이 없는 파일: 종류·크기·바뀐 때만 */
function FileInfo({ info, path, reason }: { info: PreviewInfo; path: string; reason: string }) {
  const changed = new Date(info.modifiedAt).toLocaleString(getLanguage() === 'ko' ? 'ko-KR' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <div className="preview-note">
      <b>{path.slice(path.lastIndexOf('/') + 1)}</b>
      <span>{t('{0} 파일 · {1} · {2}에 바뀜', extensionOf(path).toUpperCase() || '?', sizeText(info.size), changed)}</span>
      <span>{reason}</span>
    </div>
  )
}
