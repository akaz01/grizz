// 워드 문서(docx): 종이 모양으로. 문서의 모양 규칙이 앱 화면에 번지지 않게 따로 가둔 자리(shadow root)에 그린다.
import { renderAsync } from 'docx-preview'
import { useEffect, useRef } from 'react'
import type { PreviewInfo } from '../../../../shared/previewKind'
import { isTooLarge, repackZip } from '../../preview/officeZip'
import { PreviewNote } from './PreviewNote'
import { useDocument } from './usePreview'
import { t } from '../../../../shared/i18n'

const PAPER_STYLE = `
  .docx-wrapper { background: transparent !important; padding: 18px 12px !important; }
  .docx-wrapper > section.docx { margin-bottom: 18px !important; box-shadow: 0 2px 12px rgb(0 0 0 / 0.35) !important; color: #000; }
`
/** 문서 밖(화면 전체)을 기준으로 놓이는 자리. 종이 안에 머물게 바꾼다 */
const ESCAPING_POSITIONS = new Set(['fixed', 'sticky'])
/** 주소를 담는 속성들 */
const URL_ATTRIBUTES = ['src', 'srcset', 'href', 'xlink:href', 'poster', 'data', 'background']
const isInsideUrl = (url: string): boolean => /^\s*(data:|blob:|#)/i.test(url)

/** 모양 값이 문서 안에 든 것(data:)이 아닌 주소를 부르는지. (글꼴 이름 등에 문서가 끼워 넣을 수 있다) */
function callsOutside(name: string, value: string): boolean {
  // 변수는 쓰일 때 다시 해석되므로, 글자를 숨겨 적은 것(\)도 막는다
  if (name.startsWith('--') && value.includes('\\')) return true
  return /url\(\s*["']?(?!\s*(data:|blob:|#))/i.test(value) || /image-set\(|\bsrc\(/i.test(value)
}

function cleanDeclarations(style: CSSStyleDeclaration): void {
  for (const name of [...style]) if (callsOutside(name, style.getPropertyValue(name))) style.removeProperty(name)
}

/** 모양 규칙에서 바깥 주소를 부르는 값을 지운 글 */
function cleanRules(rules: CSSRuleList): string {
  return [...rules]
    .map((rule) => {
      if (rule instanceof CSSImportRule) return ''
      const { style, cssRules } = rule as CSSRule & { style?: CSSStyleDeclaration; cssRules?: CSSRuleList }
      if (style) cleanDeclarations(style)
      if (cssRules) cleanRules(cssRules)
      return rule.cssText
    })
    .join('\n')
}

/** 문서가 정한 모양 가운데 앱 화면을 덮거나 바깥(인터넷·다른 파일)을 부르는 것을 지운다 */
function makeSafe(holder: HTMLElement): void {
  for (const element of holder.querySelectorAll<HTMLElement | SVGElement>('*')) {
    if (element instanceof HTMLStyleElement) {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(element.textContent ?? '')
      element.textContent = cleanRules(sheet.cssRules)
      continue
    }
    if (ESCAPING_POSITIONS.has(element.style.position)) element.style.position = 'absolute'
    cleanDeclarations(element.style)
    // 링크(a)는 누를 때 따로 다룬다
    if (element instanceof HTMLAnchorElement) continue
    for (const name of URL_ATTRIBUTES) if (element.hasAttribute(name) && !isInsideUrl(element.getAttribute(name) ?? '')) element.removeAttribute(name)
  }
}

async function readDocx(bytes: Uint8Array, signal: AbortSignal): Promise<HTMLElement | 'too-large'> {
  let safe: Uint8Array
  try {
    safe = await repackZip(bytes, signal)
  } catch (error) {
    if (isTooLarge(error)) return 'too-large'
    throw error
  }
  const holder = document.createElement('div')
  const paper = document.createElement('style')
  await renderAsync(safe, holder, undefined, { inWrapper: true, useBase64URL: true, renderAltChunks: false, ignoreLastRenderedPageBreak: false })
  makeSafe(holder)
  paper.textContent = PAPER_STYLE
  holder.append(paper)
  return holder
}

export default function DocxView({ info }: { info: PreviewInfo }) {
  const loaded = useDocument(info, readDocx)
  const ref = useRef<HTMLDivElement>(null)
  const content = loaded.state === 'ready' && loaded.data !== 'too-large' ? loaded.data : null

  useEffect(() => {
    const host = ref.current
    if (!host || !content) return
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
    root.replaceChildren(content)
    // 문서 안의 링크는 앱 화면을 옮기지 않고 기본 브라우저로 연다
    const onClick = (event: Event): void => {
      const link = event.composedPath().find((item): item is HTMLAnchorElement => item instanceof HTMLAnchorElement)
      if (!link) return
      event.preventDefault()
      if (/^https?:/i.test(link.href)) window.multiterm.shell.openExternal(link.href)
    }
    root.addEventListener('click', onClick)
    return () => root.removeEventListener('click', onClick)
  }, [content])

  if (loaded.state === 'ready' && !content) return <PreviewNote loaded={{ state: 'error', message: t('파일이 너무 커서 여기서는 보여 주지 않아요. [폴더에서 보기]로 열어 보세요.') }} />
  if (!content) return <PreviewNote loaded={loaded} />
  return <div ref={ref} className="docx-host" />
}
