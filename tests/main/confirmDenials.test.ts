// 확인 막대의 거절 기록: 거절 뒤에는 종류를 바꿔도 묻지 않고, 연속 거절은 종류마다 센다.
import { describe, expect, it } from 'vitest'
import {
  checkConfirm,
  ConfirmDenials,
  DENIAL_COOLDOWN_MS,
  noteConfirm,
  TERMINAL_STREAK_COOLDOWN_MS,
  type DenialRecord
} from '../../src/main/orchestration/confirmDenials'

const HOUR = 3_600_000

describe('checkConfirm·noteConfirm', () => {
  it('시간 초과는 60초 막지만 연속 횟수는 늘리지 않고, 창 없음·지휘 종료로 거둔 것은 아무것도 바꾸지 않는다', () => {
    const declined = noteConfirm(noteConfirm(undefined, 'terminal', 'declined', 0), 'terminal', 'declined', 100_000)
    const timedOut = noteConfirm(declined, 'terminal', 'timeout', 200_000)
    expect(timedOut).toEqual({ lastAt: 200_000, streaks: { terminal: 2, limit: 0 } })
    expect(checkConfirm(timedOut, 'terminal', 200_000 + DENIAL_COOLDOWN_MS - 1)).toMatchObject({ ok: false, error: expect.stringContaining('not answered') })
    expect(noteConfirm(declined, 'terminal', 'unavailable', 300_000)).toBe(declined)
    expect(noteConfirm(declined, 'limit', 'cancelled', 300_000)).toBe(declined)
    expect(noteConfirm(undefined, 'terminal', 'unavailable', 0)).toBeUndefined()
  })

  it('어떤 종류든 거절 뒤 60초는 모든 종류를 막는다 (터미널 명령 ↔ 일꾼 한도를 번갈아 물어 피하지 못하게)', () => {
    const terminalDeclined = noteConfirm(undefined, 'terminal', 'declined', 1000)
    expect(checkConfirm(terminalDeclined, 'limit', 1000 + DENIAL_COOLDOWN_MS - 1)).toMatchObject({ ok: false, error: expect.stringContaining('worker-limit') })
    expect(checkConfirm(terminalDeclined, 'limit', 1000 + DENIAL_COOLDOWN_MS)).toMatchObject({ ok: true })
    const limitDeclined = noteConfirm(undefined, 'limit', 'declined', 1000)
    expect(checkConfirm(limitDeclined, 'terminal', 1000 + DENIAL_COOLDOWN_MS - 1)).toMatchObject({ ok: false, error: expect.stringContaining('term-open') })
  })

  it('[실행·허용]은 그 종류의 연속 횟수만 지우고, 다른 거절로 막는 시간은 남긴다', () => {
    const limitDeclined = noteConfirm(undefined, 'limit', 'declined', 1000)
    // 거절 전에 줄에 서 있던 터미널 질문을 [실행]해도 한도 거절의 60초 막기는 그대로다
    const approvedTerminal = noteConfirm(limitDeclined, 'terminal', 'approved', 2000)
    expect(approvedTerminal).toEqual({ lastAt: 1000, streaks: { terminal: 0, limit: 1 } })
    expect(checkConfirm(approvedTerminal, 'terminal', 2000)).toMatchObject({ ok: false })
    const once = noteConfirm(undefined, 'terminal', 'declined', 1000)
    expect(noteConfirm(once, 'terminal', 'approved', 1000 + DENIAL_COOLDOWN_MS)).toBeUndefined()
  })

  it('터미널 명령을 연속 3번 거절하면 120초 막고 대화로 사용자에게 먼저 물으라고 알린다', () => {
    let record: DenialRecord | undefined
    for (const at of [0, 100_000, 200_000]) record = noteConfirm(record, 'terminal', 'declined', at)
    expect(record?.streaks.terminal).toBe(3)
    expect(checkConfirm(record, 'terminal', 200_000 + DENIAL_COOLDOWN_MS + 1)).toMatchObject({
      ok: false,
      error: expect.stringContaining('ask the user in the conversation')
    })
    expect(checkConfirm(record, 'terminal', 200_000 + TERMINAL_STREAK_COOLDOWN_MS)).toMatchObject({ ok: true })
    // 터미널 연속 거절이 일꾼 한도를 끝까지 막지는 않는다
    expect(checkConfirm(record, 'limit', 200_000 + DENIAL_COOLDOWN_MS)).toMatchObject({ ok: true })
  })

  it('일꾼 한도를 연속 3번 거절하면 그 지휘가 끝날 때까지 worker-limit을 막는다 (터미널 명령은 60초 뒤 다시 된다)', () => {
    let record: DenialRecord | undefined
    for (const at of [0, 100_000, 200_000]) record = noteConfirm(record, 'limit', 'declined', at)
    expect(checkConfirm(record, 'limit', 200_000 + 24 * HOUR)).toMatchObject({
      ok: false,
      error: expect.stringContaining('ask the user in the conversation')
    })
    expect(checkConfirm(record, 'terminal', 200_000 + DENIAL_COOLDOWN_MS)).toMatchObject({ ok: true })
    // 터미널 명령을 [실행]해도 한도 막기는 풀리지 않는다
    const afterTerminal = noteConfirm(record, 'terminal', 'approved', 200_000 + HOUR)
    expect(checkConfirm(afterTerminal, 'limit', 200_000 + 2 * HOUR)).toMatchObject({ ok: false })
  })
})

describe('ConfirmDenials', () => {
  it('지휘마다 따로 세고, 지휘가 끝나면 기록을 지운다', () => {
    const clock = { now: 0 }
    const denials = new ConfirmDenials(() => clock.now)
    denials.note('r-1', 'limit', 'declined')
    expect(denials.check('r-1', 'terminal')).toMatchObject({ ok: false })
    expect(denials.check('r-2', 'terminal')).toMatchObject({ ok: true })
    denials.endRun('r-1')
    expect(denials.check('r-1', 'terminal')).toMatchObject({ ok: true })
  })
})
