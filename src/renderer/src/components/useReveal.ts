import { useEffect, useRef, type RefObject } from 'react'

/** 단축키로 옮겨 가도 지금 보는 줄(탭)이 목록 밖에 숨지 않게, 고른 순간에만 보이는 곳까지 넘긴다. */
export function useReveal<T extends HTMLElement>(isActive: boolean): RefObject<T | null> {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (isActive) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [isActive])
  return ref
}
