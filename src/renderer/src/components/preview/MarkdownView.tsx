// 마크다운: 제목·목록·표를 정리한 모습으로. AI가 어긋나게 쓴 표와 글자로 그린 상자는 맞춰서 보인다. (파일은 고치지 않는다)
import createDOMPurify from 'dompurify'
import { Marked } from 'marked'
import { useEffect, useRef } from 'react'
import { decodeText } from '../../../../shared/decodeText'
import type { PreviewInfo } from '../../../../shared/previewKind'
import { alignBoxArt, hasBoxArt, widthRuns } from '../../preview/boxArt'
import { dropFrontMatter, fenceBoxArt, fixMarkdownTables, strongBeforeHangul } from '../../preview/markdownFix'
import { useUi } from '../../state/uiStore'
import { PreviewNote } from './PreviewNote'
import { MAX_SVG_WEIGHT, readSvg, svgWeight } from '../../preview/svgWeight'
import { useDocument } from './usePreview'
import { t } from '../../../../shared/i18n'

const purify = createDOMPurify(window)
const escapeHtml = (text: string): string => text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char)
/** 두 칸 글자를 정확히 두 칸 폭으로 (선이 있는 그림에서만. 보통 코드는 글꼴 그대로) */
const boxHtml = (text: string): string => widthRuns(alignBoxArt(text)).map((run) => (run.isWide ? `<i>${escapeHtml(run.text)}</i>` : escapeHtml(run.text))).join('')

const markdown = new Marked({
  gfm: true,
  renderer: {
    code: ({ text }) => (hasBoxArt(text) ? `<pre class="md__code md__code--box">${boxHtml(text)}</pre>` : `<pre class="md__code">${escapeHtml(text)}</pre>`)
  },
  extensions: [strongBeforeHangul]
})

/** 화면에서 한 번에 정리하는 글의 최대 크기 (보통 글은 수십 KB다) */
const MAX_MARKDOWN_BYTES = 2 * 1024 * 1024
/** 그림·영상을 다른 길로 불러오거나(srcset, poster …) 앱의 모양·클릭을 흉내 내는 것은 버린다. 그림은 img의 src 하나만 직접 고쳐 쓴다 */
const FORBID_TAGS = ['style', 'form', 'button', 'textarea', 'select', 'source', 'picture', 'video', 'audio', 'track', 'map', 'area', 'dialog', 'svg', 'math']
const FORBID_ATTR = ['style', 'srcset', 'poster', 'background', 'usemap', 'id', 'name', 'popover', 'tabindex']
/** 남겨도 되는 모양 이름 (이 파일이 붙인 것) */
const OWN_CLASS = /^md__code( md__code--box)?$/

const slugOf = (text: string): string => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')

/** 글에 직접 넣은 그림(data:) 가운데 불어날 수 없는 종류 */
const PHOTO_DATA = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)[;,]/i
/** 한 글에 든 svg를 모두 더한 한도 (작은 것을 수없이 넣어도 멈추지 않게) */
const MAX_SVG_TOTAL = 2 * MAX_SVG_WEIGHT
/** 이보다 큰 svg는 글 사이에 그리지 않는다 */
const MAX_SVG_BYTES = 5 * 1024 * 1024

/** data: 주소에 든 svg의 바이트. 글자 방식을 따로 적은 것은 읽지 않는다 */
function bytesOfData(link: string): Uint8Array | null {
  const match = /^data:image\/svg\+xml((?:;[^,;]*)*),/i.exec(link)
  if (!match || !/^(?:;charset=(?:utf-?8|us-ascii))?(?:;(?:utf-?8|base64))?$/i.test(match[1])) return null
  const body = decodeURIComponent(link.slice(match[0].length).split('#')[0])
  return /;base64$/i.test(match[1]) ? Uint8Array.from(atob(body), (char) => char.charCodeAt(0)) : new TextEncoder().encode(body)
}

/** 그림이 svg면 화면에 그릴 조각 수. 읽을 수 없으면 Infinity, 다른 그림이거나 파일이 없으면 0 */
async function weighSvg(link: string, signal: AbortSignal): Promise<number> {
  try {
    let bytes: Uint8Array | null
    if (link.startsWith('data:')) bytes = bytesOfData(link)
    else {
      // 이름이 아니라 실제로 내주는 종류를 본다 (다른 이름으로 svg를 가리킬 수 있다)
      const head = await fetch(link, { method: 'HEAD', signal })
      if (!head.ok || !head.headers.get('content-type')?.startsWith('image/svg')) return 0
      const response = await fetch(link, { signal })
      if (Number(response.headers.get('content-length')) > MAX_SVG_BYTES) return Infinity
      bytes = new Uint8Array(await response.arrayBuffer())
    }
    const root = bytes && readSvg(bytes)
    return root ? svgWeight(root) : Infinity
  } catch {
    return Infinity
  }
}

interface NearImage {
  image: HTMLImageElement
  /** 그림 대신 보일 이름 */
  name: string
}

/** svg 그림은 불어나지 않는 것만 남기고, 나머지는 글로 바꾼다. (img로 그리면 앱 화면과 터미널까지 함께 멈춘다) */
async function guardSvgs(images: readonly NearImage[], signal: AbortSignal): Promise<void> {
  const links = [...new Set(images.map(({ image }) => image.src))]
  const weights = new Map(await Promise.all(links.map(async (link) => [link, await weighSvg(link, signal)] as const)))
  let total = 0
  for (const { image, name } of images) {
    const weight = weights.get(image.src) ?? Infinity
    if (weight <= MAX_SVG_WEIGHT && total + weight <= MAX_SVG_TOTAL) total += weight
    else image.replaceWith(t('[여기서 열 수 없는 그림: {0}]', name))
  }
}

/** 마크다운 글을 안전한 화면 조각으로. 글에 든 스크립트·모양·입력칸은 버린다. (화면에 붙이기 전까지는 그림을 불러오지 않는다) */
async function render(source: string, baseUrl: string, signal: AbortSignal): Promise<DocumentFragment> {
  const html = markdown.parse(fixMarkdownTables(fenceBoxArt(dropFrontMatter(source))), { async: false })
  const content = purify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS, FORBID_ATTR, RETURN_DOM_FRAGMENT: true }) as DocumentFragment
  // 할 일 목록의 체크박스만 남긴다
  for (const input of content.querySelectorAll('input')) {
    if (input.type === 'checkbox') input.disabled = true
    else input.remove()
  }
  const images: NearImage[] = []
  for (const image of content.querySelectorAll('img')) {
    // 브라우저처럼 앞뒤 빈칸과 줄바꿈을 빼고 본다
    const link = (image.getAttribute('src') ?? '').trim().replace(/[\t\r\n]/g, '')
    if (/^data:image\//i.test(link)) {
      image.src = link.replace(/^data:/i, 'data:')
      if (!PHOTO_DATA.test(link)) images.push({ image, name: image.alt || 'svg' })
      continue
    }
    // 옆에 있는 그림만 보인다. (인터넷 그림을 불러오면 이 글을 열어 봤다는 것이 밖에 알려진다)
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(link)) image.replaceWith(t('[인터넷 그림: {0}]', image.alt || link))
    else {
      const near = URL.parse(link.replace(/\\/g, '/'), baseUrl)
      const base = new URL(baseUrl)
      // 옆 파일을 읽는 통로의 주소일 때만
      if (near && near.protocol === base.protocol && near.host === base.host) {
        image.src = near.href
        images.push({ image, name: image.alt || link })
      } else image.replaceWith(image.alt)
    }
  }
  for (const element of content.querySelectorAll('[class]')) if (!OWN_CLASS.test(element.className)) element.removeAttribute('class')
  for (const heading of content.querySelectorAll('h1, h2, h3, h4, h5, h6')) heading.id = `md-${slugOf(heading.textContent ?? '')}`
  await guardSvgs(images, signal)
  return content
}

/** 'docs/a.md' 에서 '../b.md' → 'b.md'. 프로젝트 밖이면 null */
function resolvePath(from: string, link: string): string | null {
  const parts = link.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const part of link.split('#')[0].split('/')) {
    if (part === '..') {
      if (parts.pop() === undefined) return null
    } else if (part && part !== '.') parts.push(part)
  }
  return parts.length > 0 ? parts.join('/') : null
}

interface MarkdownViewProps {
  info: PreviewInfo
  projectId: string
  path: string
}

export default function MarkdownView({ info, projectId, path }: MarkdownViewProps) {
  // 정리하다 난 오류(끝없이 겹친 인용 등)도 "읽지 못했어요"로 보인다
  const loaded = useDocument(info, (bytes, signal) => render(decodeText(bytes), info.url, signal), MAX_MARKDOWN_BYTES)
  const ref = useRef<HTMLElement>(null)
  const content = loaded.state === 'ready' ? loaded.data : null

  useEffect(() => {
    if (content) ref.current?.replaceChildren(content.cloneNode(true))
  }, [content])

  useEffect(() => {
    const article = ref.current
    if (!article) return
    const onClick = (event: MouseEvent): void => {
      const link = (event.target as Element).closest('a')?.getAttribute('href')
      if (link === null || link === undefined) return
      event.preventDefault()
      let decoded: string
      try {
        decoded = decodeURIComponent(link)
      } catch {
        return
      }
      if (/^https?:/i.test(link)) return window.multiterm.shell.openExternal(link)
      if (link.startsWith('#')) return article.querySelector(`#${CSS.escape(`md-${slugOf(decoded.slice(1))}`)}`)?.scrollIntoView({ block: 'start' })
      const target = /^[a-z][a-z0-9+.-]*:/i.test(link) ? null : resolvePath(path, decoded)
      if (target) useUi.getState().openFileView(projectId, target, 'preview')
    }
    article.addEventListener('click', onClick)
    return () => article.removeEventListener('click', onClick)
  }, [content, projectId, path])

  if (!content) return <PreviewNote loaded={loaded} />
  return (
    <div className="md-scroll">
      <article className="md" ref={ref} />
    </div>
  )
}
