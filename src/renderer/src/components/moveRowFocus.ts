import type { KeyboardEvent } from 'react'

/** 목록의 줄에서 ↑↓: 옆 터미널로 초점만 옮긴다. (가는 것은 Enter) */
export function moveRowFocus(event: KeyboardEvent<HTMLButtonElement>): void {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  event.preventDefault()
  const rows = [...(event.currentTarget.closest('.sidebar__list')?.querySelectorAll<HTMLButtonElement>('button.session__open') ?? [])]
  rows[rows.indexOf(event.currentTarget) + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
}
