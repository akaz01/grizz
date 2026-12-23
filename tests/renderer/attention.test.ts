import { describe, expect, it } from 'vitest'
import { attentionAfterWork, detectApproval, isAskingUser } from '../../src/renderer/src/terminal/attention'

describe('detectApproval (허락을 묻는 화면인지)', () => {
  it.each([
    ['Claude 권한 묻기', ['Do you want to proceed?', '❯ 1. Yes', '  2. No']],
    ['Claude 파일 수정 묻기', ['Do you want to make this edit to app.ts?']],
    ['Claude 폴더 신뢰', ['❯ No, exit', '  Yes, I trust this folder', 'Enter to confirm · Esc to cancel']],
    ['Codex 명령 허락', ['Would you like to run the following command?', '› 1. Yes, proceed']],
    ['agy 명령 허락', ['Run this command?', '  npm test', '> 1. Yes, run once', '  2. No']],
    ['agy: 화살표로 거절을 고른 화면', ['Run this command?', '  npm test', '  1. Yes, run once', '> 2. No, and tell the agent']],
    ['agy: 질문이 위로 밀려난 화면', ['  1. Yes, run once', '> 4. No']],
    ['agy 폴더 신뢰', ['Do you trust the contents of this project?', '> Yes, I trust this folder', '  No, exit']],
    ['agy 파일 만들기', ['Allow creation of this file?']],
    ['셸의 y/n 질문', ['정말 지울까요? (y/n)']]
  ])('%s', (_name, lines) => {
    expect(detectApproval(lines)).toBe(true)
  })

  it('평범한 출력은 아니다', () => {
    expect(detectApproval(['빌드 완료', 'PS C:\\shop>'])).toBe(false)
    expect(detectApproval(['  1. Yes, 이 방법이 더 빨라요', 'We should allow edits to this file later'])).toBe(false)
    expect(detectApproval(['> 무엇을 도와드릴까요?'])).toBe(false)
  })
})

describe('isAskingUser (앱이 Enter를 누르면 대신 답하게 되는 화면인지)', () => {
  it('허락 질문과 고르는 메뉴를 알아본다', () => {
    for (const line of ['Do you want to proceed?', '❯ 1. 빨강', '│ › 2. Blue', 'Enter to select · Tab to move · Esc to cancel']) {
      expect(isAskingUser([line])).toBe(true)
    }
  })

  it('빈 입력칸과 보통 글은 아니다', () => {
    for (const line of ['❯ ', '> ', '1. 먼저 시험을 고쳤어요', '  esc to interrupt', '❯ Try "fix lint errors"']) expect(isAskingUser([line])).toBe(false)
  })
})

describe('attentionAfterWork (일이 멈췄을 때 표시할지)', () => {
  it('보고 있는 탭이면 표시하지 않는다', () => {
    expect(attentionAfterWork({ kind: 'claude', busyMs: 60_000, isApproval: true, isVisible: true })).toBe('none')
  })

  it('허락을 묻는 화면이면 짧게 일했어도 바로 "허락 필요"', () => {
    expect(attentionAfterWork({ kind: 'claude', busyMs: 200, isApproval: true, isVisible: false })).toBe('approval')
  })

  it('Claude·Codex는 3초 넘게 일하고 멈추면 "완료"', () => {
    expect(attentionAfterWork({ kind: 'codex', busyMs: 3_500, isApproval: false, isVisible: false })).toBe('done')
    expect(attentionAfterWork({ kind: 'claude', busyMs: 1_000, isApproval: false, isVisible: false })).toBe('none')
  })

  it('일반 터미널은 8초 넘게 걸린 명령만 "완료" (프롬프트가 잠깐 찍힌 것은 무시)', () => {
    expect(attentionAfterWork({ kind: 'shell', busyMs: 9_000, isApproval: false, isVisible: false })).toBe('done')
    expect(attentionAfterWork({ kind: 'shell', busyMs: 2_000, isApproval: false, isVisible: false })).toBe('none')
  })
})
