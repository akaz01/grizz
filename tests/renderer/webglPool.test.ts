import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Pool = typeof import('../../src/renderer/src/terminal/webglPool')
let pool: Pool

class FakeTerminal {
  isAttached = false
  loads = 0
  private hasIt = false
  hasWebgl = (): boolean => this.hasIt
  loadWebgl = (): void => {
    this.hasIt = true
    this.loads++
  }
  unloadWebgl = (): void => {
    this.hasIt = false
  }
}
const make = (count: number): FakeTerminal[] => Array.from({ length: count }, () => new FakeTerminal())
/** 탭 하나만 보이게 옮긴다 */
function show(all: FakeTerminal[], next: FakeTerminal): void {
  for (const terminal of all) terminal.isAttached = terminal === next
  pool.acquireWebgl(next)
}
const accelerated = (all: FakeTerminal[]): number[] => all.flatMap((terminal, index) => (terminal.hasWebgl() ? [index] : []))

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  pool = await import('../../src/renderer/src/terminal/webglPool')
})
afterEach(() => void vi.useRealTimers())

describe('그래픽 가속 나눠 쓰기', () => {
  it('안 보이는 터미널의 가속은 잠시 뒤 내려놓고, 다시 보면 켠다', () => {
    const all = make(6)
    for (const terminal of all) show(all, terminal)
    vi.runAllTimers()
    expect(accelerated(all)).toEqual([5])
    show(all, all[2])
    expect(all[2].hasWebgl()).toBe(true)
  })

  it('탭을 빠르게 오가는 동안에는 내려놓지 않아 다시 켜지 않는다', () => {
    const all = make(3)
    for (let round = 0; round < 10; round++) {
      for (const terminal of all) show(all, terminal)
      vi.advanceTimersByTime(200)
    }
    expect(all.map((terminal) => terminal.loads)).toEqual([1, 1, 1])
  })

  it('화면에 보이는 터미널(격자)의 가속은 뺏지 않는다', () => {
    const all = make(8)
    for (const terminal of all) {
      terminal.isAttached = true
      pool.acquireWebgl(terminal)
    }
    vi.runAllTimers()
    expect(accelerated(all)).toHaveLength(8)
    // 격자를 닫고 하나만 보면 나머지는 내려놓는다.
    show(all, all[0])
    vi.runAllTimers()
    expect(accelerated(all)).toEqual([0])
  })

  it('한꺼번에 많이 봐도 브라우저 한도를 넘지 않는다', () => {
    const all = make(pool.MAX_WEBGL_TERMINALS + 3)
    for (const terminal of all) {
      terminal.isAttached = true
      pool.acquireWebgl(terminal)
    }
    expect(accelerated(all)).toHaveLength(pool.MAX_WEBGL_TERMINALS)
  })

  it('격자에서 가속을 못 받은 터미널은 자리가 나면 받는다', () => {
    const all = make(pool.MAX_WEBGL_TERMINALS + 2)
    for (const terminal of all) {
      terminal.isAttached = true
      pool.acquireWebgl(terminal)
    }
    // 앞의 하나를 닫는다: 남은 자리는 하나뿐이다.
    pool.forget(all[0])
    pool.releaseHiddenLater()
    vi.runAllTimers()
    expect(all.slice(-2).map((terminal) => terminal.hasWebgl())).toEqual([true, false])
  })

  it('터미널이 없는 화면으로 옮겨도 내려놓는다', () => {
    const all = make(1)
    show(all, all[0])
    vi.runAllTimers()
    all[0].isAttached = false
    pool.releaseHiddenLater()
    vi.runAllTimers()
    expect(accelerated(all)).toEqual([])
  })

  it('없앤 터미널은 잊는다', () => {
    const all = make(3)
    for (const terminal of all) show(all, terminal)
    pool.forget(all[1])
    const unload = vi.spyOn(all[1], 'unloadWebgl')
    vi.runAllTimers()
    expect(unload).not.toHaveBeenCalled()
  })
})
