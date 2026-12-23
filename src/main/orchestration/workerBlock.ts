// 일꾼 화면 끝의 글로, AI가 사용량 한도나 로그인 문제로 멈췄는지 알아본다. 순수 함수라 앱 없이 시험할 수 있다.
// 문구는 AI마다 따로, 줄 첫머리에서만 본다: 일꾼이 고치던 코드나 설명에 같은 말이 있어도 걸리지 않게.
// 근거: Claude Code 문서(errors), Codex 공개 소스(protocol/src/error.rs, login), 설치된 agy의 글자.
import type { AgentKind } from '../../shared/settings'

/** limit: 사용량 한도 · login: 로그인이 풀림 */
export type BlockKind = 'limit' | 'login'

/** 빈 줄을 뺀 화면 끝 몇 줄만 본다 (지나간 글이 아니라 지금 멈춘 까닭) */
const TAIL_LINES = 20
/** 읽어 올 줄 수 (빈 줄이 섞여 있으므로 넉넉히) */
export const BLOCK_PEEK_LINES = 40

/** 줄 앞의 빈칸과, AI들이 알림 앞에 붙이는 그림 글자 (●·•는 AI의 말과 도구 줄에 붙으므로 넣지 않는다) */
const LEAD = String.raw`^[\s⎿└■⚠✗✘×│┃!]*`
const line = (text: string): RegExp => new RegExp(LEAD + text, 'i')

const PATTERNS: Readonly<Record<AgentKind, Readonly<Record<BlockKind, readonly RegExp[]>>>> = {
  claude: {
    limit: [
      // session limit · weekly limit · Opus limit · org's monthly usage limit …
      line(String.raw`You['’]ve (?:hit|reached) your (?:[\w'’-]+ ){0,4}limit\b`),
      line(String.raw`(?:\d+-hour |Usage )limit reached\b`),
      line(String.raw`Credit balance is too low`),
      // 한도에 걸렸을 때 뜨는 고르기 메뉴
      line(String.raw`(?:❯\s*)?\d\.\s*Stop and wait for limit to reset`)
    ],
    login: [
      line(String.raw`(?:Not logged in|Login expired|Session expired|OAuth token revoked|Authentication required)\b`),
      line(String.raw`Failed to authenticate\b`)
    ]
  },
  codex: {
    limit: [line(String.raw`You['’]ve hit your usage limit\b`), line(String.raw`You hit your spend cap\b`), line(String.raw`Your workspace is out of credits\b`)],
    login: [
      line(String.raw`Not logged in\b`),
      line(String.raw`Your (?:access token|authentication session) could not be refreshed\b`),
      line(String.raw`Please log out and sign in again\b`)
    ]
  },
  agy: {
    limit: [
      line(String.raw`You['’]ve reached your quota limit\b`),
      line(String.raw`(?:Model|Individual|Third-party) quota reached\b`),
      line(String.raw`Quota exhausted\b`),
      line(String.raw`\d+-hour (?:third-party )?usage limit reached\b`)
    ],
    login: [line(String.raw`not signed in(?:;|\.|\s*$)`), line(String.raw`(?:Your )?session (?:has )?expired(?: or (?:been )?revoked)?\b`)]
  }
}

/** 다시 일한 흔적: AI의 말·도구 줄, 일하는 중이라는 표시, 허락 질문. 한도 글보다 뒤에 있으면 그 글은 지나간 것이다 */
const ACTIVITY: readonly RegExp[] = [
  /^\s{0,2}[●⏺•]\s/,
  /\besc to interrupt\b/i,
  /^[\s│]*(?:Do you want to (?:proceed|make|create|run|allow)|Would you like to (?:run|make|apply)|Run this command\?|Allow \w+ (?:of|to) this file\?)/i
]

/** 이 AI의 화면 끝(lines)에서 마지막 소식이 막혔다는 글이면 그 까닭 (그 뒤에 다시 일했으면 null) */
export function blockOf(agent: AgentKind, lines: readonly string[]): BlockKind | null {
  const tail = lines.filter((text) => text.trim() !== '').slice(-TAIL_LINES)
  const { limit, login } = PATTERNS[agent]
  for (const text of tail.reverse()) {
    if (limit.some((pattern) => pattern.test(text))) return 'limit'
    if (login.some((pattern) => pattern.test(text))) return 'login'
    if (ACTIVITY.some((pattern) => pattern.test(text))) return null
  }
  return null
}
