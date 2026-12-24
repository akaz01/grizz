// pdf: 쪽마다 그려서 보인다. (글꼴이 들어 있지 않은 한글 pdf도 나오게 글자표를 함께 준다)
import { getDocument, GlobalWorkerOptions, type PDFDocumentLoadingTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { useEffect, useState } from 'react'
import { ENGINE_SCHEME, type PreviewInfo } from '../../../../shared/previewKind'
import { MAX_PAGES, PageList, type PageSource } from './PageList'
import { PreviewNote } from './PreviewNote'
import { useDocument } from './usePreview'
import { t } from '../../../../shared/i18n'

GlobalWorkerOptions.workerSrc = workerUrl
const ASSETS = `${ENGINE_SCHEME}://pdf`
/** pdf의 1pt를 화면의 몇 px로 (72pt = 96px) */
const SCALE = 96 / 72
const MAX_CANVAS_SIDE = 8192

interface Paper {
  source: PageSource
  close(): void
}

async function openPdf(bytes: Uint8Array, signal: AbortSignal): Promise<Paper> {
  const task = getDocument({ data: bytes, cMapUrl: `${ASSETS}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${ASSETS}/standard_fonts/`, wasmUrl: `${ASSETS}/wasm/`, iccUrl: `${ASSETS}/iccs/` })
  signal.addEventListener('abort', () => void task.destroy())
  try {
    return await readPages(task)
  } catch (error) {
    // 암호가 걸렸거나 망가진 문서: 일꾼을 남기지 않는다
    void task.destroy()
    throw error
  }
}

async function readPages(task: PDFDocumentLoadingTask): Promise<Paper> {
  const pdf = await task.promise
  const first = (await pdf.getPage(1)).getViewport({ scale: SCALE })
  const sizes = new Map<number, { width: number; height: number }>()
  return {
    close: () => void task.destroy(),
    source: {
      count: Math.min(pdf.numPages, MAX_PAGES),
      sizeOf: (index) => sizes.get(index) ?? { width: first.width, height: first.height },
      draw: async (index, signal) => {
        const page = await pdf.getPage(index + 1)
        signal.throwIfAborted()
        const { width, height } = page.getViewport({ scale: SCALE })
        const size = { width, height }
        sizes.set(index, size)
        // 큰 도면은 그림 한 장의 한도를 넘어 빈 쪽이 되므로 그 안에서만 선명하게
        const sharpness = Math.min(2, window.devicePixelRatio || 1, MAX_CANVAS_SIDE / Math.max(width, height))
        const viewport = page.getViewport({ scale: SCALE * sharpness })
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        const release = (): void => {
          canvas.remove()
          // 크기를 0으로 해야 그림이 차지한 메모리가 바로 돌아온다
          canvas.width = canvas.height = 0
          page.cleanup()
        }
        const work = page.render({ canvas, viewport })
        const cancel = (): void => work.cancel()
        signal.addEventListener('abort', cancel)
        try {
          await work.promise
          return { element: canvas, size, release }
        } catch (error) {
          release()
          throw error
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      }
    }
  }
}

export default function PdfView({ info, onNote }: { info: PreviewInfo; onNote(note: string): void }) {
  const loaded = useDocument(info, openPdf)
  const paper = loaded.state === 'ready' ? loaded.data : null
  const [page, setPage] = useState(1)
  useEffect(() => () => paper?.close(), [paper])
  useEffect(() => {
    if (paper) onNote(t('{0} / {1}쪽', page, paper.source.count))
  }, [paper, page, onNote])
  if (!paper) return <PreviewNote loaded={loaded} />
  return <PageList source={paper.source} onPage={setPage} />
}
