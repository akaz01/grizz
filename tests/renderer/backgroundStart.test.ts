// 메인이 "뒤에서 켜 달라"고 할 때: 돌던·끝난 셸을 다시 켜는 것은 보조 터미널뿐이다.
import { describe, expect, it } from 'vitest'
import { backgroundStartAction } from '../../src/renderer/src/terminal/backgroundStart'

describe('backgroundStartAction', () => {
  it('아직 켜지 않은 탭은 어떤 탭이든 켠다', () => {
    expect(backgroundStartAction('idle', false)).toBe('start')
    expect(backgroundStartAction('idle', true)).toBe('start')
  })

  it('켜는 중이면 그대로 둔다 (승인본은 그 시작이 꺼내 쓴다)', () => {
    expect(backgroundStartAction('starting', true)).toBe('skip')
    expect(backgroundStartAction('starting', false)).toBe('skip')
  })

  it('보조 터미널은 돌던·끝난·오류 난 셸을 비우고 새로 켠다', () => {
    for (const status of ['running', 'exited', 'error'] as const) expect(backgroundStartAction(status, true)).toBe('restart')
  })

  it('보통 탭·일꾼 탭은 돌던·끝난 셸을 이 신호로 끄거나 다시 켜지 않는다', () => {
    for (const status of ['running', 'exited', 'error'] as const) expect(backgroundStartAction(status, false)).toBe('skip')
  })
})
