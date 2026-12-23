import type { Terminal } from '@xterm/xterm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { findLabel, MAX_MATCHES, NOTHING_FOUND, TerminalSearch } from '../../src/renderer/src/terminal/terminalSearch'

interface FakeAddon {
  findPrevious: ReturnType<typeof vi.fn>
  findNext: ReturnType<typeof vi.fn>
  dispose: ReturnType<typeof vi.fn>
  report(index: number, count: number): void
}

const fake = vi.hoisted(() => ({ addons: [] as unknown[] }))
const addons = fake.addons as FakeAddon[]

vi.mock('@xterm/addon-search', () => ({
  SearchAddon: class {
    private listener: (event: { resultIndex: number; resultCount: number }) => void = () => {}
    findPrevious = vi.fn(() => true)
    findNext = vi.fn(() => true)
    dispose = vi.fn()
    constructor() {
      fake.addons.push(this)
    }
    onDidChangeResults(listener: (event: { resultIndex: number; resultCount: number }) => void): void {
      this.listener = listener
    }
    report(resultIndex: number, resultCount: number): void {
      this.listener({ resultIndex, resultCount })
    }
  }
}))

function setup() {
  let onSelection = (): void => {}
  const mouse = new Map<string, (event: unknown) => void>()
  const term = {
    loadAddon: vi.fn(),
    clearSelection: vi.fn(),
    hasSelection: vi.fn(() => true),
    onSelectionChange: (listener: () => void) => {
      onSelection = listener
      return { dispose: vi.fn() }
    },
    element: {
      addEventListener: (name: string, listener: (event: unknown) => void) => mouse.set(name, listener),
      removeEventListener: (name: string) => mouse.delete(name)
    }
  }
  const alive = { value: true }
  const onResult = vi.fn()
  const search = new TerminalSearch(term as unknown as Terminal, onResult, () => alive.value)
  return { search, term, alive, onResult, mouse, selectByHand: () => onSelection() }
}

beforeEach(() => {
  addons.length = 0
  vi.stubGlobal('Element', class {})
})

describe('찾은 개수 표시', () => {
  it('찾을 글이 없으면 아무것도 보이지 않는다', () => {
    expect(findLabel('', NOTHING_FOUND)).toBe('')
  })

  it('몇 번째인지와 모두 몇 개인지 보인다', () => {
    expect(findLabel('로그인', { index: 2, count: 5 })).toBe('3/5')
  })

  it('없으면 없다고 한다', () => {
    expect(findLabel('로그인', NOTHING_FOUND)).toBe('없음')
  })

  it('너무 많으면 +를 붙이고, 몇 번째인지 모르면 개수만 보인다', () => {
    expect(findLabel('e', { index: 4, count: MAX_MATCHES })).toBe(`5/${MAX_MATCHES}+`)
    expect(findLabel('e', { index: -1, count: MAX_MATCHES })).toBe(`${MAX_MATCHES}+`)
  })
})

describe('터미널에서 찾기', () => {
  it('찾기 전에는 부품을 붙이지 않는다', () => {
    setup()
    expect(addons).toHaveLength(0)
  })

  it('찾기가 고른 글과 사람이 고른 글을 구분한다', () => {
    const { search, selectByHand } = setup()
    search.find('오류')
    addons[0]?.report(0, 1)
    expect(search.ownsSelection).toBe(true)
    selectByHand()
    expect(search.ownsSelection).toBe(false)
  })

  it('터미널을 왼쪽 단추로 누르면 부품을 떼고, 다음에 찾을 때 새로 붙인다', () => {
    const { search, mouse } = setup()
    search.find('오류')
    mouse.get('mousedown')?.({ button: 2, target: null })
    expect(addons[0]?.dispose).not.toHaveBeenCalled()
    mouse.get('mousedown')?.({ button: 0, target: null })
    expect(addons[0]?.dispose).toHaveBeenCalledOnce()
    search.move('오류', 'newer')
    expect(addons).toHaveLength(2)
    expect(addons[1]?.findNext).toHaveBeenCalledOnce()
  })

  it('테마가 바뀌면 옛 색으로 칠한 것을 떼고, 다음에 찾을 때 새 색으로 칠한다', () => {
    const { search } = setup()
    search.clearMarks() // 아직 찾지 않았으면 아무 일도 없다
    search.find('오류')
    search.clearMarks()
    expect(addons[0]?.dispose).toHaveBeenCalledOnce()
    search.move('오류', 'older')
    expect(addons).toHaveLength(2)
  })

  it('끝 줄에서 시작해 못 찾으면 한 번 더 찾는다', () => {
    const { search } = setup()
    search.find('오류')
    const addon = addons[0]!
    addon.findPrevious.mockClear()
    addon.findPrevious.mockReturnValueOnce(false)
    search.move('오류', 'older')
    expect(addon.findPrevious).toHaveBeenCalledTimes(2)
  })

  it('찾을 글을 비우면 부품을 떼고 결과를 비운다', () => {
    const { search, onResult } = setup()
    search.find('오류')
    search.find('')
    expect(addons[0]?.dispose).toHaveBeenCalledOnce()
    expect(onResult).toHaveBeenLastCalledWith(NOTHING_FOUND)
  })

  it('닫을 때 찾기가 고른 글만 풀고, 사람이 고른 글은 그대로 둔다', () => {
    const byHand = setup()
    byHand.search.find('오류')
    addons[0]?.report(0, 1)
    byHand.selectByHand()
    byHand.term.clearSelection.mockClear()
    byHand.search.close()
    expect(byHand.term.clearSelection).not.toHaveBeenCalled()

    const byFind = setup()
    byFind.search.find('오류')
    addons[1]?.report(0, 1)
    byFind.term.clearSelection.mockClear()
    byFind.search.close()
    expect(byFind.term.clearSelection).toHaveBeenCalledOnce()
    expect(byFind.mouse.size).toBe(0)
  })

  it('터미널이 이미 없어졌으면 건드리지 않는다', () => {
    const { search, term, alive } = setup()
    alive.value = false
    search.find('오류')
    search.move('오류', 'older')
    search.close()
    expect(addons).toHaveLength(0)
    expect(term.clearSelection).not.toHaveBeenCalled()
  })
})
