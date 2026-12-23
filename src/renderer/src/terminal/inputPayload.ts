// 하단 입력창의 글을 터미널로 보낼 때의 규칙 (화면과 무관한 순수 함수라 테스트하기 쉽다)

const BRACKETED_PASTE_START = '\x1b[200~'
const BRACKETED_PASTE_END = '\x1b[201~'
// 줄바꿈(\n)과 탭(\t)을 뺀 제어 문자: 터미널 명령으로 해석될 수 있어 지운다.
const UNSAFE_CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

// Codex는 붙여넣기 뒤 100ms 안에 온 Enter를 줄바꿈으로 받는다(실측: 40ms 실패, 100ms부터 전송). 바쁠 때를 생각해 넉넉히.
const MIN_SUBMIT_DELAY_MS = 200
const MAX_SUBMIT_DELAY_MS = 1000
const DELAY_PER_CHAR_MS = 0.5

/** 제어 문자를 지우고 줄바꿈을 \n으로 통일한다. 끝의 빈 줄도 지운다. */
export function sanitizeInput(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(UNSAFE_CONTROL_CHARS, '')
    .replace(/\n+$/, '')
}

/**
 * 터미널에 실제로 보낼 글을 만든다.
 * - 받는 프로그램(Claude 등)이 괄호 붙여넣기를 켰으면: 여러 줄을 한 덩어리로 감싼다.
 * - 꺼져 있으면(일반 셸): 줄마다 Enter로 바꿔서, 한 줄씩 실행된다.
 */
export function buildPastePayload(text: string, bracketedPaste: boolean): string {
  const body = text.replace(/\n/g, '\r')
  return bracketedPaste ? `${BRACKETED_PASTE_START}${body}${BRACKETED_PASTE_END}` : body
}

/** 붙여 넣은 글이 다 처리될 시간을 주고 Enter를 보낸다. 글이 길수록 조금 더 기다린다. */
export function submitDelayFor(text: string): number {
  return Math.min(MAX_SUBMIT_DELAY_MS, MIN_SUBMIT_DELAY_MS + Math.ceil(text.length * DELAY_PER_CHAR_MS))
}
