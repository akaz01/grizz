// 종이 쪽들을 위에서 아래로 늘어놓는다 (한글·pdf). 보이는 쪽과 그 옆만 그리고, 멀어진 쪽은 지워 메모리를 돌려준다.
import { useEffect, useRef, useState } from 'react'
import { t } from '../../../../shared/i18n'

export interface PageSource {
  count: number
  /** 쪽 크기 (px, 화면 배율 100%일 때) */
  sizeOf(index: number): { width: number; height: number }
  /** 그 쪽의 그림을 만든다. (화면에 끼우는 것은 Page가 한다) signal: 그 사이에 필요 없어졌다 */
  draw(index: number, signal: AbortSignal): Promise<Drawing>
}

export interface Drawing {
  element: HTMLElement
  /** 그리면서 알게 된 실제 쪽 크기 */
  size: { width: number; height: number } | null
  /** 쓰던 것을 놓아준다 */
  release(): void
}

/** 자리를 만드는 최대 쪽 수 (쪽 수를 거짓으로 적은 작은 파일이 앱을 멈추지 않게) */
export const MAX_PAGES = 3000

/** 보이고 숨기는 사이에 그리기가 엇갈려 끝나도 마지막 것만 끼운다. 나머지는 만들자마자 놓아준다. */
export function keepLatest(draw: (signal: AbortSignal) => Promise<Drawing>, place: (drawing: Drawing) => void, onFail: () => void): { show(): void; hide(): void } {
  let current: AbortController | null = null
  let placed: Drawing | null = null
  const run = async (mine: AbortController): Promise<void> => {
    try {
      const drawing = await draw(mine.signal)
      if (mine.signal.aborted) return drawing.release()
      placed = drawing
      place(drawing)
    } catch {
      if (!mine.signal.aborted) onFail()
    }
  }
  return {
    show: () => {
      // 이미 그렸거나 그리는 중이다
      if (current) return
      current = new AbortController()
      void run(current)
    },
    hide: () => {
      current?.abort()
      current = null
      placed?.release()
      placed = null
    }
  }
}

interface PageListProps {
  source: PageSource
  /** 지금 보고 있는 쪽 (1부터) */
  onPage(page: number): void
}

export function PageList({ source, onPage }: PageListProps) {
  const rootRef = useRef<HTMLDivElement>(null)

  // 가운데에 걸친 쪽의 번호를 알린다. (스크롤할 때마다 계산하지 않고, 쪽이 가운데 선을 지날 때만)
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        // 빠르게 넘기면 알림이 쌓여 온다: 마지막 것이 지금 쪽이다
        const middle = entries.findLast((entry) => entry.isIntersecting)
        if (middle) onPage(Number((middle.target as HTMLElement).dataset.page))
      },
      { root: rootRef.current, rootMargin: '-50% 0px -50% 0px' }
    )
    for (const page of rootRef.current?.children ?? []) observer.observe(page)
    return () => observer.disconnect()
  }, [source, onPage])

  return (
    <div className="pages" ref={rootRef}>
      {Array.from({ length: source.count }, (_, index) => (
        <Page key={index} source={source} index={index} />
      ))}
    </div>
  )
}

function Page({ source, index }: { source: PageSource; index: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [isFailed, setFailed] = useState(false)
  const { width, height } = source.sizeOf(index)

  useEffect(() => {
    const holder = ref.current
    if (!holder) return
    const page = keepLatest(
      (signal) => source.draw(index, signal),
      ({ element, size }) => {
        if (size && holder.parentElement) Object.assign(holder.parentElement.style, { width: `${size.width}px`, aspectRatio: `${size.width} / ${size.height}` })
        holder.replaceChildren(element)
        setFailed(false)
      },
      () => setFailed(true)
    )
    const observer = new IntersectionObserver((entries) => (entries.at(-1)?.isIntersecting ? page.show() : page.hide()), { root: holder.closest('.pages'), rootMargin: '100% 0px' })
    observer.observe(holder)
    return () => {
      observer.disconnect()
      page.hide()
    }
  }, [source, index])

  return (
    <div className="page" data-page={index + 1} style={{ width, aspectRatio: `${width} / ${height}` }} role="img" aria-label={t('{0}쪽', index + 1)}>
      <div ref={ref} className="page__body" />
      {isFailed && <p className="page__note">{t('이 쪽은 그리지 못했어요.')}</p>}
    </div>
  )
}
