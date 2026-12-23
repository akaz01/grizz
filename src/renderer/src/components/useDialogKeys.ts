// 겹쳐 뜨는 창(설정 · 단축키 도움말 · 바뀐 줄 보기)의 초점과 Esc
import { useEffect, useEffectEvent, useRef, type MouseEvent as ReactMouseEvent, type RefObject } from 'react'

// 화면을 덮는 창들 (나중에 연 것이 뒤). 맨 위 창만 Esc를 받는다.
let openModals: readonly symbol[] = []

/**
 * 열면 초점을 그 창으로 가져오고, 닫으면 있던 곳으로 돌려준다. Esc로 닫는다.
 * (초점이 터미널에 남아 있으면 Esc가 터미널 속 AI에게 가서 하던 일을 멈출 수 있다)
 * 돌려받은 ref를 창에 달고 tabIndex={-1}을 준다.
 * @param isModal 화면을 덮는 창이면 true. 그 사이 초점이 터미널로 옮겨 가도 Esc를 먼저 받는다.
 */
export function useDialogKeys<T extends HTMLElement>(onClose: () => void, isModal = true): RefObject<T | null> {
  const ref = useRef<T>(null)
  const close = useEffectEvent(onClose)

  useEffect(() => {
    const dialog = ref.current
    const previous = document.activeElement
    dialog?.focus()
    return () => {
      // 그 사이 사용자가 다른 곳(입력칸 등)을 눌러 옮겨 갔으면 그대로 둔다.
      const current = document.activeElement
      const isStillHere = !current || current === document.body || dialog?.contains(current)
      if (isStillHere && previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])

  useEffect(() => {
    const me = Symbol('dialog')
    if (isModal) openModals = [...openModals, me]
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return
      if (isModal) {
        if (openModals[openModals.length - 1] !== me) return
        event.preventDefault()
        event.stopImmediatePropagation()
      }
      close()
    }
    window.addEventListener('keydown', onKey, isModal)
    return () => {
      openModals = openModals.filter((other) => other !== me)
      window.removeEventListener('keydown', onKey, isModal)
    }
  }, [isModal])

  return ref
}

/** 창 바깥(배경)을 누르면 닫는다. 브라우저가 돌려준 초점을 다시 지우지 않게 기본 동작은 막는다. */
export function closeOnBackdrop(event: ReactMouseEvent, onClose: () => void): void {
  if (event.target !== event.currentTarget) return
  event.preventDefault()
  onClose()
}
