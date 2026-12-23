// 입력칸에서 보낸 말을 탭마다 기억해 두고, 빈 입력칸에서 ↑·↓로 다시 부른다.
// 앱을 끄면 사라진다. (비밀번호 등을 보낸 것이 파일에 남지 않게)
import type { KeyboardEvent } from 'react'

/** 탭마다 기억하는 개수 */
export const MAX_SENT = 50

interface TabHistory {
  /** 보낸 순서대로 */
  sent: readonly string[]
  /** 지금 불러와 보여 주는 것의 자리. 부르는 중이 아니면 null */
  at: number | null
}

let histories: ReadonlyMap<string, TabHistory> = new Map()

const EMPTY: TabHistory = { sent: [], at: null }

function put(tabId: string, history: TabHistory): void {
  histories = new Map([...histories, [tabId, history]])
}

export function rememberSent(tabId: string, typed: string): void {
  // 복사할 때 딸려 온 끝 줄바꿈까지 기억하면, 한 줄 높이 입력칸에서 빈 칸처럼 보여 옛 명령을 모르고 다시 보낼 수 있다.
  const text = typed.replace(/[\r\n]+$/, '')
  if (text.trim() === '') return
  const { sent } = histories.get(tabId) ?? EMPTY
  put(tabId, { sent: sent.at(-1) === text ? sent : [...sent, text].slice(-MAX_SENT), at: null })
}

export function forgetSentOfClosed(openTabIds: readonly string[]): void {
  histories = new Map([...histories].filter(([tabId]) => openTabIds.includes(tabId)))
}

/**
 * 입력칸에 넣을 글. 다시 부를 때가 아니면 null (커서를 옮기는 보통 화살표로 둔다).
 * 빈 칸이거나, 불러온 글을 고치지 않고 그대로 두었을 때만 부른다. (쓰던 글을 덮지 않게)
 */
export function recallSent(tabId: string, direction: 'older' | 'newer', current: string): string | null {
  const { sent, at } = histories.get(tabId) ?? EMPTY
  const isRecalled = at !== null && sent[at] === current
  if (!isRecalled && (current !== '' || direction === 'newer' || sent.length === 0)) return null
  // 더 옛것이 없으면: 여러 줄은 윗줄로 가게 보통 화살표로, 한 줄은 그대로 둔다.
  if (isRecalled && at === 0 && direction === 'older') return current.includes('\n') ? null : current
  const from = isRecalled ? at : sent.length
  const next = direction === 'older' ? from - 1 : from + 1
  put(tabId, { sent, at: next < sent.length ? next : null })
  return sent[next] ?? ''
}

/** 입력칸의 ↑·↓ 처리. 보낸 말을 불렀으면 true */
export function recallOnArrow(event: KeyboardEvent<HTMLTextAreaElement>, tabId: string, setText: (text: string) => void): boolean {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return false
  if (event.nativeEvent.isComposing || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false
  const field = event.currentTarget
  // 불러온 여러 줄 글 안에서 커서를 옮기는 중이면 보통 화살표로 둔다.
  if (field.selectionStart !== field.value.length) return false
  const text = recallSent(tabId, event.key === 'ArrowUp' ? 'older' : 'newer', field.value)
  if (text === null) return false
  event.preventDefault()
  setText(text)
  requestAnimationFrame(() => {
    field.setSelectionRange(field.value.length, field.value.length)
    field.scrollTop = field.scrollHeight
  })
  return true
}
