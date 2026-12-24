// 한글 문서(hwp·hwpx): 종이 모양 그대로. 쪽마다 그림(svg)으로만 넣어서, 문서에 든 것이 앱 안에서 실행될 수 없다.
import { useEffect, useState } from 'react'
import type { PreviewInfo } from '../../../../shared/previewKind'
import { MAX_PAGES, PageList, type PageSource } from './PageList'
import type { HwpAnswer, HwpRequest } from './hwpWorker'
import { PreviewNote } from './PreviewNote'
import { useDocument } from './usePreview'
import { t } from '../../../../shared/i18n'

interface Paper {
  source: PageSource
  close(): void
}

/** svg의 바깥 크기 */
function sizeOfSvg(svg: string): { width: number; height: number } | null {
  const tag = /<svg[^>]*>/.exec(svg)?.[0] ?? ''
  const box = /viewBox="[\d.-]+ [\d.-]+ ([\d.]+) ([\d.]+)"/.exec(tag)
  const [width, height] = box ? [Number(box[1]), Number(box[2])] : [/\swidth="([\d.]+)/, /\sheight="([\d.]+)/].map((pattern) => Number(pattern.exec(tag)?.[1]))
  return width > 0 && height > 0 ? { width, height } : null
}

/** 문서를 여는 데 이보다 오래 걸리면 그만둔다 (엔진을 헛돌게 하는 망가진 문서) */
const OPEN_TIMEOUT_MS = 45_000

function openHwp(bytes: Uint8Array, signal: AbortSignal): Promise<Paper> {
  const worker = new Worker(new URL('./hwpWorker.ts', import.meta.url), { type: 'module' })
  const waiting = new Map<number, ((svg: string | null) => void)[]>()
  const send = (request: HwpRequest, transfer: Transferable[] = []): void => worker.postMessage(request, transfer)
  const svgOf = (page: number): Promise<string | null> =>
    new Promise((resolve) => {
      waiting.set(page, [...(waiting.get(page) ?? []), resolve])
      send({ type: 'draw', page })
    })
  const sizes = new Map<number, { width: number; height: number }>()

  return new Promise((resolve, reject) => {
    const fail = (message: string): void => {
      worker.terminate()
      reject(new Error(message))
    }
    const timer = setTimeout(() => fail('timeout'), OPEN_TIMEOUT_MS)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      fail('closed')
    })
    worker.onerror = () => fail('worker')
    worker.onmessage = ({ data }: MessageEvent<HwpAnswer>) => {
      if (data.type === 'drawn') {
        const listeners = waiting.get(data.page) ?? []
        waiting.delete(data.page)
        for (const listener of listeners) listener(data.svg)
        return
      }
      if (data.pages === 0) return fail(data.missing ? 'missing' : 'unreadable')
      // 첫 쪽의 크기로 나머지 쪽의 자리를 미리 잡는다. (그리면서 실제 크기로 바로잡는다)
      void svgOf(0).then((svg) => {
        clearTimeout(timer)
        const paper = (svg && sizeOfSvg(svg)) || { width: 794, height: 1123 }
        resolve({
          close: () => worker.terminate(),
          source: {
            count: Math.min(data.pages, MAX_PAGES),
            sizeOf: (index) => sizes.get(index) ?? paper,
            draw: async (index, holder) => {
              const drawn = await svgOf(index)
              if (!drawn) throw new Error('page')
              const size = sizeOfSvg(drawn)
              if (size) {
                sizes.set(index, size)
                const frame = holder.parentElement
                if (frame) Object.assign(frame.style, { width: `${size.width}px`, aspectRatio: `${size.width} / ${size.height}` })
              }
              const url = URL.createObjectURL(new Blob([drawn], { type: 'image/svg+xml' }))
              const image = new Image()
              image.src = url
              await image.decode().catch(() => undefined)
              holder.replaceChildren(image)
              return () => {
                image.remove()
                URL.revokeObjectURL(url)
              }
            }
          }
        })
      })
    }
    send({ type: 'open', bytes }, [bytes.buffer as ArrayBuffer])
  })
}

export default function HwpView({ info, onNote }: { info: PreviewInfo; onNote(note: string): void }) {
  const loaded = useDocument(info, openHwp)
  const paper = loaded.state === 'ready' ? loaded.data : null
  const [page, setPage] = useState(1)
  useEffect(() => () => paper?.close(), [paper])
  useEffect(() => {
    if (paper) onNote(t('{0} / {1}쪽', page, paper.source.count))
  }, [paper, page, onNote])
  if (!paper) return <PreviewNote loaded={loaded} />
  return <PageList source={paper.source} onPage={setPage} />
}
