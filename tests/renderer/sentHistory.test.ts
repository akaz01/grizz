import { beforeEach, describe, expect, it } from 'vitest'
import { forgetSentOfClosed, MAX_SENT, recallSent, rememberSent } from '../../src/renderer/src/state/sentHistory'

const older = (tabId: string, current: string): string | null => recallSent(tabId, 'older', current)
const newer = (tabId: string, current: string): string | null => recallSent(tabId, 'newer', current)

describe('보낸 말 다시 부르기', () => {
  beforeEach(() => forgetSentOfClosed([]))

  it('빈 칸에서 ↑를 누를 때마다 더 옛것을 부르고, 가장 옛것에서 멈춘다', () => {
    rememberSent('t1', '하나')
    rememberSent('t1', '둘')
    expect(older('t1', '')).toBe('둘')
    expect(older('t1', '둘')).toBe('하나')
    expect(older('t1', '하나')).toBe('하나')
  })

  it('↓로 되돌아오고, 가장 최근 것 다음은 빈 칸이다', () => {
    rememberSent('t1', '하나')
    rememberSent('t1', '둘')
    older('t1', '')
    older('t1', '둘')
    expect(newer('t1', '하나')).toBe('둘')
    expect(newer('t1', '둘')).toBe('')
    expect(newer('t1', '')).toBeNull()
  })

  it('쓰던 글이 있거나 부른 글을 고쳤으면 건드리지 않는다', () => {
    rememberSent('t1', '하나')
    expect(older('t1', '쓰던 글')).toBeNull()
    older('t1', '')
    expect(older('t1', '하나 고침')).toBeNull()
    expect(newer('t1', '하나 고침')).toBeNull()
  })

  it('탭마다 따로 기억하고, 보낸 것이 없으면 아무 일도 없다', () => {
    rememberSent('t1', '하나')
    expect(older('t2', '')).toBeNull()
  })

  it('같은 말을 잇달아 보내면 한 번만, 빈 글은 기억하지 않는다', () => {
    rememberSent('t1', '하나')
    rememberSent('t1', '계속해')
    rememberSent('t1', '계속해')
    rememberSent('t1', '  ')
    expect(older('t1', '')).toBe('계속해')
    expect(older('t1', '계속해')).toBe('하나')
  })

  it('다시 보내면 처음부터 찾는다', () => {
    rememberSent('t1', '하나')
    rememberSent('t1', '둘')
    older('t1', '')
    older('t1', '둘')
    rememberSent('t1', '하나')
    expect(older('t1', '')).toBe('하나')
    expect(older('t1', '하나')).toBe('둘')
  })

  it('너무 많으면 옛것부터 버린다', () => {
    for (let index = 0; index <= MAX_SENT; index++) rememberSent('t1', `말 ${index}`)
    let current = older('t1', '') ?? ''
    for (let index = 0; index < MAX_SENT; index++) current = older('t1', current) ?? ''
    expect(current).toBe('말 1')
  })

  it('복사할 때 딸려 온 끝 줄바꿈은 떼고 기억한다 (한 줄 입력칸에서 빈 칸처럼 보이지 않게)', () => {
    rememberSent('t1', 'npm run build\r\n\n')
    expect(older('t1', '')).toBe('npm run build')
  })

  it('가장 옛것이 여러 줄이면 ↑를 윗줄로 가는 보통 화살표로 둔다', () => {
    rememberSent('t1', '첫 줄\n둘째 줄')
    expect(older('t1', '')).toBe('첫 줄\n둘째 줄')
    expect(older('t1', '첫 줄\n둘째 줄')).toBeNull()
    expect(newer('t1', '첫 줄\n둘째 줄')).toBe('')
  })

  it('닫힌 탭의 것은 잊는다', () => {
    rememberSent('t1', '하나')
    rememberSent('t2', '둘')
    forgetSentOfClosed(['t2'])
    expect(older('t1', '')).toBeNull()
    expect(older('t2', '')).toBe('둘')
  })
})
