import { describe, expect, it } from 'vitest'
import { canSendTo, checkLook, checkStall, LOOK_AFTER_MS, onSignal, STALL_AFTER_MS, type TabSignal } from '../../src/main/orchestration/workerWatch'

const busy: TabSignal = { isRunning: true, activity: 'busy', isAwaitingApproval: false }
const quiet: TabSignal = { isRunning: true, activity: 'quiet', isAwaitingApproval: false }
const asking: TabSignal = { isRunning: true, activity: 'quiet', isAwaitingApproval: true }

describe('onSignal', () => {
  it('허락을 기다리기 시작할 때 한 번만 needs_user를 알린다', () => {
    const first = onSignal(undefined, busy, 0)
    expect(first.event).toBeNull()
    const waiting = onSignal(first.state, asking, 1000)
    expect(waiting.event).toBe('needs_user')
    expect(onSignal(waiting.state, asking, 2000).event).toBeNull()
  })

  it('처음 받은 상태가 이미 허락 대기면 바로 알린다', () => {
    expect(onSignal(undefined, asking, 0).event).toBe('needs_user')
  })
})

describe('checkStall', () => {
  it('보고 없이 오래 조용하면 한 번만 stalled를 알린다', () => {
    const { state } = onSignal(onSignal(undefined, busy, 0).state, quiet, 1000)
    expect(checkStall(state, 1000 + STALL_AFTER_MS - 1).event).toBeNull()
    const stalled = checkStall(state, 1000 + STALL_AFTER_MS)
    expect(stalled.event).toBe('stalled')
    expect(checkStall(stalled.state, 1000 + STALL_AFTER_MS * 3).event).toBeNull()
  })

  it('다시 일하다 멈추면 또 알릴 수 있다', () => {
    let state = onSignal(undefined, quiet, 0).state
    state = checkStall(state, STALL_AFTER_MS).state
    state = onSignal(state, busy, STALL_AFTER_MS + 10).state
    state = onSignal(state, quiet, STALL_AFTER_MS + 20).state
    expect(checkStall(state, STALL_AFTER_MS * 2 + 20).event).toBe('stalled')
  })

  it('허락을 기다리는 중이거나 셸이 꺼졌으면 멈춤으로 보지 않는다', () => {
    expect(checkStall(onSignal(undefined, asking, 0).state, STALL_AFTER_MS * 2).event).toBeNull()
    const stopped = onSignal(undefined, { ...quiet, isRunning: false }, 0).state
    expect(checkStall(stopped, STALL_AFTER_MS * 2).event).toBeNull()
  })
})

describe('checkLook', () => {
  it('멈춘 뒤 한 번만 화면을 보고, 다시 일하다 멈추면 또 본다 (허락을 기다릴 때도)', () => {
    let state = onSignal(undefined, asking, 0).state
    expect(checkLook(state, LOOK_AFTER_MS - 1).isDue).toBe(false)
    const looked = checkLook(state, LOOK_AFTER_MS)
    expect(looked.isDue).toBe(true)
    expect(checkLook(looked.state, LOOK_AFTER_MS * 2).isDue).toBe(false)
    state = onSignal(looked.state, busy, LOOK_AFTER_MS * 2).state
    expect(checkLook(state, LOOK_AFTER_MS * 9).isDue).toBe(false)
    state = onSignal(state, quiet, LOOK_AFTER_MS * 9).state
    expect(checkLook(state, LOOK_AFTER_MS * 10).isDue).toBe(true)
  })

  it('셸이 꺼졌으면 보지 않는다', () => {
    expect(checkLook(onSignal(undefined, { ...quiet, isRunning: false }, 0).state, LOOK_AFTER_MS).isDue).toBe(false)
  })
})

describe('canSendTo', () => {
  it('조용하고 허락을 기다리지 않을 때만 보낼 수 있다', () => {
    expect(canSendTo(onSignal(undefined, quiet, 0).state)).toEqual({ ok: true })
    expect(canSendTo(onSignal(undefined, busy, 0).state).ok).toBe(false)
    expect(canSendTo(onSignal(undefined, asking, 0).state)).toMatchObject({
      ok: false,
      error: expect.stringContaining('only the user')
    })
    expect(canSendTo(undefined).ok).toBe(false)
  })
})
