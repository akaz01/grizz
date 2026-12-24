// 우편함 요청 확인: 파일에는 토큰 대신 서명(HMAC)만 적혀 있다.
// 같은 프로젝트 폴더를 읽을 수 있는 다른 프로그램이 파일을 엿봐도 토큰을 얻지 못하게 하기 위해서다.
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Result } from '../../shared/ipc'
import { mailboxSigningText, type ControlResponse, type MailboxEnvelope } from '../../shared/control'
import type { ControlTokens } from './controlTokens'

/** 이 시간보다 오래되었거나 미래에서 온 요청은 받지 않는다. */
const MAX_CLOCK_SKEW_MS = 2 * 60_000
const NONCE_PATTERN = /^[0-9a-f]{32}$/
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const MAC_PATTERN = /^[0-9a-f]{64}$/

export function signEnvelope(token: string, envelope: Omit<MailboxEnvelope, 'mac'>): string {
  return createHmac('sha256', token).update(mailboxSigningText(envelope)).digest('hex')
}

/**
 * 우편함 응답 서명: 같은 폴더에 쓸 수 있는 다른 프로그램이 가짜 응답(.res)을 먼저 써 두어도
 * mterm이 믿지 않게, 응답에도 요청한 탭의 토큰으로 서명한다.
 */
export function signReply(token: string, nonce: string, body: string): string {
  return createHmac('sha256', token).update(`${nonce}\n${body}`).digest('hex')
}

/** 응답 파일 내용 { body, mac? } 확인. 서명이 맞으면 응답, 서명 없는 거절 응답이면 그대로, 아니면 null(믿지 않음). */
export function readSignedReply(fileText: string, token: string, nonce: string): ControlResponse | null {
  let raw: unknown
  try {
    raw = JSON.parse(fileText)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null) return null
  const { body, mac } = raw as Record<string, unknown>
  if (typeof body !== 'string') return null
  let response: ControlResponse
  try {
    response = JSON.parse(body) as ControlResponse
  } catch {
    return null
  }
  if (typeof mac !== 'string') {
    // 토큰을 확인하지 못한 요청에 대한 거절은 서명 없이 온다. 거절만 받아들인다. (성공은 서명이 있어야 한다)
    return response.ok === false ? response : null
  }
  const expected = Buffer.from(signReply(token, nonce, body), 'hex')
  const actual = Buffer.from(mac, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected) ? response : null
}

function parseEnvelope(line: string): MailboxEnvelope | null {
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (typeof value.tabId !== 'string' || !ID_PATTERN.test(value.tabId)) return null
  if (typeof value.nonce !== 'string' || !NONCE_PATTERN.test(value.nonce)) return null
  if (typeof value.ts !== 'number' || !Number.isFinite(value.ts)) return null
  if (typeof value.body !== 'string' || typeof value.mac !== 'string' || !MAC_PATTERN.test(value.mac)) return null
  return { tabId: value.tabId, nonce: value.nonce, ts: value.ts, body: value.body, mac: value.mac }
}

/** 서명을 확인하고, 통과하면 통로(pipe)와 같은 모양의 요청 한 줄 {token, command, args}로 바꾼다. */
export class MailboxVerifier {
  /** 이미 쓴 nonce (같은 요청을 다시 보내지 못하게), 값은 받은 시각 */
  private readonly seen = new Map<string, number>()

  constructor(
    private readonly tokens: ControlTokens,
    private readonly now: () => number = Date.now
  ) {}

  /** 모양은 맞지만 이 앱의 탭이 서명한 것이 아님: 같은 프로젝트를 연 다른 Grizz에 보낸 요청일 수 있다. */
  isForeign(line: string): boolean {
    const envelope = parseEnvelope(line)
    return envelope !== null && this.tokenOf(envelope) === undefined
  }

  private tokenOf(envelope: MailboxEnvelope): string | undefined {
    const expected = Buffer.from(envelope.mac, 'hex')
    return this.tokens.tokensOfTab(envelope.tabId).find((candidate) => {
      const actual = Buffer.from(signEnvelope(candidate, envelope), 'hex')
      return actual.length === expected.length && timingSafeEqual(actual, expected)
    })
  }

  /** 확인되면 { line: 통로와 같은 요청 한 줄, token, nonce } — 응답에 서명할 때 token·nonce를 쓴다. */
  verify(line: string): Result<{ line: string; token: string; nonce: string }> {
    const envelope = parseEnvelope(line)
    if (!envelope) return { ok: false, error: 'malformed mailbox request' }
    const now = this.now()
    this.forgetOld(now)
    if (Math.abs(now - envelope.ts) > MAX_CLOCK_SKEW_MS) return { ok: false, error: 'mailbox request is too old' }
    if (this.seen.has(envelope.nonce)) return { ok: false, error: 'mailbox request was already used' }
    const token = this.tokenOf(envelope)
    if (!token) return { ok: false, error: 'unknown or expired token (is this tab still open?)' }
    this.seen.set(envelope.nonce, now)
    let body: unknown
    try {
      body = JSON.parse(envelope.body)
    } catch {
      return { ok: false, error: 'malformed mailbox request' }
    }
    if (typeof body !== 'object' || body === null) return { ok: false, error: 'malformed mailbox request' }
    const { command, args } = body as Record<string, unknown>
    return { ok: true, data: { line: JSON.stringify({ token, command, args }), token, nonce: envelope.nonce } }
  }

  private forgetOld(now: number): void {
    for (const [nonce, at] of this.seen) if (now - at > MAX_CLOCK_SKEW_MS * 2) this.seen.delete(nonce)
  }
}
