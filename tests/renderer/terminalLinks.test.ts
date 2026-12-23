import type { IBuffer, ILink, Terminal } from '@xterm/xterm'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchPresses } from '../../src/renderer/src/terminal/linkClick'
import { findPathCandidates, findUrls, readLogicalLine, TerminalLinkProvider, type FileLinks } from '../../src/renderer/src/terminal/terminalLinks'

const urlsIn = (line: string): string[] => findUrls(line).map((span) => span.text)
const pathsIn = (line: string): string[] => findPathCandidates(line).map((span) => span.text)

const COLS = 20
/** 글을 화면 폭에 맞춰 접은 가짜 화면 (한글은 두 칸) */
function screen(text: string, cols = COLS): IBuffer {
  const rows: { chars: string; width: number }[][] = [[]]
  for (const char of text) {
    const width = /[가-힣]/.test(char) ? 2 : 1
    let row = rows[rows.length - 1]
    if (row.length + width > cols) {
      while (row.length < cols) row.push({ chars: '', width: 1 })
      row = []
      rows.push(row)
    }
    row.push({ chars: char, width })
    if (width === 2) row.push({ chars: '', width: 0 })
  }
  return {
    getLine: (y: number) =>
      rows[y] && {
        isWrapped: y > 0,
        length: cols,
        getCell: (x: number) => ({ getChars: () => rows[y][x]?.chars ?? '', getWidth: () => rows[y][x]?.width ?? 1 })
      }
  } as unknown as IBuffer
}

describe('주소 찾기', () => {
  it('조사가 길게 이어지는 글도 바로 읽는다', () => {
    const startedAt = performance.now()
    urlsIn(`http://a.b/c/${'이에요'.repeat(24)}각`)
    expect(performance.now() - startedAt).toBeLessThan(50)
    expect(urlsIn('http://a.b/c/이에요')).toEqual(['http://a.b/c/'])
  })

  it.each([
    ['열기: http://localhost:5173/', ['http://localhost:5173/']],
    ['http://localhost:5173에서 보세요', ['http://localhost:5173']],
    ['http://localhost:3000/login를 여세요.', ['http://localhost:3000/login']],
    ['http://localhost:3000/에서 확인', ['http://localhost:3000/']],
    ['https://ko.wikipedia.org/wiki/한글 참고', ['https://ko.wikipedia.org/wiki/한글']],
    ['http://localhost:5173/입니다', ['http://localhost:5173/']],
    ['http://localhost:5173/에서는 안 돼요', ['http://localhost:5173/']],
    ['http://localhost:3000/login/입니다', ['http://localhost:3000/login/']],
    ['http://localhost:3000/a/에서도 http://b.com/c/부터', ['http://localhost:3000/a/', 'http://b.com/c/']],
    ['https://a.com/?q=한글&x=1 끝', ['https://a.com/?q=한글&x=1']],
    ['[https://a.com/b[0]]', ['https://a.com/b[0]']],
    ['(https://a.com/b).', ['https://a.com/b']],
    ['https://en.wikipedia.org/wiki/A_(b)', ['https://en.wikipedia.org/wiki/A_(b)']],
    ['**https://a.com/x?y=1&z=2#t**', ['https://a.com/x?y=1&z=2#t']],
    ['http://a.com, https://b.com', ['http://a.com', 'https://b.com']],
    ['file:///C:/a.txt javascript:alert(1) http://', []]
  ])('%s', (line, expected) => {
    expect(urlsIn(line)).toEqual(expected)
  })
})

describe('파일 경로 찾기', () => {
  it.each([
    ['src/a/b.ts:12:3 오류', 'src/a/b.ts'],
    ['● Update(src/a.ts)', 'src/a.ts'],
    ['app/(group)/page.tsx 고침', 'app/(group)/page.tsx'],
    ['src/a.ts를 고쳤어요', 'src/a.ts'],
    ['문서/보고서.txt', '문서/보고서.txt'],
    ['"C:\\shop\\src\\a.ts"', 'C:\\shop\\src\\a.ts'],
    ['@package.json 확인.', 'package.json'],
    ['│ src/a.ts │', 'src/a.ts'],
    ['a.ts → b.ts', 'b.ts'],
    ['at run (./src/a.ts:3:4)', './src/a.ts']
  ])('%s', (line, expected) => {
    expect(pathsIn(line)).toContain(expected)
  })

  it('주소 안쪽과 보통 글·숫자는 경로로 보지 않는다', () => {
    expect(pathsIn('http://a.com/src/a.ts 버전 1.5 완료.')).toEqual([])
  })

  it('경로의 자리는 줄 안의 자리와 같다', () => {
    const line = '● Update(src/a.ts)'
    for (const { start, end, text } of findPathCandidates(line)) expect(line.slice(start, end)).toBe(text)
  })

  it('특이한 긴 글에서도 멈칫하지 않는다', () => {
    const started = performance.now()
    findUrls(`http://a${')'.repeat(12_000)}`)
    findPathCandidates(`a${'#'.repeat(12_000)}a`)
    findPathCandidates(`http://${'가/'.repeat(6000)}`)
    expect(performance.now() - started).toBeLessThan(200)
  })

  it('아주 긴 줄에서도 정해진 수까지만 본다', () => {
    expect(findPathCandidates('a/b.ts '.repeat(5000))).toHaveLength(40)
  })
})

describe('접힌 줄 잇기', () => {
  it('폭에 맞춰 접힌 글을 어느 줄에서 보든 한 줄로 잇는다', () => {
    const text = '가나 https://example.com/very/long/path'
    for (const y of [0, 1]) expect(readLogicalLine(screen(text), y, COLS).text.trimEnd()).toBe(text)
  })

  it('두 칸짜리 글자가 끝 칸에 안 들어가 생긴 빈칸은 넣지 않는다', () => {
    const text = `${'a'.repeat(COLS - 1)}가.txt`
    expect(readLogicalLine(screen(text), 0, COLS).text.trimEnd()).toBe(text)
  })
})

describe('터미널 링크', () => {
  // 마우스를 누른 자리를 기억하는 일은 문서에 한 번만 건다.
  const pressListeners: ((event: MouseEvent) => void)[] = []
  beforeAll(() => {
    vi.stubGlobal('document', { addEventListener: (_type: string, listener: (event: MouseEvent) => void) => pressListeners.push(listener) })
    watchPresses()
    watchPresses()
    vi.unstubAllGlobals()
  })
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function setup(text: string, files: FileLinks | null = null, cols = COLS) {
    const openExternal = vi.fn()
    vi.stubGlobal('window', { multiterm: { shell: { openExternal } } })
    const term = { cols, buffer: { active: screen(text, cols) }, hasSelection: vi.fn(() => false) }
    const provider = new TerminalLinkProvider(term as unknown as Terminal, 'tab-1', () => files)
    /** 이 줄에 마우스를 올렸을 때 받은 답들 (바로 온 것, 파일을 확인한 뒤 온 것) */
    const hover = async (y = 1): Promise<ILink[][]> => {
      const replies: ILink[][] = []
      provider.provideLinks(y, (links) => replies.push(links ?? []))
      await vi.advanceTimersByTimeAsync(0)
      return replies
    }
    return { hover, provider, term, openExternal }
  }
  const texts = (links: ILink[] | undefined): string[] => (links ?? []).map((link) => link.text)
  const mouse = (over: Partial<MouseEvent> = {}): MouseEvent => ({ button: 0, detail: 1, clientX: 10, clientY: 10, ...over }) as MouseEvent
  const press = (over: Partial<MouseEvent> = {}): void => pressListeners.forEach((listener) => listener(mouse(over)))
  const click = (link: ILink, over: Partial<MouseEvent> = {}): void => {
    press()
    link.activate(mouse(over), link.text)
  }
  const existing = (...names: string[]) => ({
    find: vi.fn(async (_tab: string, written: readonly string[]) => new Map(written.filter((text) => names.includes(text)).map((text) => [text, `p/${text}`]))),
    open: vi.fn()
  })

  it('누른 자리는 한 번만 지켜본다', () => {
    expect(pressListeners).toHaveLength(1)
  })

  it('주소는 바로 답하고, 자리는 한글 두 칸을 센다. 한 번 누르면 연다', async () => {
    const { hover, openExternal } = setup('가 http://a.com')
    const [[link]] = await hover()
    expect(link.range).toEqual({ start: { x: 4, y: 1 }, end: { x: 15, y: 1 } })
    click(link)
    vi.runAllTimers()
    expect(openExternal).toHaveBeenCalledExactlyOnceWith('http://a.com')
  })

  it('오른쪽 단추·두 번 누르기·글 고르기·끌기로는 열리지 않는다', async () => {
    const { hover, term, openExternal } = setup('http://a.com')
    const [[link]] = await hover()
    click(link, { button: 2 })
    // 두 번 누르기: 첫 번째 떼기는 detail이 1이다.
    click(link)
    vi.advanceTimersByTime(150)
    click(link, { detail: 2 })
    vi.runAllTimers()
    // 누른 뒤 글이 골라짐
    click(link)
    term.hasSelection.mockReturnValue(true)
    vi.runAllTimers()
    // 마우스를 쓰는 프로그램에서는 끌어도 고른 글이 없다.
    term.hasSelection.mockReturnValue(false)
    click(link, { clientX: 60 })
    vi.runAllTimers()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('있는 파일만, 겹치면 긴 쪽만 누를 수 있다', async () => {
    const files = existing('x/(g)/a.ts', 'x/', 'a.ts')
    const { hover } = setup('x/(g)/a.ts no.ts', files)
    const [atOnce, checked] = await hover()
    expect(atOnce).toEqual([])
    expect(texts(checked)).toEqual(['x/(g)/a.ts'])
    click(checked[0])
    vi.runAllTimers()
    expect(files.open).toHaveBeenCalledExactlyOnceWith('tab-1', 'p/x/(g)/a.ts')
  })

  it('다시 그려진 줄은 기억한 답을 바로 주고 디스크를 다시 보지 않는다. 시간이 지나면 다시 확인한다', async () => {
    const files = existing('a.ts')
    const { hover } = setup('a.ts no.ts', files)
    await hover()
    for (let redraw = 0; redraw < 50; redraw++) expect((await hover()).map(texts)).toEqual([['a.ts']])
    expect(files.find).toHaveBeenCalledOnce()
    // 지워진 파일: 다시 확인한 뒤에는 누를 수 없다.
    vi.advanceTimersByTime(5000)
    files.find.mockResolvedValueOnce(new Map())
    expect((await hover()).map(texts)).toEqual([['a.ts'], []])
  })

  it('확인에 실패하면 주소만 남고, 다른 줄로 옮긴 뒤 온 답은 버린다', async () => {
    const failing = setup('a.ts http://a.com', { find: () => Promise.reject(new Error('x')), open: vi.fn() })
    expect((await failing.hover()).map(texts)).toEqual([['http://a.com']])

    const answers: ((found: Map<string, string>) => void)[] = []
    const slow = setup('a.ts', { find: () => new Promise((resolve) => answers.push(resolve)), open: vi.fn() })
    const first = await slow.hover()
    const second = await slow.hover()
    answers[0](new Map([['a.ts', 'a.ts']]))
    await vi.advanceTimersByTimeAsync(0)
    expect(first).toEqual([[]])
    expect(second).toEqual([[]])
  })

  it('같은 이름이 있는 줄로 옮긴 사이 앞줄의 답이 먼저 와도, 새 줄에서 누를 수 있다', async () => {
    const answers: ((found: Map<string, string>) => void)[] = []
    const { hover } = setup('a.ts', { find: () => new Promise((resolve) => answers.push(resolve)), open: vi.fn() })
    const first = await hover()
    const second = await hover()
    for (const answer of answers) {
      answer(new Map([['a.ts', 'a.ts']]))
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(first.map(texts)).toEqual([[]])
    expect(second.map(texts)).toEqual([[], ['a.ts']])
  })

  it('접힌 글에서는 그 줄에 걸친 링크만 준다', async () => {
    // 첫 주소는 1~2줄, 둘째 주소는 2줄에만 있다.
    const { hover } = setup('http://a.com/12345678 http://b.co')
    expect(texts((await hover(1))[0])).toEqual(['http://a.com/12345678'])
    expect(texts((await hover(2))[0])).toEqual(['http://a.com/12345678', 'http://b.co'])
  })

  it('너무 길어 다 잇지 못한 주소는 잘린 채 열지 않고, 열 수 있는 길이는 다 잇는다', async () => {
    const long = `http://a.com/${'x'.repeat(1900)}`
    expect(texts((await setup(long, null, 40).hover(1))[0])).toEqual([long])
    expect(texts((await setup(`http://a.com/${'x'.repeat(9000)}`, null, 40).hover(1))[0])).toEqual([])
  })

  it('그 사이 화면의 글이 바뀌었으면 열지 않는다', async () => {
    const { hover, term, openExternal } = setup('http://old.com')
    const [[link]] = await hover()
    term.buffer.active = screen('http://new.com')
    click(link)
    vi.runAllTimers()
    expect(openExternal).not.toHaveBeenCalled()
  })
})
