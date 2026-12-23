import { describe, expect, it } from 'vitest'
import { appendRequest, titleOf } from '../../src/renderer/src/state/savedRequests'
import { isSaved, isSavedRequest, MAX_SAVED_REQUESTS, MAX_SAVED_REQUEST_LENGTH, saveRequest } from '../../src/shared/savedRequests'

describe('자주 쓰는 부탁', () => {
  it('앞뒤 빈칸을 떼고 맨 위에 저장한다. 원래 목록은 바꾸지 않는다', () => {
    const list = ['옛 부탁']
    expect(saveRequest(list, '  테스트하고 커밋해 줘\n')).toEqual({ ok: true, data: ['테스트하고 커밋해 줘', '옛 부탁'] })
    expect(list).toEqual(['옛 부탁'])
  })

  it('이미 있는 부탁은 두 번 저장하지 않고 맨 위로 올린다', () => {
    expect(saveRequest(['가', '나'], '나 ')).toEqual({ ok: true, data: ['나', '가'] })
    expect(isSaved(['가', '나'], ' 나')).toBe(true)
    expect(isSaved(['가'], '')).toBe(false)
  })

  it('빈 글·너무 긴 글·꽉 찬 목록은 까닭을 알려 주고 저장하지 않는다', () => {
    const full = Array.from({ length: MAX_SAVED_REQUESTS }, (_, index) => `부탁 ${index}`)
    expect(saveRequest([], ' \n ').ok).toBe(false)
    expect(saveRequest([], '가'.repeat(MAX_SAVED_REQUEST_LENGTH + 1)).ok).toBe(false)
    expect(saveRequest(full, '새 부탁').ok).toBe(false)
    expect(saveRequest(full, '부탁 3').ok).toBe(true)
  })

  it('윈도우 줄바꿈은 보통 줄바꿈으로, 보이지 않는 제어 글자는 빼고 저장한다', () => {
    expect(saveRequest([], '첫 줄\r\n둘\x1b째\t줄')).toEqual({ ok: true, data: ['첫 줄\n둘째\t줄'] })
  })

  it('저장한 글은 다시 읽을 때도 모두 받아들인다', () => {
    for (const text of [' 가 ', '\u3000나\ufeff', '첫\r\n\t둘\u0000', '\u202e다\n', '🙂']) {
      const saved = saveRequest([], text)
      expect(saved.ok && saved.data.every(isSavedRequest)).toBe(true)
    }
  })

  it('고르면 쓰던 글 뒤에 이어 붙인다', () => {
    expect(appendRequest('', '커밋해 줘')).toBe('커밋해 줘')
    expect(appendRequest('버그 고치고 ', '커밋해 줘')).toBe('버그 고치고 커밋해 줘')
  })

  it('목록에는 첫 줄만 보이고, 여러 줄이면 줄 수를 알려 준다', () => {
    expect(titleOf('한 줄')).toEqual({ line: '한 줄', more: 0 })
    expect(titleOf('첫 줄\n둘\n셋')).toEqual({ line: '첫 줄', more: 2 })
  })
})
