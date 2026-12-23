import { describe, expect, it } from 'vitest'
import { cpuPercentBetween, type CpuTimes } from '../../src/main/stats/systemStats'

const core = (idle: number, busy: number): CpuTimes => ({ idle, total: idle + busy })

describe('cpuPercentBetween', () => {
  it('두 시점 사이의 쉬지 않은 시간 비율을 계산한다', () => {
    const before = [core(1000, 0), core(1000, 0)]
    const after = [core(1050, 50), core(1100, 0)] // 1번 코어 50% · 2번 코어 0% → 전체 25%
    expect(cpuPercentBetween(before, after)).toBe(25)
  })

  it('시간이 흐르지 않았으면 0', () => {
    const same = [core(1000, 500)]
    expect(cpuPercentBetween(same, same)).toBe(0)
  })

  it('코어 수가 달라지면 0 (잘못된 계산을 하지 않음)', () => {
    expect(cpuPercentBetween([core(1, 1)], [core(2, 2), core(2, 2)])).toBe(0)
  })

  it('0~100 사이 정수로 맞춘다', () => {
    const value = cpuPercentBetween([core(0, 0)], [core(1, 2)])
    expect(value).toBe(67)
  })
})
