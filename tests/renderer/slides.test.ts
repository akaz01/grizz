import { describe, expect, it } from 'vitest'
import { gradientCss, pickPlaceholder, withLuminance } from '../../src/renderer/src/preview/slides'

describe('발표 자료의 자리표시자', () => {
  const layout = [
    { type: 'title', index: null },
    { type: 'body', index: '1' },
    { type: 'body', index: '2' },
    { type: 'pic', index: '13' }
  ]

  it('번호(idx)가 같은 것을 먼저 고른다', () => {
    expect(pickPlaceholder(layout, 'body', '2')).toBe(2)
    expect(pickPlaceholder(layout, 'body', '13')).toBe(3)
  })

  it('같은 번호가 없을 때만 종류로 찾는다', () => {
    expect(pickPlaceholder(layout, 'body', '7')).toBe(1)
    expect(pickPlaceholder(layout, 'ctrTitle', null)).toBe(0)
    expect(pickPlaceholder(layout, 'dt', '10')).toBe(-1)
  })
})

describe('발표 자료의 색', () => {
  it('밝기 바꾸기(lumMod·lumOff)를 계산한다', () => {
    // 파워포인트의 "검정, 25% 더 밝게"와 "흰색, 15% 더 어둡게"
    expect(withLuminance('000000', 0.75, 0.25)).toBe('404040')
    expect(withLuminance('ffffff', 0.85, 0)).toBe('d9d9d9')
    expect(withLuminance('4472c4', 1, 0)).toBe('4472c4')
  })

  it('색조는 지키고 밝기만 바꾼다', () => {
    const darker = withLuminance('4472c4', 0.75, 0)
    const [red, green, blue] = [0, 2, 4].map((at) => Number.parseInt(darker.slice(at, at + 2), 16))
    expect(blue).toBeGreaterThan(green)
    expect(green).toBeGreaterThan(red)
    expect(blue).toBeLessThan(0xc4)
  })

  it('그라데이션 채우기를 CSS로 옮긴다', () => {
    expect(gradientCss([{ at: 0, color: '#000000' }, { at: 1, color: '#ffffff' }], 90)).toBe('linear-gradient(180deg, #000000 0%, #ffffff 100%)')
    expect(gradientCss([{ at: 0.5, color: '#112233' }], 0)).toBe('#112233')
  })
})
