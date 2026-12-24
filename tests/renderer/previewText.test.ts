import { describe, expect, it } from 'vitest'
import { alignBoxArt, displayWidth, widthRuns } from '../../src/renderer/src/preview/boxArt'
import { parseCsv } from '../../src/renderer/src/preview/csv'
import { fenceBoxArt, fixMarkdownTables, splitCells } from '../../src/renderer/src/preview/markdownFix'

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

describe('csv', () => {
  it('따옴표 안의 쉼표·줄바꿈·따옴표를 지키고, 탭으로 나눈 것도 읽는다', () => {
    expect(parseCsv('\ufeff이름,메모\r\n"가,나","두 줄\n""인용"""\r\n', 100).rows).toEqual([['이름', '메모'], ['가,나', '두 줄\n"인용"']])
    expect(parseCsv('a\tb,c\n1\t2', 100).rows).toEqual([['a', 'b,c'], ['1', '2']])
    expect(parseCsv(`${','.repeat(100_000)}\n`, 10).rows[0].length).toBeLessThanOrEqual(120)
    expect(parseCsv('1\n2\n3', 2)).toEqual({ rows: [['1'], ['2']], isTruncated: true })
  })
})
