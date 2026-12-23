import { describe, expect, it } from 'vitest'
import { contextLevel, contextText } from '../../src/renderer/src/state/contextText'
import { BEAR_SCENES, nextBear, scenePosition, type BearState } from '../../src/renderer/src/state/pcBear'

const stats = (cpuPercent: number, memory = 40) => ({ cpuPercent, usedMemBytes: memory, totalMemBytes: 100 })
/** 같은 값이 이어질 때 마지막 상태 */
const settle = (before: BearState | null, cpu: number, memory = 40): BearState =>
  Array.from({ length: 12 }).reduce<BearState>((bear) => nextBear(bear, stats(cpu, memory)), before ?? nextBear(null, stats(cpu, memory)))

describe('컴퓨터 상태 곰돌이', () => {
  it('CPU가 바쁠수록 자다가, 깨고, 손을 흔들고, 두 팔을 든다', () => {
    expect([5, 30, 60, 95].map((cpu) => nextBear(null, stats(cpu)).mood)).toEqual([0, 1, 2, 3])
  })

  it('메모리가 찰수록 배가 불러 온다', () => {
    expect([40, 70, 90].map((memory) => nextBear(null, stats(5, memory)).belly)).toEqual([0, 1, 2])
  })

  it('한 번 튄 CPU에는 놀라지 않고, 계속 바쁘면 바뀐다', () => {
    const calm = settle(null, 5)
    expect(nextBear(calm, stats(100)).mood).toBeLessThan(2)
    expect(settle(calm, 100).mood).toBe(3)
  })

  it('경계 근처에서 오르내려도 자꾸 바뀌지 않는다', () => {
    const busy = settle(null, 52)
    expect(busy.mood).toBe(2)
    expect(settle(busy, 45).mood).toBe(2)
    expect(settle(busy, 38).mood).toBe(1)
    expect(settle(settle(null, 5, 86), 5, 80).belly).toBe(2)
    expect(settle(settle(null, 5, 86), 5, 70).belly).toBe(1)
  })

  it('자는 곰은 장면이 하나뿐이고(움직이지 않음), 모든 장면이 그림 안에 있다', () => {
    expect(BEAR_SCENES[0]).toHaveLength(1)
    const scenes = Object.values(BEAR_SCENES).flat()
    expect(scenes.every(({ frame }) => frame >= 0 && frame < 10)).toBe(true)
    // 가장 바쁠 때도 1초에 그림을 바꾸는 것은 몇 번뿐이다.
    expect(scenes.slice(1).every(({ ms }) => ms >= 160)).toBe(true)
    expect([scenePosition(0, 0), scenePosition(9, 2), scenePosition(0, 1)]).toEqual(['0% 0%', '100% 100%', '0% 50%'])
  })
})

describe('context 고리의 글', () => {
  it('어림값은 "약"을 붙이고, 많이 차면 색 단계가 오른다', () => {
    const codex = { usedTokens: 27_785, limitTokens: 475_000, isEstimate: false }
    const claude = { usedTokens: 298_870, limitTokens: 368_000, isEstimate: true }
    expect(contextText(codex)).toBe('context 6% 참 (3만 / 48만 토큰)')
    expect(contextText(claude)).toContain('context 약 81% 참 (30만 / 약 37만 토큰)')
    expect([codex, claude, { ...claude, usedTokens: 500_000 }].map(contextLevel)).toEqual(['ok', 'warn', 'danger'])
  })
})
