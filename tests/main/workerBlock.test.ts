// 일꾼 화면 끝에서 사용량 한도·로그인 문제를 알아보기 (문구 근거: Claude 문서, Codex 공개 소스, 설치된 agy의 글자)
import { describe, expect, it } from 'vitest'
import { blockOf } from '../../src/main/orchestration/workerBlock'

describe('blockOf', () => {
  it.each([
    ['claude', '  ⎿  You’ve hit your session limit · resets 3pm'],
    ['claude', "You've hit your Opus limit · resets 3pm"],
    ['claude', "You've hit your org's monthly usage limit"],
    ['claude', '  Usage limit reached · set to continue automatically at 3pm'],
    ['claude', ' ❯ 1. Stop and wait for limit to reset'],
    ['claude', 'Credit balance is too low'],
    ['codex', '■ You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro) or try again at 3:45 PM.'],
    ['codex', '■ You hit your spend cap set in your workspace. Increase your spend cap to continue.'],
    ['codex', '■ Your workspace is out of credits. Add credits to continue.'],
    ['agy', "You've reached your quota limit. Resets 3:45 PM."],
    ['agy', '⚠ Individual quota reached'],
    ['agy', '5-hour usage limit reached']
  ] as const)('%s의 한도 문구를 알아본다: %s', (agent, line) => {
    expect(blockOf(agent, ['고치는 중', line, '', '> '])).toBe('limit')
  })

  it.each([
    ['claude', '  ⎿  Not logged in · Please run /login'],
    ['claude', 'Login expired · Please run /login'],
    ['claude', 'OAuth token revoked · Please run /login'],
    ['codex', '■ Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.'],
    ['agy', "not signed in; run 'agy login' to sign in first"]
  ] as const)('%s의 로그인 문제는 한도와 구분한다: %s', (agent, line) => {
    expect(blockOf(agent, [line])).toBe('login')
  })

  it.each([
    ['claude', 'Approaching usage limit · resets at 3pm'],
    ['claude', '12 +  const text = "You\'ve hit your usage limit"'],
    ['claude', 'The error says you’ve hit your usage limit, so I handled it.'],
    ['claude', '● Usage limit reached 오류를 고쳤어요'],
    ['codex', '• Not logged in 화면을 고쳤어요'],
    ['codex', '• github is not logged in'],
    ['codex', "You've reached your quota limit"],
    ['agy', 'not signed in to MCP server docs with the current account']
  ] as const)('%s: 한도가 아닌 글은 지나친다: %s', (agent, line) => {
    expect(blockOf(agent, [line])).toBeNull()
  })

  it.each([
    ['claude', '● 이어서 고칠게요'],
    ['claude', '⏺ Bash(npm test)'],
    ['claude', ' Do you want to proceed?'],
    ['claude', '✻ Thinking… (3s · esc to interrupt)'],
    ['codex', '• Ran npm test']
  ] as const)('%s: 한도 글 뒤에 다시 일한 흔적이 있으면 막힌 것이 아니다: %s', (agent, line) => {
    const limit = agent === 'codex' ? '■ You’ve hit your usage limit.' : '  ⎿  You’ve hit your session limit · resets 3pm'
    expect(blockOf(agent, [limit, line, '> '])).toBeNull()
    expect(blockOf(agent, [line, limit, '> '])).toBe('limit')
  })

  it('입력칸 아래 상태 글은 일한 흔적으로 보지 않는다', () => {
    expect(blockOf('claude', ['  ⎿  You’ve hit your session limit · resets 3pm', '> ', '                    ● high · /effort'])).toBe('limit')
  })

  it('화면 끝 20줄만 보고, 둘 다 있으면 나중 것을 따른다', () => {
    const limit = '■ You’ve hit your usage limit. Try again later.'
    expect(blockOf('codex', [limit, ...Array.from({ length: 20 }, (_, index) => `line ${index}`)])).toBeNull()
    expect(blockOf('codex', [limit, ...Array.from({ length: 30 }, () => '  ')])).toBe('limit')
    expect(blockOf('claude', ['You’ve hit your session limit', 'Login expired · Please run /login'])).toBe('login')
  })
})
