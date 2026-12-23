// 메인의 부탁에 어떤 탭이 응하는지: 일꾼은 모두, 보조 터미널은 화면 읽기만, 나머지는 응하지 않는다.
import { describe, expect, it } from 'vitest'
import { bridgeRefusal } from '../../src/renderer/src/terminal/bridgePolicy'

describe('bridgeRefusal', () => {
  it('일꾼 탭은 읽기·보내기·멈추기 모두 받는다', () => {
    for (const kind of ['peek', 'send', 'interrupt'] as const) expect(bridgeRefusal('worker', kind)).toBeNull()
  })

  it('보조 터미널은 화면 읽기만 받고 글 보내기·멈추기는 거절한다', () => {
    expect(bridgeRefusal('helper', 'peek')).toBeNull()
    expect(bridgeRefusal('helper', 'send')).toMatch(/only reading/)
    expect(bridgeRefusal('helper', 'interrupt')).toMatch(/only reading/)
  })

  it('소식 알리기(wake)는 지휘자 탭만 받는다', () => {
    expect(bridgeRefusal('orchestrator', 'wake')).toBeNull()
    for (const role of ['worker', 'helper', undefined] as const) expect(bridgeRefusal(role, 'wake')).not.toBeNull()
  })

  it('지휘자 탭은 그 밖의 부탁을, 사용자의 보통 탭은 아무것도 받지 않는다', () => {
    for (const kind of ['peek', 'send', 'interrupt'] as const) {
      expect(bridgeRefusal('orchestrator', kind)).not.toBeNull()
      expect(bridgeRefusal(undefined, kind)).not.toBeNull()
    }
  })
})
