// 한글 문서(hwp·hwpx): 종이 모양 그대로. 쪽마다 그림(svg)으로만 넣어서, 문서에 든 것이 앱 안에서 실행될 수 없다.
import { useEffect, useState } from 'react'
import type { PreviewInfo } from '../../../../shared/previewKind'
import { MAX_PAGES, PageList, type Drawing, type PageSource } from './PageList'
import type { HwpAnswer, HwpRequest } from './hwpWorker'
import { PreviewNote } from './PreviewNote'
import { useDocument } from './usePreview'
import { t } from '../../../../shared/i18n'

interface Paper {
  source: PageSource
  close(): void
  /** 엔진이 멈춰 더 그리지 못하게 되면 부른다 */
  whenStopped(listener: () => void): void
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
/** 연 뒤에 한 쪽을 그리는 데 이보다 오래 걸리면 그만둔다 */
const DRAW_TIMEOUT_MS = 45_000

interface DrawQueue {
  /** 그 쪽의 svg. 그리지 못했거나 엔진이 멈췄으면 null */
  svgOf(page: number): Promise<string | null>
  answer(page: number, svg: string | null): void
  /** 엔진이 멈췄다: 기다리던 쪽을 모두 놓아주고 onStop을 부른다 */
  stop(): void
  close(): void
}

/** 엔진에 쪽을 맡기고 답을 나눠 준다. 엔진은 한 쪽씩 차례로 그리므로, 답이 하나도 오지 않는 시간을 잰다. */
export function drawQueue(send: (page: number) => void, onStop: () => void, timeoutMs = DRAW_TIMEOUT_MS): DrawQueue {
  const waiting = new Map<number, ((svg: string | null) => void)[]>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let isClosed = false
  const watch = (): void => {
    clearTimeout(timer)
    timer = waiting.size > 0 ? setTimeout(stop, timeoutMs) : undefined
  }
  const answer = (page: number, svg: string | null): void => {
    const listeners = waiting.get(page) ?? []
    waiting.delete(page)
    watch()
    for (const listener of listeners) listener(svg)
  }
  const close = (): void => {
    isClosed = true
    for (const page of waiting.keys()) answer(page, null)
  }
  function stop(): void {
    if (isClosed) return
    close()
    onStop()
  }
  const svgOf = (page: number): Promise<string | null> =>
    new Promise((resolve) => {
      if (isClosed) return resolve(null)
      const listeners = waiting.get(page)
      if (listeners) return void listeners.push(resolve)
      waiting.set(page, [resolve])
      if (waiting.size === 1) watch()
      send(page)
    })
  return { svgOf, answer, stop, close }
}

/** svg 글을 그림으로. 다 읽은 뒤에 돌려주므로 끼우자마자 보인다 */
async function drawSvg(svg: string): Promise<Drawing> {
  // 문서에 든 svg 그림은 뺀다: 겹겹이 불어나는 그림이 앱 화면을 멈출 수 있다
  const url = URL.createObjectURL(new Blob([svg.replaceAll('data:image/svg+xml', 'data:,')], { type: 'image/svg+xml' }))
  const image = new Image()
  image.src = url
  await image.decode().catch(() => undefined)
  const release = (): void => {
    image.remove()
    URL.revokeObjectURL(url)
  }
  return { element: image, size: sizeOfSvg(svg), release }
}

function openHwp(bytes: Uint8Array, signal: AbortSignal): Promise<Paper> {
  const worker = new Worker(new URL('./hwpWorker.ts', import.meta.url), { type: 'module' })
  const send = (request: HwpRequest, transfer: Transferable[] = []): void => worker.postMessage(request, transfer)
  let onStopped: (() => void) | null = null
  const queue = drawQueue(
    (page) => send({ type: 'draw', page }),
    () => {
      worker.terminate()
      onStopped?.()
    }
  )
  const close = (): void => {
    worker.terminate()
    queue.close()
  }
  const sizes = new Map<number, { width: number; height: number }>()

  return new Promise((resolve, reject) => {
    const fail = (message: string): void => {
      clearTimeout(timer)
      close()
      reject(new Error(message))
    }
    const timer = setTimeout(() => fail('timeout'), OPEN_TIMEOUT_MS)
    signal.addEventListener('abort', () => fail('closed'))
    worker.onerror = () => fail('worker')
    worker.onmessage = ({ data }: MessageEvent<HwpAnswer>) => {
      if (data.type === 'drawn') return queue.answer(data.page, data.svg)
      if (data.pages === 0) return fail(data.missing ? 'missing' : 'unreadable')
      // 첫 쪽의 크기로 나머지 쪽의 자리를 미리 잡는다. (그리면서 실제 크기로 바로잡는다)
      void queue.svgOf(0).then((svg) => {
        clearTimeout(timer)
        const paper = (svg && sizeOfSvg(svg)) || { width: 794, height: 1123 }
        // 연 뒤에 엔진이 죽으면 남은 쪽을 기다리지 않는다
        worker.onerror = () => queue.stop()
        resolve({
          close,
          whenStopped: (listener) => (onStopped = listener),
          source: {
            count: Math.min(data.pages, MAX_PAGES),
            sizeOf: (index) => sizes.get(index) ?? paper,
            draw: async (index, signal) => {
              const svg = await queue.svgOf(index)
              if (!svg || signal.aborted) throw new Error('page')
              const drawing = await drawSvg(svg)
              if (drawing.size) sizes.set(index, drawing.size)
              return drawing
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
  const [isStopped, setStopped] = useState(false)
  useEffect(() => {
    paper?.whenStopped(() => setStopped(true))
    return () => paper?.close()
  }, [paper])
  useEffect(() => {
    if (paper) onNote(isStopped ? t('너무 오래 걸려 그리기를 멈췄어요') : t('{0} / {1}쪽', page, paper.source.count))
  }, [paper, page, isStopped, onNote])
  if (!paper) return <PreviewNote loaded={loaded} />
  return <PageList source={paper.source} onPage={setPage} />
}
