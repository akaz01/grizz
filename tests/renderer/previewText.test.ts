import { Marked } from 'marked'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { drawQueue } from '../../src/renderer/src/components/preview/HwpView'
import { keepLatest, type Drawing } from '../../src/renderer/src/components/preview/PageList'
import { svgWeight, type SvgNode } from '../../src/renderer/src/preview/svgWeight'
import { alignBoxArt, displayWidth, widthRuns } from '../../src/renderer/src/preview/boxArt'
import { parseCsv } from '../../src/renderer/src/preview/csv'
import { dropFrontMatter, fenceBoxArt, fixMarkdownTables, splitCells, strongBeforeHangul } from '../../src/renderer/src/preview/markdownFix'

const lines = (...text: string[]): string => text.join('\n')

describe('글자로 그린 상자 맞추기', () => {
  it('칸 수를 잘못 센 한글 표의 선을 맞춘다', () => {
    const fixed = alignBoxArt(lines('┌──────┬────┐', '│ 화면  │ 담당 │', '├──────┼────┤', '│ 장바구니 화면 │ Claude │', '└──────┴────┘'))
    expect(fixed).toBe(lines('┌───────────────┬────────┐', '│ 화면          │ 담당   │', '├───────────────┼────────┤', '│ 장바구니 화면 │ Claude │', '└───────────────┴────────┘'))
    expect(new Set(fixed.split('\n').map(displayWidth)).size).toBe(1)
  })

  it('한 칸짜리 상자는 안쪽 여백을 지키고 오른쪽 선만 맞춘다. 들여쓰기와 앞뒤 글은 그대로다', () => {
    const fixed = alignBoxArt(lines('흐름', '  ┌────────┐', '  │   시작 │', '  │  한글 제목이 길다 │', '  └────────┘', '    ↓')).split('\n')
    expect([fixed[0], fixed[5]]).toEqual(['흐름', '    ↓'])
    expect(new Set(fixed.slice(1, 5).map(displayWidth)).size).toBe(1)
    expect(fixed[2]).toMatch(/^ {2}│ {3}시작 +│$/)
    expect(fixed[3]).toBe('  │  한글 제목이 길다 │')
  })

  it('+--+ 와 | 로 그린 표도 맞춘다', () => {
    const fixed = alignBoxArt(lines('+----+-----+', '| 이름 | 값 |', '+----+-----+', '| 가나다라 | 1 |', '+----+-----+'))
    expect(new Set(fixed.split('\n').map(displayWidth)).size).toBe(1)
    expect(fixed.split('\n')[3]).toBe('| 가나다라 | 1  |')
  })

  it('표를 가로지르는 제목 줄이 있어도 폭이 같다', () => {
    const fixed = alignBoxArt(lines('┌────────────┐', '│ 아주 긴 제목이 들어간 줄 │', '├────┬────┤', '│ 가 │ 나 │', '└────┴────┘'))
    expect(new Set(fixed.split('\n').map(displayWidth)).size).toBe(1)
  })

  it('나란한 상자처럼 확실하지 않은 그림과 보통 글은 건드리지 않는다', () => {
    const sideBySide = lines('┌──┐   ┌──┐', '│A │──▶│B │', '└──┘   └──┘')
    expect(alignBoxArt(sideBySide)).toBe(sideBySide)
    expect(alignBoxArt('a | b\nc | d')).toBe('a | b\nc | d')
  })

  it('닫히지 않은 상자나 빈 줄이 아주 많아도 금방 끝난다', () => {
    const start = performance.now()
    const open = '┌─┐\n'.repeat(20_000)
    expect(alignBoxArt(open)).toBe(open)
    alignBoxArt('\n'.repeat(100_000))
    alignBoxArt('+--+\n'.repeat(20_000))
    expect(performance.now() - start).toBeLessThan(1500)
  })

  it('붙어 있는 두 상자를 따로 맞춘다', () => {
    const fixed = alignBoxArt(lines('┌──┐', '│ 가나다 │', '└──┘', '┌────────────┐', '│ 라 │', '└────────────┘')).split('\n').map(displayWidth)
    expect(new Set(fixed.slice(0, 3)).size).toBe(1)
    expect(new Set(fixed.slice(3)).size).toBe(1)
  })

  it('이미 폭이 맞는 상자와 표는 그대로 둔다 (오른쪽에 맞춘 숫자도)', () => {
    const table = lines('┌──────┬───────┐', '│ 품목 │  가격 │', '├──────┼───────┤', '│  a   │   100 │', '│  b   │     5 │', '└──────┴───────┘')
    const plus = lines('  +----+-----+', '  | a  |   1 |', '  +====+=====+', '  | bb |  10 |', '  +----+-----+')
    const single = lines('┌────────┐', '│   한글 │', '└────────┘')
    for (const box of [table, plus, single]) expect(alignBoxArt(box)).toBe(box)
    // 바깥 폭이 같아도 안쪽 선이 어긋난 것은 맞춘다
    expect(alignBoxArt(lines('┌────┬────┐', '│ a │  b  │', '└────┴────┘')).split('\n')[1]).toMatch(/^│ a +│ b +│$/)
  })

  it('두 칸 글자를 따로 나눈다', () => {
    expect(widthRuns('a한 b')).toEqual([{ text: 'a', isWide: false }, { text: '한', isWide: true }, { text: ' b', isWide: false }])
  })
})

describe('마크다운 표 바로잡기', () => {
  it('모자란 칸을 채우고, 넘치는 칸도 버리지 않으며, 가름줄을 맞춘다', () => {
    expect(fixMarkdownTables(lines('| 화면 | 파일 |', '|---|:---:|---|', '| 장바구니 | Cart.tsx | 끝남 |', '| 쿠폰 |'))).toBe(
      lines('| 화면 | 파일 |  |', '| --- | :---: | --- |', '| 장바구니 | Cart.tsx | 끝남 |', '| 쿠폰 |  |  |')
    )
  })

  it('빈 줄 없이 붙은 표와, 가름줄이 없거나 다른 줄표로 쓴 표도 표로 만든다', () => {
    expect(fixMarkdownTables(lines('설명이에요', '| 가 | 나 |', '|——|ㅡㅡ|', '| 1 | 2 |', '다음 글'))).toBe(lines('설명이에요', '', '| 가 | 나 |', '| --- | --- |', '| 1 | 2 |', '', '다음 글'))
    expect(fixMarkdownTables(lines('| 가 | 나 |', '| 1 | 2 |'))).toBe(lines('| 가 | 나 |', '| --- | --- |', '| 1 | 2 |'))
  })

  it('코드 안의 줄과 한 줄짜리는 그대로 둔다', () => {
    const code = lines('```', '| a | b |', '| c |', '```', '| 혼자 |')
    expect(fixMarkdownTables(code)).toBe(code)
  })

  it('칸이 아주 많은 표는 부풀리지 않고 그대로 둔다', () => {
    const wide = lines(`|${'a|'.repeat(5000)}`, ...Array.from({ length: 5000 }, () => '|b|'))
    expect(fixMarkdownTables(wide).length).toBeLessThan(wide.length * 2)
  })

  it('목록 안에 들여쓴 코드 속 그림은 다시 감싸지 않고, 글 사이의 그림만 감싼다', () => {
    const inList = lines('1. 폴더', '   ```', '   ├── a', '   └── b', '   ```', '    ├── 이미 코드', '    └── 이미 코드')
    expect(fenceBoxArt(inList)).toBe(inList)
    expect(fenceBoxArt(lines('글', '┌─┐', '└─┘', '끝'))).toBe(lines('글', '', '```', '┌─┐', '└─┘', '```', '', '끝'))
  })

  it('칸 안의 \\| 와 코드 속 | 는 칸을 나누지 않는다', () => {
    expect(splitCells('| a \\| b | `x | y` | c |')).toEqual(['a \\| b', '`x | y`', 'c'])
  })
})

describe('멀쩡한 마크다운은 한 글자도 바꾸지 않는다', () => {
  const same = (...text: string[]): void => {
    const source = lines(...text)
    expect(fixMarkdownTables(fenceBoxArt(source))).toBe(source)
  }

  it('표', () => {
    same('| 이름 | 값 |', '|---|---|', '| 가 | 1 |', '| - | - |', '| 나 | 2 |')
    same('| a | b |', '|---|---|', '| 1 | 2 |', '3 | 4', '5 | 6 |', '', '글')
    same('a | b', '---|---', '1 | 2', '| 3 | 4 |', '| 5 | 6 |')
    same('|a|b|c|', '|:-|:-:|-:|', '|1|2|3|', '|모자란 줄|')
    same('글 바로 아래의 표', '| a | b |', '| --- | --- |', '| `x \\| y` | 2 |', '# 제목')
    same('| 한 칸 |', '|---|', '| 1 |')
    same('| 폴더 | 설명 |', '|---|---|', '| ├ src | 코드 |', '| └ lib | 부품 |')
    same('폴더 | 설명', '---|---', '├ src | 코드', '└ lib | 부품')
    same('1. 항목', '   - 안쪽', '', '     | a | b |', '     |---|---|', '     | 1 | 2 |')
    same('> | a | b |', '> |---|---|', '> | 1 | 2 |')
    same('| 그냥 줄 |', '| a | b |', '|---|---|', '| 1 | 2 |')
  })

  it('표가 아닌 것', () => {
    same('글', '', '    | a | b |', '    | 1 | 2 |', '', '\t| a | b |', '\t| 1 | 2 |')
    same('|x| + |y| = 3', '|a| + |b| = 4')
    same('<pre>', '| a | b |', '| 1 | 2 |', '┌──┐', '└──┘', '</pre>')
    same('| 하나 |', '| 둘 |', '| 셋 |')
    same('## ── 가 ──', '## ── 나 ──')
  })

  it('코드 묶음', () => {
    const table = ['| a | b |', '| 1 | 2 |', '┌──┐', '└──┘']
    same('```npm i``` 를 실행', '', '```', ...table, '```', '', '끝')
    same('```', '```js', ...table, '```')
    same('````md', '```', ...table, '```', '````')
    same('~~~', '```', ...table, '~~~ 아직', ...table, '~~~')
    same('- ```', '  | a | b |', '  | 1 | 2 |', '  ```')
    same('> ```', '> 코드', '> ```')
  })

  it('한 줄 코드 뒤의 어긋난 표와 그림은 여전히 바로잡는다', () => {
    expect(fixMarkdownTables(lines('```npm i``` 를 실행', '', '| 가 | 나 |', '| 1 | 2 |'))).toContain('| --- | --- |')
    expect(fenceBoxArt(lines('```npm i``` 를 실행', '', '┌─┐', '└─┘'))).toContain('```\n┌─┐\n└─┘\n```')
    // 닫지 않은 인용 속 코드는 인용이 끝나면 끝난다
    expect(fixMarkdownTables(lines('> ```', '> 코드', '', '| 가 | 나 |', '| 1 | 2 |'))).toContain('| --- | --- |')
  })
})

describe('어긋난 표', () => {
  it('칸 안 코드의 | 때문에 뒤 칸이 사라지지 않는다', () => {
    const fixed = fixMarkdownTables(lines('| 이름 | 형 | 뜻 |', '|---|---|---|', '| a | `string | null` | 이름 |', '| - | - | - |'))
    expect(fixed).toBe(lines('| 이름 | 형 | 뜻 |', '| --- | --- | --- |', '| a | `string \\| null` | 이름 |', '| - | - | - |'))
    const html = new Marked({ gfm: true }).parse(fixed, { async: false })
    expect(html).toContain('<code>string | null</code>')
    expect(html).toContain('<td>이름</td>')
  })

  it('목록 안에 깊이 들여쓴 표는 들여쓰기를 지킨다', () => {
    expect(fixMarkdownTables(lines('1.  항목', '', '    | a | b |', '    | 1 | 2 |'))).toBe(lines('1.  항목', '', '    | a | b |', '    | --- | --- |', '    | 1 | 2 |'))
  })

  it('표 뒤에 바로 붙은 글은 표에서 떼어 낸다', () => {
    expect(fixMarkdownTables(lines('| a | b |', '|---|---|', '| 1 | 2 |', '다음 글'))).toBe(lines('| a | b |', '|---|---|', '| 1 | 2 |', '', '다음 글'))
  })

  it('이상한 글이 아주 길어도 금방 끝난다', () => {
    const start = performance.now()
    for (const part of ['|b|\n', '| a | b |\n', 'a | b\n', '|\n', '```\n', '```a```\n', '┌─┐\nx\n', '- | a |\n', '<pre>\n', '| `a | b |\n|--|--|\n']) fixMarkdownTables(fenceBoxArt(part.repeat(50_000)))
    expect(performance.now() - start).toBeLessThan(5000)
  })
})

describe('맨 앞의 설정 묶음', () => {
  it('key: value 일 때만 뺀다', () => {
    expect(dropFrontMatter('\ufeff---\r\ntitle: 글\r\ntags:\r\n  - a\r\n- b\r\n# 메모\r\n\r\n---\r\n본문')).toBe('본문')
    expect(dropFrontMatter('---\nname: a\n---')).toBe('')
  })

  it('첫 줄이 가로줄인 보통 글은 그대로 둔다', () => {
    for (const text of ['---\n# 제목\n사라지는 글\n\n---\n남는 글', '---\n\n메모: 하나\n\n---\n글', '---\n시간: 3시\n그리고 이어지는 글\n---\n글', '---\n---\n글', '---\ntitle: 닫지 않음', '글\n---\na: b\n---\n']) expect(dropFrontMatter(text)).toBe(text)
  })
})

describe('한글 조사 옆의 굵은 글씨', () => {
  const marked = new Marked({ gfm: true, extensions: [strongBeforeHangul] })
  const html = (source: string): string => marked.parse(source, { async: false }).trim()

  it('조사가 바로 붙어도 굵게 보인다', () => {
    expect(html('**중요**합니다')).toBe('<p><strong>중요</strong>합니다</p>')
    expect(html('**"인용"**은 **`코드`**를 **(가)**와')).toBe('<p><strong>&quot;인용&quot;</strong>은 <strong><code>코드</code></strong>를 <strong>(가)</strong>와</p>')
  })

  it('굵게 쓴 것이 아닌 별표는 지우지 않는다', () => {
    for (const source of ['**kwargs, **options', 'f(**kwargs,**options)', '** 별표 **가', '**가 **나']) expect(html(source)).toBe(`<p>${source}</p>`)
  })

  it('별표가 아주 많아도 금방 끝난다', () => {
    const start = performance.now()
    for (const part of ['*a ', '**a ', '**a*', '**가']) html(part.repeat(200_000 / part.length))
    expect(performance.now() - start).toBeLessThan(4000)
  })
})

describe('불어나는 svg', () => {
  const node = (localName: string, attributes: Record<string, string> = {}, ...children: SvgNode[]): SvgNode => {
    const made: SvgNode = { localName, attributes: Object.entries(attributes).map(([name, value]) => ({ localName: name, value })), children, parentElement: null, textContent: '' }
    for (const child of children) child.parentElement = made
    return made
  }
  const style = (css: string): SvgNode => ({ ...node('style'), textContent: css })
  const rect = (attributes: Record<string, string> = {}): SvgNode => node('rect', attributes)
  const ten = (make: () => SvgNode): SvgNode[] => Array.from({ length: 10 }, make)
  /** 앞 단계를 열 번씩 쓰는 8단계 */
  const bomb = (wrap: string, item: (before: string) => SvgNode, last: SvgNode): SvgNode => node('svg', {}, node('defs', {}, node(wrap, { id: 'a0' }, rect()), ...Array.from({ length: 8 }, (_, index) => node(wrap, { id: `a${index + 1}` }, ...ten(() => item(`a${index}`))))), last)
  const TOO_MANY = 1_000_000

  it('보통 그림은 든 조각만큼만 센다', () => {
    expect(svgWeight(node('svg', {}, rect(), rect({ fill: '#fff' })))).toBe(3)
    const badge = node('svg', {}, node('linearGradient', { id: 's' }, node('stop'), node('stop')), node('clipPath', { id: 'r' }, rect()), node('g', { 'clip-path': 'url(#r)' }, rect({ fill: 'url(#s)' }), rect()), node('a', { href: '#r' }, rect()))
    expect(svgWeight(badge)).toBeLessThan(20)
    const illustrator = node('svg', {}, style('.cls-1{fill:none}.cls-2{clip-path:url(#c)}.cls-3{fill:url(#g)}#x{fill:red}'), node('clipPath', { id: 'c' }, rect({ class: 'cls-1' })), node('radialGradient', { id: 'g' }), node('g', { class: 'cls-2', id: 'x' }, ...ten(() => rect({ class: 'cls-3' }))))
    expect(svgWeight(illustrator)).toBeLessThan(40)
  })

  it('겹쳐 써서 불어나는 그림을 알아낸다', () => {
    const cases = [
      bomb('g', (id) => node('use', { href: `#${id}` }), node('use', { href: '#a8' })),
      bomb('g', (id) => node('use', { href: `#%61${id.slice(1)}` }), node('use', { href: '#a8' })),
      bomb('pattern', (id) => rect({ fill: `url(#${id})` }), rect({ fill: 'url("#a8")' })),
      bomb('mask', (id) => rect({ style: `mask:u\\72l(#${id})` }), rect({ mask: 'url(#a8)' })),
      bomb('clipPath', (id) => rect({ 'clip-path': `url(#${id})` }), rect({ 'clip-path': 'url(#a8)' })),
      bomb('marker', (id) => node('path', { 'marker-start': `url(#${id})` }), node('path', { 'marker-end': 'url(#a8)' }))
    ]
    for (const root of cases) expect(svgWeight(root)).toBeGreaterThan(TOO_MANY)
  })

  it('위에서 물려받거나 모양(class)으로 주거나 꼭짓점마다 붙는 것도 센다', () => {
    const inherited = node('svg', {}, node('pattern', { id: 'a0' }, rect()), ...Array.from({ length: 8 }, (_, index) => node('g', { fill: `url(#a${index})` }, node('pattern', { id: `a${index + 1}` }, ...ten(rect)))), rect({ fill: 'url(#a8)' }))
    const classes = bomb('pattern', (id) => rect({ class: `x c${id}` }), rect({ class: 'ca8' }))
    const css = style(Array.from({ length: 9 }, (_, index) => `.ca${index}{fill:url(#a${index})}`).join('\n'))
    css.parentElement = classes
    const path = `M0 0${'L1 1'.repeat(200)}`
    const mid = node('svg', {}, node('marker', { id: 'a0' }, rect()), ...[1, 2, 3].map((level) => node('marker', { id: `a${level}` }, node('path', { d: path, 'marker-mid': `url(#a${level - 1})` }))), node('path', { d: path, 'marker-mid': 'url(#a3)' }))
    for (const root of [inherited, { ...classes, children: [css, ...classes.children] }, mid]) expect(svgWeight(root)).toBeGreaterThan(TOO_MANY)
  })

  it('셀 수 없으면 끝없는 것으로 본다', () => {
    const pattern = (): SvgNode => node('pattern', { id: 'p' }, rect())
    const cases = [
      node('svg', {}, node('g', { id: 'a' }, node('use', { href: '#a' }))),
      node('svg', {}, pattern(), node('use', {}, node('set', { attributeName: 'href', to: '#p' }))),
      node('svg', {}, pattern(), style('rect{fill:url(#p)}')),
      node('svg', {}, pattern(), style('.a{fill:url(#p);.b{color:red}}')),
      node('svg', {}, style('@import url("data:text/css,a{}");')),
      node('svg', {}, node('image', { href: ' DATA:ima\nge/svg+xml;base64,AA' }))
    ]
    for (const root of cases) expect(svgWeight(root)).toBe(Infinity)
    let deep = node('g')
    for (let index = 0; index < 50_000; index++) deep = node('g', {}, deep)
    expect(svgWeight(deep)).toBe(Infinity)
  })
})

describe('쪽 그리기', () => {
  const drawing = (): Drawing & { release: ReturnType<typeof vi.fn<() => void>> } => ({ element: {} as HTMLElement, size: null, release: vi.fn<() => void>() })
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

  it('먼저 시작한 그리기가 나중에 끝나도 마지막 것만 끼우고, 버린 것은 놓아준다', async () => {
    const waiting: { done(result: Drawing): void; signal: AbortSignal }[] = []
    const [place, onFail] = [vi.fn(), vi.fn()]
    const page = keepLatest((signal) => new Promise((done) => waiting.push({ done, signal })), place, onFail)
    page.show()
    page.hide()
    page.show()
    page.show()
    expect(waiting).toHaveLength(2)
    expect(waiting.map(({ signal }) => signal.aborted)).toEqual([true, false])
    const [first, second] = [drawing(), drawing()]
    waiting[1].done(second)
    await settle()
    waiting[0].done(first)
    await settle()
    expect(place.mock.calls).toEqual([[second]])
    expect([first.release.mock.calls.length, second.release.mock.calls.length]).toEqual([1, 0])
    page.hide()
    expect(second.release).toHaveBeenCalledOnce()
    expect(onFail).not.toHaveBeenCalled()
  })

  it('버린 그리기의 오류는 알리지 않고, 지금 것의 오류만 알린다', async () => {
    const onFail = vi.fn()
    const page = keepLatest(() => Promise.reject(new Error('x')), vi.fn(), onFail)
    page.show()
    page.hide()
    await settle()
    expect(onFail).not.toHaveBeenCalled()
    page.show()
    await settle()
    expect(onFail).toHaveBeenCalledOnce()
  })
})

describe('한글 문서 그리기의 시간 제한', () => {
  afterEach(() => void vi.useRealTimers())

  it('답이 오는 동안은 기다리고, 한 쪽이 너무 오래 걸리면 모두 끝내고 알린다', async () => {
    vi.useFakeTimers()
    const [send, onStop] = [vi.fn(), vi.fn()]
    const queue = drawQueue(send, onStop, 1000)
    const pages = [queue.svgOf(0), queue.svgOf(1), queue.svgOf(1), queue.svgOf(2)]
    expect(send.mock.calls).toEqual([[0], [1], [2]])
    vi.advanceTimersByTime(900)
    queue.answer(0, 'a')
    vi.advanceTimersByTime(900)
    queue.answer(1, 'b')
    expect(onStop).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(onStop).toHaveBeenCalledOnce()
    expect(await Promise.all(pages)).toEqual(['a', 'b', 'b', null])
    expect(await queue.svgOf(3)).toBeNull()
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('다 그렸거나 닫은 뒤에는 울리지 않는다', () => {
    vi.useFakeTimers()
    const onStop = vi.fn()
    const queue = drawQueue(vi.fn(), onStop, 1000)
    void queue.svgOf(0)
    queue.answer(0, 'a')
    vi.advanceTimersByTime(5000)
    void queue.svgOf(1)
    queue.close()
    vi.advanceTimersByTime(5000)
    expect(onStop).not.toHaveBeenCalled()
  })
})

describe('csv', () => {
  it('넓어서 버린 칸이 있어도 잘렸다고 알린다', () => {
    expect(parseCsv('a,b,c\n1,2,3', 10, 2)).toEqual({ rows: [['a', 'b'], ['1', '2']], isTruncated: true })
    expect(parseCsv('a,b\n1,2,x,4\n', 10, 2).isTruncated).toBe(true)
    // 비어 있는 칸은 버려도 잃는 것이 없다
    expect(parseCsv('a,b,,\n1,2,,', 10, 2).isTruncated).toBe(false)
  })

  it('따옴표 안의 쉼표·줄바꿈·따옴표를 지키고, 탭으로 나눈 것도 읽는다', () => {
    expect(parseCsv('\ufeff이름,메모\r\n"가,나","두 줄\n""인용"""\r\n', 100).rows).toEqual([['이름', '메모'], ['가,나', '두 줄\n"인용"']])
    expect(parseCsv('a\tb,c\n1\t2', 100).rows).toEqual([['a', 'b,c'], ['1', '2']])
    expect(parseCsv(`${','.repeat(100_000)}\n`, 10).rows[0].length).toBeLessThanOrEqual(120)
    expect(parseCsv('1\n2\n3', 2)).toEqual({ rows: [['1'], ['2']], isTruncated: true })
  })
})
