import { describe, expect, it } from 'vitest'
import { showsAutoApprove } from '../../src/main/orchestration/adoptSafety'

describe('허락 없이 고치는 모드 알아보기', () => {
  it('Claude Code의 accept edits on·bypass permissions on 을 알아본다', () => {
    expect(showsAutoApprove(['> ', '  ⏵⏵ accept edits on (shift+tab to cycle)'])).toBe(true)
    expect(showsAutoApprove(['  ⏵⏵ bypass permissions on'])).toBe(true)
  })

  it('좁은 칸에서 두 줄로 나뉜 표시도 알아본다', () => {
    expect(showsAutoApprove(['  ⏵⏵ accept ed', 'its on (shift+tab)'])).toBe(true)
  })

  it('Codex의 danger-full-access·approval: never·--yolo 를 알아본다', () => {
    expect(showsAutoApprove(['sandbox: danger-full-access'])).toBe(true)
    expect(showsAutoApprove(['approval: never'])).toBe(true)
    expect(showsAutoApprove(['codex --yolo'])).toBe(true)
  })

  it('보통 화면은 막지 않는다', () => {
    expect(showsAutoApprove(['> 로그인 화면 만들어 줘', '  ? for shortcuts'])).toBe(false)
    expect(showsAutoApprove(['sandbox: workspace-write', 'approval: on-request'])).toBe(false)
  })
})

describe('대화 내용을 모드로 잘못 보지 않기', () => {
  it('화면 위쪽 대화의 보통 문장은 막지 않는다', () => {
    const screen = [
      '● I will run the tests whenever asked.',
      '  Approval. Never mind the old token,',
      '  the full',
      '  access token is in .env; do not use --dangerously-skip-permissions or yolo mode.',
      '',
      '> ',
      '  ? for shortcuts'
    ]
    expect(showsAutoApprove(screen)).toBe(false)
  })

  it('위쪽에 있어도 모드 표시 모양 그대로면 막는다', () => {
    expect(showsAutoApprove(['  sandbox: danger-full-access', '  approval: never', 'chat line', '> ', '  ? for shortcuts'])).toBe(true)
  })
})
