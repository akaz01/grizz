// 마크다운: 제목·목록·표를 정리한 모습으로. AI가 어긋나게 쓴 표와 글자로 그린 상자는 맞춰서 보인다. (파일은 고치지 않는다)
import createDOMPurify from 'dompurify'
import { Marked } from 'marked'
import { useEffect, useRef } from 'react'
import { decodeText } from '../../../../shared/decodeText'
import type { PreviewInfo } from '../../../../shared/previewKind'
import { alignBoxArt, hasBoxArt, widthRuns } from '../../preview/boxArt'
import { fenceBoxArt, fixMarkdownTables } from '../../preview/markdownFix'
import { useUi } from '../../state/uiStore'
import { PreviewNote } from './PreviewNote'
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
  extensions: [
    {
      // "**강조**는"처럼 별표 바로 뒤에 한글이 붙으면 표준 규칙은 굵은 글씨로 보지 않는다. 한국어 글에서는 굵게 하려던 것이다.
      name: 'strongBeforeText',
      level: 'inline',
      start: (source) => source.indexOf('**'),
      tokenizer(source) {
        const match = /^\*\*(?=\S)((?:[^*\n]|\*(?!\*))+?)\*\*(?=[\p{L}\p{N}])/u.exec(source)
        return match ? { type: 'strong', raw: match[0], text: match[1], tokens: this.lexer.inlineTokens(match[1]) } : undefined
      }
    }
  ]
})

/** 화면에서 한 번에 정리하는 글의 최대 크기 (보통 글은 수십 KB다) */
const MAX_MARKDOWN_BYTES = 2 * 1024 * 1024
/** 그림·영상을 다른 길로 불러오거나(srcset, poster …) 앱의 모양·클릭을 흉내 내는 것은 버린다. 그림은 img의 src 하나만 직접 고쳐 쓴다 */
const FORBID_TAGS = ['style', 'form', 'button', 'textarea', 'select', 'source', 'picture', 'video', 'audio', 'track', 'map', 'area', 'dialog', 'svg', 'math']
const FORBID_ATTR = ['style', 'srcset', 'poster', 'background', 'usemap', 'id', 'name', 'popover', 'tabindex']
/** 남겨도 되는 모양 이름 (이 파일이 붙인 것) */
const OWN_CLASS = /^md__code( md__code--box)?$/

const slugOf = (text: string): string => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')

/** 마크다운 글을 안전한 화면 조각으로. 글에 든 스크립트·모양·입력칸은 버린다. */
function render(source: string, baseUrl: string): DocumentFragment {
  // 맨 앞의 설정 묶음(--- ... ---)은 보이지 않는다
  const body = source.replace(/^\ufeff?---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
  const html = markdown.parse(fixMarkdownTables(fenceBoxArt(body)), { async: false })
  const content = purify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS, FORBID_ATTR, RETURN_DOM_FRAGMENT: true }) as DocumentFragment
  for (const image of content.querySelectorAll('img')) {
    const link = image.getAttribute('src') ?? ''
    if (/^data:image\//i.test(link)) continue
    // 옆에 있는 그림만 보인다. (인터넷 그림을 불러오면 이 글을 열어 봤다는 것이 밖에 알려진다)
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(link)) image.replaceWith(t('[인터넷 그림: {0}]', image.alt || link))
    else {
      const near = URL.parse(link.replace(/\\/g, '/'), baseUrl)
      const base = new URL(baseUrl)
      // 옆 파일을 읽는 통로의 주소일 때만
      if (near && near.protocol === base.protocol && near.host === base.host) image.src = near.href
      else image.replaceWith(image.alt)
    }
  }
  for (const element of content.querySelectorAll('[class]')) if (!OWN_CLASS.test(element.className)) element.removeAttribute('class')
  for (const heading of content.querySelectorAll('h1, h2, h3, h4, h5, h6')) heading.id = `md-${slugOf(heading.textContent ?? '')}`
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
  const loaded = useDocument(info, (bytes) => render(decodeText(bytes), info.url), MAX_MARKDOWN_BYTES)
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
