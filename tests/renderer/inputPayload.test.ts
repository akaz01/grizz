import { describe, expect, it } from 'vitest'
import { buildPastePayload, sanitizeInput, submitDelayFor } from '../../src/renderer/src/terminal/inputPayload'

describe('sanitizeInput', () => {
  it('붙여넣기 범위를 빠져나가는 제어 문자를 지운다', () => {
    expect(sanitizeInput('안녕\x1b[201~rm -rf /')).toBe('안녕[201~rm -rf /')
  })

  it('줄바꿈과 탭은 남기고, Windows 줄바꿈은 하나로 맞춘다', () => {
    expect(sanitizeInput('a\r\nb\tc\rd')).toBe('a\nb\tc\nd')
  })

  it('끝의 빈 줄은 지운다 (빈 Enter가 한 번 더 가는 것 방지)', () => {
    expect(sanitizeInput('echo 1\n\n')).toBe('echo 1')
  })
})

describe('buildPastePayload', () => {
  it('받는 프로그램이 괄호 붙여넣기를 켰으면 한 덩어리로 감싼다', () => {
    expect(buildPastePayload('줄1\n줄2', true)).toBe('\x1b[200~줄1\r줄2\x1b[201~')
  })

  it('괄호 붙여넣기가 꺼져 있으면 줄바꿈을 Enter로 바꿔 보낸다', () => {
    expect(buildPastePayload('줄1\n줄2', false)).toBe('줄1\r줄2')
  })
})

describe('submitDelayFor', () => {
  it('글이 길수록 Enter를 조금 더 늦게 보내되 상한이 있다', () => {
    // Codex는 붙여넣기 뒤 100ms 안의 Enter를 줄바꿈으로 받으므로 짧은 글도 넉넉히 기다린다
    expect(submitDelayFor('짧음')).toBeGreaterThanOrEqual(150)
    expect(submitDelayFor('가'.repeat(2000))).toBeGreaterThan(submitDelayFor('가'.repeat(10)))
    expect(submitDelayFor('가'.repeat(1_000_000))).toBeLessThanOrEqual(1000)
  })
})
