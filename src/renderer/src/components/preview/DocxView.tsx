// 워드 문서(docx): 종이 모양으로. 문서의 모양 규칙이 앱 화면에 번지지 않게 따로 가둔 자리(shadow root)에 그린다.
import { renderAsync } from 'docx-preview'
import { useEffect, useRef } from 'react'
import type { PreviewInfo } from '../../../../shared/previewKind'
import { checkZipSize } from '../../preview/officeZip'
import { PreviewNote } from './PreviewNote'
import { useDocument } from './usePreview'

const PAPER_STYLE = `
  .docx-wrapper { background: transparent !important; padding: 18px 12px !important; }
  .docx-wrapper > section.docx { margin-bottom: 18px !important; box-shadow: 0 2px 12px rgb(0 0 0 / 0.35) !important; color: #000; }
`

async function readDocx(bytes: Uint8Array): Promise<HTMLElement> {
  checkZipSize(bytes)
  const holder = document.createElement('div')
  const paper = document.createElement('style')
  await renderAsync(bytes, holder, undefined, { inWrapper: true, useBase64URL: true, renderAltChunks: false, ignoreLastRenderedPageBreak: false })
  paper.textContent = PAPER_STYLE
  holder.append(paper)
  return holder
}

export default function DocxView({ info }: { info: PreviewInfo }) {
  const loaded = useDocument(info, readDocx)
  const ref = useRef<HTMLDivElement>(null)
  const content = loaded.state === 'ready' ? loaded.data : null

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

  if (!content) return <PreviewNote loaded={loaded} />
  return <div ref={ref} className="docx-host" />
}
