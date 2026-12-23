import { describe, expect, it } from 'vitest'
import { moveBefore } from '../../src/renderer/src/state/reorder'

describe('끌어서 순서 바꾸기', () => {
  it('끈 것을 놓은 자리 앞으로 옮긴다', () => {
    expect(moveBefore(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b'])
    expect(moveBefore(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'a', 'c'])
  })

  it('제자리이거나 목록에 없는 것이면 바꾸지 않는다', () => {
    expect(moveBefore(['a', 'b'], 'a', 'a')).toBeNull()
    expect(moveBefore(['a', 'b'], 'x', 'a')).toBeNull()
    expect(moveBefore(['a', 'b'], 'a', 'x')).toBeNull()
  })

  it('받은 목록은 그대로 둔다', () => {
    const ids = ['a', 'b']
    moveBefore(ids, 'b', 'a')
    expect(ids).toEqual(['a', 'b'])
  })
})
