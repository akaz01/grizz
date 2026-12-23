import { describe, expect, it } from 'vitest'
import { findLocalUrl, hasPendingInput, mayHaveLocalUrl, readWorkReport, shouldMakeCard, WORK_CARD_MIN_MS } from '../../src/renderer/src/terminal/workReport'

// Claude Code가 한 번 일하고 끝냈을 때의 화면 (Windows는 ●, 다른 곳은 ⏺)
const CLAUDE_SCREEN = [
  '> 로그인이 가끔 풀려. 고쳐 줘',
  '',
  '● 로그인 문제를 살펴볼게요.',
  '',
  '● Read(src/auth/login.ts)',
  '  ⎿  Read 88 lines',
  '',
  '● Update(src/auth/login.ts)',
  '  ⎿  Updated src/auth/login.ts with 6 additions and 2 removals',
  '',
  '⏺ Write(src/auth/login.test.ts)',
  '  ⎿  Wrote 24 lines to src/auth/login.test.ts',
  '',
  '● Update(src/auth/login.ts)',
  '  ⎿  Updated src/auth/login.ts with 1 addition',
  '',
  '● Bash(npm test)',
  '  ⎿  12 passed',
  '',
  '● 로그인이 가끔 저절로 풀리던 문제를 고쳤어요. 새 로그인 정보를',
  '  두 번 동시에 받다가 꼬이던 것을 한 번만 받도록 바꿨어요.',
  '',
  '╭──────────────────────────────╮',
  '│ >                            │',
  '╰──────────────────────────────╯',
  '  ⏵⏵ accept edits on'
]

// agy: 도구 줄만 ●로 시작하고, 말은 표시 없이 두 칸 들여 쓴다
const AGY_SCREEN = [
  '> 로그인이 가끔 풀려.',
  '  고쳐 줘',
  '',
  '  먼저 살펴볼게요.',
  '',
  '● Edited 1 file (src/login.ts)',
  '● Created 2 files (a.ts, b.ts) (ctrl+o to expand)',
  '● Ran (npm test)',
  '',
  '  로그인이 풀리던 문제를 고쳤어요.',
  '  시험도 모두 통과했어요.',
  '',
  '  더 필요한 것이 있으면 말해 주세요.',
  '─────────────',
  '>',
  '─────────────'
]

describe('agy의 끝난 일 읽기', () => {
  it('마지막 도구 사용 뒤의 첫 문단과 고친 파일을 읽는다', () => {
    expect(readWorkReport(AGY_SCREEN, 'agy')).toEqual({
      summary: '로그인이 풀리던 문제를 고쳤어요. 시험도 모두 통과했어요.',
      files: ['src/login.ts', 'a.ts', 'b.ts']
    })
  })

  it('허락하지 않아 멈춘 수정은 고친 파일로 세지 않는다', () => {
    const screen = ['> 고쳐 줘', '', '● Edited 1 file (a.ts)', '● Edited 1 file (note.txt) (ctrl+o to expand)', '  ⎿  Interrupted · What should Antigravity CLI do instead?']
    expect(readWorkReport(screen, 'agy')).toEqual({ summary: null, files: ['a.ts'] })
  })

  it('도구를 쓰지 않았으면 여러 문단으로 보낸 글을 답으로 잘못 읽지 않게 비워 둔다', () => {
    expect(readWorkReport(['> 첫 문단', '', '  둘째 문단', '', '  네, 알겠어요.'], 'agy')).toEqual({ summary: null, files: [] })
  })
})

describe('끝난 일 읽기', () => {
  it('마지막 정리 글(도구 사용 줄이 아닌 것)과 고친 파일을 겹치지 않게 읽는다', () => {
    const report = readWorkReport(CLAUDE_SCREEN)
    expect(report.summary).toBe('로그인이 가끔 저절로 풀리던 문제를 고쳤어요. 새 로그인 정보를 두 번 동시에 받다가 꼬이던 것을 한 번만 받도록 바꿨어요.')
    expect(report.files).toEqual(['src/auth/login.ts', 'src/auth/login.test.ts'])
  })

  it('읽기·명령만 했으면 고친 파일이 없고, 정리 글이 없으면 null', () => {
    expect(readWorkReport(['● Read(a.ts)', '  ⎿  Read 3 lines', '● Bash(ls)'])).toEqual({ summary: null, files: [] })
  })

  it('정리 글이 너무 길면 줄여서 보여 준다', () => {
    const report = readWorkReport([`● ${'가'.repeat(400)}`])
    expect(report.summary?.length).toBeLessThanOrEqual(240)
    expect(report.summary?.endsWith('…')).toBe(true)
  })

  it('AI 탭이 오래 일하고 허락을 기다리지 않을 때만 카드를 띄운다', () => {
    expect(shouldMakeCard('claude', WORK_CARD_MIN_MS, false)).toBe(true)
    expect(shouldMakeCard('codex', WORK_CARD_MIN_MS + 1, false)).toBe(true)
    expect(shouldMakeCard('claude', WORK_CARD_MIN_MS - 1, false)).toBe(false)
    expect(shouldMakeCard('claude', WORK_CARD_MIN_MS, true)).toBe(false)
    expect(shouldMakeCard('shell', WORK_CARD_MIN_MS * 10, false)).toBe(false)
  })
})

describe('입력칸에 쓰던 글', () => {
  it('Claude 입력칸이 비어 있거나 처음 안내 글이면 없음, 글이 있으면 있음', () => {
    expect(hasPendingInput(['╭────╮', '│ >                │', '╰────╯'])).toBe(false)
    expect(hasPendingInput(['│ > Try "how does <filepath> work?" │'])).toBe(false)
    expect(hasPendingInput(['│ > 로그인 화면 색         │'])).toBe(true)
    expect(hasPendingInput(['> 쓰던 글'])).toBe(true)
    expect(hasPendingInput(['PS C:\\shop> '])).toBe(false)
  })
})

describe('개발 서버 주소 찾기', () => {
  it.each([
    ['  - Local:        http://localhost:3000', 'http://localhost:3000'],
    ['  ➜  Local:   http://127.0.0.1:5173/', 'http://127.0.0.1:5173'],
    ['Listening on http://0.0.0.0:8000.', 'http://localhost:8000'],
    ['\u001b[32mready\u001b[0m on \u001b[36mhttp://localhost:3001\u001b[0m', 'http://localhost:3001'],
    ['Server listening on http://localhost:4000/api/health?x=1', 'http://localhost:4000'],
    ['curl http://localhost:8080/api/reset?all=1', null],
    ['\u001b]8;;http://localhost:9999\u001b\\link\u001b]8;;\u001b\\ ready on http://localhost:3002', 'http://localhost:3002'],
    ['see https://example.com', null],
    ['no address here', null]
  ])('%j → %s', (output, url) => {
    expect(findLocalUrl(output)).toBe(url)
  })

  it('주소가 있을 수도 있는 글만 자세히 본다', () => {
    expect(mayHaveLocalUrl('http://localhost:3000')).toBe(true)
    expect(mayHaveLocalUrl('compiled in 640ms')).toBe(false)
  })
})
