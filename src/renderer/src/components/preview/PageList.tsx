// 종이 쪽들을 위에서 아래로 늘어놓는다 (한글·pdf). 보이는 쪽과 그 옆만 그리고, 멀어진 쪽은 지워 메모리를 돌려준다.
import { useEffect, useRef, useState } from 'react'
import { t } from '../../../../shared/i18n'

export interface PageSource {
  count: number
  /** 쪽 크기 (px, 화면 배율 100%일 때) */
  sizeOf(index: number): { width: number; height: number }
  /** 그 쪽을 holder 안에 그린다. 돌려준 함수를 부르면 쓰던 것을 놓아준다 */
  draw(index: number, holder: HTMLElement): Promise<() => void>
}

/** 자리를 만드는 최대 쪽 수 (쪽 수를 거짓으로 적은 작은 파일이 앱을 멈추지 않게) */
export const MAX_PAGES = 3000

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
        const middle = entries.find((entry) => entry.isIntersecting)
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
    let release: (() => void) | null = null
    let turn = 0
    const show = async (): Promise<void> => {
      const mine = ++turn
      try {
        const done = await source.draw(index, holder)
        // 그리는 사이에 멀어졌으면 바로 놓아준다
        if (mine === turn) release = done
        else done()
      } catch {
        if (mine === turn) setFailed(true)
      }
    }
    const hide = (): void => {
      turn++
      release?.()
      release = null
    }
    const observer = new IntersectionObserver(([entry]) => (entry.isIntersecting ? void show() : hide()), { root: holder.closest('.pages'), rootMargin: '100% 0px' })
    observer.observe(holder)
    return () => {
      observer.disconnect()
      hide()
    }
  }, [source, index])

  return (
    <div className="page" data-page={index + 1} style={{ width, aspectRatio: `${width} / ${height}` }} role="img" aria-label={t('{0}쪽', index + 1)}>
      <div ref={ref} className="page__body" />
      {isFailed && <p className="page__note">{t('이 쪽은 그리지 못했어요.')}</p>}
    </div>
  )
}
