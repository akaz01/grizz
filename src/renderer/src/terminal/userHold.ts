// 터미널에서 사용자가 자기 차례를 쥐었는지: 글을 쓰기 시작했거나(Enter 전) 하던 일을 멈췄다. (화면 없이 시험할 수 있게 따로 둔다)

const PASTE_START = '\x1b[200~'
const STOP_KEYS: readonly string[] = ['\x1b', '\x03']
/** 위·아래·오른쪽: 지난 글이나 추천 글을 입력칸에 불러올 수 있다 */
const ARROW_KEYS: readonly string[] = ['\x1b[A', '\x1b[B', '\x1b[C', '\x1bOA', '\x1bOB', '\x1bOC']

export const isArrowKey = (data: string): boolean => ARROW_KEYS.includes(data)

/** AI 입력칸에서 보내기가 아니라 줄만 바꾸는 Enter인지: Alt+Enter, 또는 \ 바로 뒤의 Enter */
export const isLineBreak = (data: string, previous: string): boolean => data === '\x1b\r' || (data === '\r' && previous.endsWith('\\'))

/**
 * @param data 터미널에 들어온 입력. 마우스·터미널의 자동 응답은 ESC로 시작한다
 * @param isAsking 허락 질문이나 메뉴가 떠 있는지 (그때 누른 글자는 답이지 쓰다 만 글이 아니다)
 */
export function isUserHold(data: string, isAsking: () => boolean): boolean {
  if (STOP_KEYS.includes(data)) return true
  const isWriting = data.startsWith(PASTE_START) || isArrowKey(data) || data === '\t' || (data[0] >= ' ' && data !== '\x7f')
  return isWriting && !isAsking()
}
