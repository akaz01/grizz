import { describe, expect, it } from 'vitest'
import { isSameBlock, parseBlocks, parseInline } from '../../src/renderer/src/state/chatMarkdown'

describe('parseBlocks: AI 글을 제목·문단·목록·코드·표로 나눈다', () => {
  it('빈 줄로 문단을 나누고, 문단 안의 줄바꿈은 그대로 둔다', () => {
    expect(parseBlocks('첫 줄\n둘째 줄\n\n다음 문단')).toEqual([
      { kind: 'text', text: '첫 줄\n둘째 줄' },
      { kind: 'text', text: '다음 문단' }
    ])
  })

  it('제목 기호를 떼고 제목으로 만든다 (#1 같은 번호는 제목이 아니다)', () => {
    expect(parseBlocks('## 나눈 일\n#1 고치기')).toEqual([
      { kind: 'heading', text: '나눈 일' },
      { kind: 'text', text: '#1 고치기' }
    ])
  })

  it('번호 목록은 AI가 적은 번호를 그대로 쓰고, 들여 쓴 다음 줄은 같은 항목에 붙인다', () => {
    expect(parseBlocks('3. 배송비\n   자세한 설명\n4. 화면')).toEqual([
      {
        kind: 'list',
        items: [
          { marker: '3.', text: '배송비\n자세한 설명', depth: 0 },
          { marker: '4.', text: '화면', depth: 0 }
        ]
      }
    ])
  })

  it('점 목록은 깊이를 남기고, 항목 사이의 빈 줄은 목록을 끊지 않는다', () => {
    expect(parseBlocks('- 하나\n  - 안쪽\n\n* 둘')).toEqual([
      {
        kind: 'list',
        items: [
          { marker: '•', text: '하나', depth: 0 },
          { marker: '•', text: '안쪽', depth: 1 },
          { marker: '•', text: '둘', depth: 0 }
        ]
      }
    ])
  })

  it('코드 묶음 안의 기호는 건드리지 않고, 닫히지 않은 묶음(흘러나오는 중)도 코드로 본다', () => {
    expect(parseBlocks('앞\n```ts\n# 주석\n- a\n```\n뒤')).toEqual([
      { kind: 'text', text: '앞' },
      { kind: 'code', text: '# 주석\n- a' },
      { kind: 'text', text: '뒤' }
    ])
    expect(parseBlocks('```\nconst a = 1')).toEqual([{ kind: 'code', text: 'const a = 1' }])
  })

  it('더 긴 울타리 안의 짧은 울타리는 코드 내용이다', () => {
    expect(parseBlocks('````md\n```\na\n```\n````')).toEqual([{ kind: 'code', text: '```\na\n```' }])
  })

  it('표는 줄과 칸으로 나누고, 구분 줄이 없으면 글로 둔다', () => {
    expect(parseBlocks('| 일 | AI |\n|---|:--:|\n| 배송비 | Codex |')).toEqual([
      { kind: 'table', rows: [['일', 'AI'], ['배송비', 'Codex']] }
    ])
    expect(parseBlocks('| 일 | AI |')).toEqual([{ kind: 'text', text: '| 일 | AI |' }])
  })

  it('인용과 가로줄을 알아본다', () => {
    expect(parseBlocks('> 첫 줄\n> 둘째\n\n---')).toEqual([{ kind: 'quote', text: '첫 줄\n둘째' }, { kind: 'rule' }])
  })

  it('Windows 줄바꿈과 빈 글도 다룬다', () => {
    expect(parseBlocks('가\r\n\r\n나')).toEqual([{ kind: 'text', text: '가' }, { kind: 'text', text: '나' }])
    expect(parseBlocks('')).toEqual([])
  })

  it('HTML은 해석하지 않고 글자 그대로 둔다', () => {
    expect(parseBlocks('<img src=x onerror=alert(1)>')).toEqual([{ kind: 'text', text: '<img src=x onerror=alert(1)>' }])
  })

  it('아주 긴 글도 금방 나눈다', () => {
    const started = performance.now()
    parseBlocks('**a '.repeat(20_000)).forEach((block) => block.kind === 'text' && parseInline(block.text))
    parseBlocks('| a '.repeat(20_000))
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})

describe('parseInline: 굵은 글씨와 짧은 코드', () => {
  it('굵게와 코드를 나눈다', () => {
    expect(parseInline('기준은 **5만원**, 파일은 `a.ts`')).toEqual([
      { style: 'plain', text: '기준은 ' },
      { style: 'bold', text: '5만원' },
      { style: 'plain', text: ', 파일은 ' },
      { style: 'code', text: 'a.ts' }
    ])
  })

  it('굵은 글씨 안의 코드는 코드로 보이고, 코드 안의 별표는 그대로다', () => {
    expect(parseInline('**`a.ts` 고침**')).toEqual([
      { style: 'code', text: 'a.ts' },
      { style: 'bold', text: ' 고침' }
    ])
    expect(parseInline('`**x**`')).toEqual([{ style: 'code', text: '**x**' }])
  })

  it('짝이 없는 기호는 글자 그대로 둔다', () => {
    expect(parseInline('**아직 안 닫힘')).toEqual([{ style: 'plain', text: '**아직 안 닫힘' }])
    expect(parseInline('2 ** 3 ** 4')).toEqual([{ style: 'plain', text: '2 ** 3 ** 4' }])
  })
})

describe('isSameBlock (글이 흐를 때 바뀐 덩어리만 다시 그리기)', () => {
  const text = '문단\n\n- 하나\n- 둘\n\n| 곳 | 값 |\n|---|---|\n| 서울 | 0원 |\n\n---\n\n끝'

  it('다시 나눠도 내용이 같으면 같다', () => {
    const again = parseBlocks(text)
    expect(parseBlocks(text).every((block, index) => isSameBlock(block, again[index]))).toBe(true)
  })

  it('글·목록·표·종류가 바뀌면 다르다', () => {
    const [paragraph, list, table] = parseBlocks(text)
    const [changedParagraph, changedList, changedTable] = parseBlocks(text.replace('문단', '문단이').replace('둘', '둘째').replace('0원', '3원'))
    expect(isSameBlock(paragraph, changedParagraph)).toBe(false)
    expect(isSameBlock(list, changedList)).toBe(false)
    expect(isSameBlock(table, changedTable)).toBe(false)
    expect(isSameBlock({ kind: 'text', text: 'a' }, { kind: 'heading', text: 'a' })).toBe(false)
  })
})
