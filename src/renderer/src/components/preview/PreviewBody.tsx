// 가운데 파일 보기의 몸통: 종류마다 알맞은 보기를 고른다. 무거운 부품은 그 종류를 처음 열 때만 읽어 온다.
import '../../preview.css'
import { Component, lazy, Suspense, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { extensionOf, type PreviewInfo, type PreviewKind } from '../../../../shared/previewKind'
import { PreviewNote } from './PreviewNote'
import { readSvg, svgWeight } from '../../preview/svgWeight'
import { useDocument, type Loading } from './usePreview'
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
      return <WebView info={info} path={path} isLive={isLive} onNote={onNote} />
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
      return extensionOf(path) === 'svg' ? <SvgView info={info} path={path} onNote={onNote} /> : <ImageView info={info} path={path} onNote={onNote} />
    case 'video':
    case 'audio':
      return <MediaView info={info} kind={kind} />
    default:
      return <FileInfo info={info} path={path} reason={t('이 파일은 화면으로 보여 줄 내용이 없어요.')} />
  }
}

/**
 * 웹 페이지. sandbox: 앱과 다른 출처로 가둔다. 켜도 앱의 화면·저장값·다른 파일에는 손대지 못한다.
 * 바깥으로 가는 링크를 누르면 앱의 보안 정책(frame-src)이나 메인이 막는다. 막힌 자리에는 빈 화면이 남으므로 페이지를 다시 띄우고 알린다.
 */
function WebView({ info, path, isLive, onNote }: ImageViewProps & { isLive: boolean }) {
  const [shown, setShown] = useState(0)
  useEffect(() => {
    const showAgain = (url: string): void => {
      setShown((count) => count + 1)
      onNote(t('미리보기에서는 바깥 주소로 가지 않아요: {0}', url))
    }
    const onViolation = (event: SecurityPolicyViolationEvent): void => {
      if (event.effectiveDirective === 'frame-src') showAgain(event.blockedURI)
    }
    const stop = window.multiterm.files.onPreviewBlocked(showAgain)
    document.addEventListener('securitypolicyviolation', onViolation)
    return () => {
      stop()
      document.removeEventListener('securitypolicyviolation', onViolation)
    }
  }, [onNote])
  return <iframe key={shown} className="web-view" title={path} src={info.url} sandbox={isLive ? 'allow-scripts allow-forms' : ''} referrerPolicy="no-referrer" />
}

interface ImageViewProps {
  info: PreviewInfo
  path: string
  onNote(note: string): void
}

function ImageView({ info, path, onNote }: ImageViewProps) {
  const [isBroken, setBroken] = useState(false)
  if (isBroken) return <FileInfo info={info} path={path} reason={t('이 그림은 여기서 열 수 없어요.')} />
  return (
    <div className="image-view">
      <img src={info.url} alt={path} onError={() => setBroken(true)} onLoad={({ currentTarget: image }) => image.naturalWidth > 0 && onNote(`${image.naturalWidth} × ${image.naturalHeight}`)} />
    </div>
  )
}

/** svg의 크기를 재려고 읽는 최대 크기 */
const MAX_SVG_BYTES = 20 * 1024 * 1024
/** 따로 가둔 화면에서도 이보다 많이 불어나는 svg는 그리지 않는다 (컴퓨터의 메모리를 다 쓴다) */
const MAX_LOCKED_WEIGHT = 200_000
/** 크기를 적지 않은 svg를 브라우저가 보는 크기 */
const DEFAULT_SIZE = { width: 300, height: 150 }
const PX_PER_UNIT: Record<string, number> = { '': 1, px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, em: 16, rem: 16, ex: 8 }

interface SvgSize {
  width: number
  height: number
  /** 크기 없이 가로세로 비율만 있다: 화면에 맞춰 키운다 */
  isFluid: boolean
}

/** svg가 스스로 정한 크기 (img로 그릴 때와 같은 규칙) */
function sizeOfSvg(root: Element): SvgSize {
  const css = (root as SVGElement).style
  const [width, height] = (['width', 'height'] as const).map((name) => {
    const match = /^\s*([\d.]+(?:e[+-]?\d+)?)([a-z]*)\s*$/i.exec(css[name] || (root.getAttribute(name) ?? ''))
    const size = match ? Number(match[1]) * (PX_PER_UNIT[match[2].toLowerCase()] ?? NaN) : NaN
    return Number.isFinite(size) ? size : null
  })
  const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
  const ratio = box.length === 4 && box[2] > 0 && box[3] > 0 ? box[2] / box[3] : null
  if (width !== null && height !== null) return { width, height, isFluid: false }
  if (width !== null) return { width, height: ratio ? width / ratio : DEFAULT_SIZE.height, isFluid: false }
  if (height !== null) return { width: ratio ? height * ratio : DEFAULT_SIZE.width, height, isFluid: false }
  if (!ratio) return { ...DEFAULT_SIZE, isFluid: false }
  const fitWidth = Math.min(DEFAULT_SIZE.width, DEFAULT_SIZE.height * ratio)
  return { width: fitWidth, height: fitWidth / ratio, isFluid: true }
}

function readSvgSize(bytes: Uint8Array): SvgSize | null {
  const root = readSvg(bytes)
  const size = root && svgWeight(root) <= MAX_LOCKED_WEIGHT ? sizeOfSvg(root) : null
  return size && size.width > 0 && size.height > 0 ? size : null
}

/**
 * svg 파일은 따로 가둔 화면(sandbox)에서 그린다. img로 그리면 겹겹이 불어나는 그림이 앱 화면과 터미널까지 멈추게 한다.
 * 가둔 화면은 누르거나 초점을 받을 수 없다: Esc로 닫기가 그대로 된다.
 */
function SvgView({ info, path, onNote }: ImageViewProps) {
  const loaded = useDocument(info, readSvgSize, MAX_SVG_BYTES)
  const size = loaded.state === 'ready' ? loaded.data : null
  useEffect(() => {
    if (size) onNote(`${Math.round(size.width)} × ${Math.round(size.height)}`)
  }, [size, onNote])
  if (loaded.state !== 'ready') return <PreviewNote loaded={loaded} />
  if (!size) return <FileInfo info={info} path={path} reason={t('이 그림은 여기서 열 수 없어요.')} />
  return (
    <div className="image-view image-view--svg">
      <div className={size.isFluid ? 'svg-frame svg-frame--fluid' : 'svg-frame'} style={{ '--width': size.width, '--height': size.height } as CSSProperties}>
        <iframe title={path} src={info.url} sandbox="" referrerPolicy="no-referrer" tabIndex={-1} />
      </div>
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
