// 아래 입력칸에 파일 경로를 "@경로"로 끼워 넣는다. (전문가형: 이어서 시킬 말을 쓰게)
// 경로만 보내고, "@경로" 모양은 입력칸이 지금 대상 탭 종류에 맞춰 만든다. (셸 탭이면 위험한 이름은 넣지 않는다)
const INSERT_EVENT = 'grizz:insert-input'

export function insertIntoInputBar(path: string): void {
  window.dispatchEvent(new CustomEvent<string>(INSERT_EVENT, { detail: path }))
}

export function onInsertIntoInputBar(listener: (path: string) => void): () => void {
  const handler = (event: Event): void => listener((event as CustomEvent<string>).detail)
  window.addEventListener(INSERT_EVENT, handler)
  return () => window.removeEventListener(INSERT_EVENT, handler)
}

// 음성 받아쓰기(F2)로 받은 글을 입력칸에 넣는다. (보내지는 않는다: 고친 뒤 Enter)
// 아래 터미널 입력칸 또는 오른쪽 Orchestrator 입력칸(그 지휘 탭의 것) 중 F2를 누를 때 고른 곳에 넣는다.
const DICTATION_EVENT = 'grizz:dictation'

/** terminal의 tabId: 말할 때 고른 탭 (화면이 아직 그 탭으로 바뀌는 중이어도 그 탭의 글에 넣는다). 없으면 지금 보이는 탭 */
export type DictationPlace = { kind: 'terminal'; tabId?: string } | { kind: 'orchestrator'; tabId: string }

interface DictationDetail {
  text: string
  place: DictationPlace
  /** 넣고 바로 보낸다 (설정: 받아쓴 뒤 바로 보내기) */
  send: boolean
}

/** 받아쓴 글을 넣는다. 받아 줄 입력칸이 없으면 false. */
export function insertDictation(text: string, place: DictationPlace = { kind: 'terminal' }, send = false): boolean {
  const event = new CustomEvent<DictationDetail>(DICTATION_EVENT, { detail: { text, place, send }, cancelable: true })
  // 입력칸이 받으면 preventDefault로 "받았다"고 알린다. (그러면 dispatchEvent가 false를 돌려준다)
  return !window.dispatchEvent(event)
}

/** accepts가 true인 곳으로 온 글만 받는다. (send: 넣고 바로 보내라) */
export function onDictation(accepts: (place: DictationPlace) => boolean, listener: (text: string, send: boolean, place: DictationPlace) => void): () => void {
  const handler = (event: Event): void => {
    const { text, place, send } = (event as CustomEvent<DictationDetail>).detail
    if (!accepts(place)) return
    event.preventDefault()
    listener(text, send, place)
  }
  window.addEventListener(DICTATION_EVENT, handler)
  return () => window.removeEventListener(DICTATION_EVENT, handler)
}

/**
 * 받아쓴 글을 넣은 입력칸으로 커서를 옮겨도 되는지.
 * 다른 글칸(이름 바꾸기·설정·다른 입력칸)에서 치고 있으면 빼앗지 않는다. 터미널에서 F2를 눌렀으면 옮긴다.
 */
export function mayTakeFocus(field: HTMLElement): boolean {
  const active = document.activeElement
  if (!active || active === document.body || active === field) return true
  if (active.classList.contains('xterm-helper-textarea')) return true
  const isTyping = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || (active instanceof HTMLElement && active.isContentEditable)
  return !isTyping
}

/** 붙여넣은 그림. 글이 함께 있으면(엑셀·워드에서 복사) 보통 글 붙여넣기로 두려고 null */
export function pastedImageOf(clipboard: Pick<DataTransfer, 'getData' | 'files'> | null): File | null {
  if (!clipboard || clipboard.getData('text/plain') !== '') return null
  return Array.from(clipboard.files).find((file) => file.type.startsWith('image/')) ?? null
}

/** 쓰던 글 뒤에 @경로를 붙이고 이어 쓸 수 있게 한 칸 띄운다. */
export function appendMention(current: string, mention: string): string {
  return current.trim() ? `${current.trimEnd()} ${mention} ` : `${mention} `
}
