// 터미널의 링크를 "그냥 한 번" 눌렀을 때만 연다. (끌어서 고르거나 두 번 눌러 낱말을 고를 때는 열지 않는다)
import type { Terminal } from '@xterm/xterm'

/** 두 번 누르기인지 기다려 보는 시간 */
const DOUBLE_CLICK_MS = 300
/** 누른 자리에서 이보다 멀리 떨어져 떼면 끌기로 본다 (px) */
const DRAG_DISTANCE = 4

let press: { x: number; y: number } | null = null
let pending: ReturnType<typeof setTimeout> | undefined
let isWatching = false

/** 단추를 누른 자리를 기억한다. 마우스를 쓰는 프로그램에서는 xterm이 끌기를 알려 주지 않아서 직접 본다. */
export function watchPresses(): void {
  if (isWatching) return
  isWatching = true
  document.addEventListener(
    'mousedown',
    (event) => {
      press = { x: event.clientX, y: event.clientY }
      clearTimeout(pending) // 다시 누르면 두 번 누르기이므로 열지 않는다.
    },
    true
  )
}

function isDrag(event: MouseEvent): boolean {
  return press !== null && Math.hypot(event.clientX - press.x, event.clientY - press.y) > DRAG_DISTANCE
}

export function openOnClick(event: MouseEvent, term: Terminal, open: () => void): void {
  if (event.button !== 0 || event.detail > 1 || term.hasSelection() || isDrag(event)) return
  clearTimeout(pending)
  pending = setTimeout(() => {
    if (!term.hasSelection()) open()
  }, DOUBLE_CLICK_MS)
}
