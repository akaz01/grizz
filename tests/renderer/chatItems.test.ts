import { IS_MAC } from '../../src/shared/platform'
import { describe, expect, it } from 'vitest'
import type { ChatEvent } from '../../src/shared/chat'
import { applyChatEvent, chatFromHistory, EMPTY_CHAT, hasPendingPermission, turnEndOf, MAX_ITEMS } from '../../src/renderer/src/state/chatItems'

const run = (events: ChatEvent[]) => events.reduce(applyChatEvent, EMPTY_CHAT)

describe('채팅 말풍선 만들기', () => {
  it('앱이 깨우면 말풍선 없이 새 답이 시작되고, 앞 답의 오류는 새 답의 끝으로 읽지 않는다', () => {
    const before = run([{ type: 'user', text: '시작' }, { type: 'turn-end', isError: true, errorText: '한도' }])
    const woken = applyChatEvent(before, { type: 'wake' })
    expect(woken.items).toEqual(before.items)
    expect(turnEndOf(woken)).toEqual({ isError: false, text: null })
    expect(turnEndOf(applyChatEvent(woken, { type: 'text', text: '확인했어요' }))).toEqual({ isError: false, text: '확인했어요' })
  })

  it('흘러나오는 글자 조각을 한 말풍선에 모으고, 완성된 글로 바꾼다', () => {
    const streaming = run([{ type: 'user', text: '안녕' }, { type: 'delta', text: '반' }, { type: 'delta', text: '가워' }])
    expect(streaming.items.at(-1)).toMatchObject({ kind: 'assistant', text: '반가워', isStreaming: true })
    const done = applyChatEvent(streaming, { type: 'text', text: '반가워요' })
    expect(done.items).toHaveLength(2)
    expect(done.items.at(-1)).toMatchObject({ kind: 'assistant', text: '반가워요', isStreaming: false })
  })

  it('자동으로 수락한 일은 그 일의 줄에 표시하고, 줄이 없으면 한 줄로 남긴다', () => {
    const state = run([
      { type: 'tool', id: 'a', name: 'PowerShell', summary: 'npm test' },
      { type: 'auto-accepted', summary: 'npm test' },
      { type: 'auto-accepted', summary: '일꾼 띄우기: T1 제목' }
    ])
    expect(state.items).toHaveLength(2)
    expect(state.items[0]).toMatchObject({ kind: 'tool', isAccepted: true })
    expect(state.items[1]).toMatchObject({ kind: 'notice', text: '✓ 자동으로 수락 · 일꾼 띄우기: T1 제목' })
    expect(hasPendingPermission(state)).toBe(false)
  })

  it('조각 없이 온 글은 새 말풍선이 된다', () => {
    expect(run([{ type: 'text', text: '바로 온 글' }]).items).toEqual([{ kind: 'assistant', id: 1, text: '바로 온 글', isStreaming: false }])
  })

  it('도구 사용에 결과를 붙인다', () => {
    const state = run([
      { type: 'tool', id: 'toolu_1', name: 'PowerShell', summary: 'mterm status' },
      { type: 'tool-result', toolUseId: 'toolu_1', isError: false, preview: 'ok' }
    ])
    expect(state.items[0]).toMatchObject({ kind: 'tool', summary: 'mterm status', result: { isError: false, preview: 'ok' } })
  })

  it('허락 요청 카드는 답하면 결과를 남기고, 답 전에는 "허락 필요"로 센다', () => {
    const permission = { requestId: 'p1', toolName: 'Write', summary: 'a.txt', detail: 'hi', canAllowAlways: true, isDetailImportant: false }
    const asked = run([{ type: 'permission', permission }])
    expect(hasPendingPermission(asked)).toBe(true)
    const answered = applyChatEvent(asked, { type: 'permission-done', requestId: 'p1', decision: 'allow' })
    expect(hasPendingPermission(answered)).toBe(false)
    expect(answered.items[0]).toMatchObject({ kind: 'permission', decision: 'allow' })
  })

  it('도중에 멈추거나 실패해도 받은 글은 남기고, 오류와 로그인 안내를 보여 준다', () => {
    const state = run([
      { type: 'delta', text: '하던 말' },
      { type: 'turn-end', isError: true, errorText: 'Please run /login', needsLogin: true }
    ])
    expect(state.items[0]).toMatchObject({ kind: 'assistant', text: '하던 말', isStreaming: false })
    expect(state.items[1]).toMatchObject({ kind: 'notice', tone: 'error', needsLogin: true })
    expect((state.items[1] as { text: string }).text).toContain(IS_MAC ? '터미널에서 claude' : 'PowerShell에서 claude')
  })

  it('상태와 모델을 기억한다', () => {
    const state = run([
      { type: 'status', status: 'starting' },
      { type: 'ready', sessionId: 's', model: 'claude-haiku-5-5' },
      { type: 'status', status: 'busy' },
      { type: 'model', model: 'claude-sonnet-5-5' }
    ])
    expect(state.status).toBe('busy')
    expect(state.model).toBe('claude-sonnet-5-5')
    expect(state.items.at(-1)).toMatchObject({ kind: 'notice', text: '모델을 claude-sonnet-5-5(으)로 바꿨어요.' })
  })

  it('말풍선이 너무 많으면 앞부분부터 버린다 (렉 방지)', () => {
    const events: ChatEvent[] = Array.from({ length: MAX_ITEMS + 10 }, (_, index) => ({ type: 'user', text: `m${index}` }))
    const state = run(events)
    expect(state.items).toHaveLength(MAX_ITEMS)
    expect(state.items[0]).toMatchObject({ text: 'm10' })
  })

  it('일이 끝나면 이번에 시킨 일의 마지막 답을, 오류로 멈췄으면 그 오류를 읽는다', () => {
    const asked: ChatEvent[] = [{ type: 'user', text: '앞 일' }, { type: 'text', text: '앞 답' }, { type: 'user', text: '새 일' }]
    expect(turnEndOf(run(asked))).toEqual({ isError: false, text: null })
    expect(turnEndOf(run([...asked, { type: 'text', text: '살펴볼게요' }, { type: 'text', text: '다 됐어요' }]))).toEqual({ isError: false, text: '다 됐어요' })
    expect(turnEndOf(run([...asked, { type: 'text', text: '음' }, { type: 'turn-end', isError: true, errorText: '한도' }]))).toEqual({ isError: true, text: '한도' })
    expect(turnEndOf(run(asked), '꺼졌어요')).toEqual({ isError: true, text: '꺼졌어요' })
  })

  it('기록으로 다시 만들 때 지금 상태를 쓴다', () => {
    const state = chatFromHistory('idle', [{ type: 'status', status: 'busy' }, { type: 'user', text: 'x' }])
    expect(state.status).toBe('idle')
    expect(state.items).toHaveLength(1)
  })
})
