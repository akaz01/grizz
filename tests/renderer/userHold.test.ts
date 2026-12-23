import { describe, expect, it } from 'vitest'
import { isLineBreak, isUserHold } from '../../src/renderer/src/terminal/userHold'

const asking = (): boolean => true
const notAsking = (): boolean => false

describe('isLineBreak', () => {
  it('Alt+Enter와 \\ 뒤의 Enter만 줄바꿈이고, 그냥 Enter는 보내기다', () => {
    expect(isLineBreak('\x1b\r', 'a')).toBe(true)
    expect(isLineBreak('\r', '\\')).toBe(true)
    expect(isLineBreak('\r', 'a')).toBe(false)
    expect(isLineBreak('a', '\\')).toBe(false)
  })
})

describe('isUserHold', () => {
  it('글자·한글·붙여넣기·지난 글 불러오기는 쓰다 만 글로 본다', () => {
    for (const data of ['a', '한', '\t', '\x1b[A', '\x1b[200~붙인 글\x1b[201~']) expect(isUserHold(data, notAsking)).toBe(true)
  })

  it('Esc와 Ctrl+C는 언제나 멈춘 것으로 본다', () => {
    for (const data of ['\x1b', '\x03']) for (const isAsking of [asking, notAsking]) expect(isUserHold(data, isAsking)).toBe(true)
  })

  it('Enter·지우기·터미널의 자동 응답과, 질문이나 메뉴에 누른 답은 아니다', () => {
    for (const data of ['\r', '\x7f', '\x1b[I', '\x1b[?1;2c', '']) expect(isUserHold(data, notAsking)).toBe(false)
    for (const data of ['1', '\x1b[B']) expect(isUserHold(data, asking)).toBe(false)
  })
})
