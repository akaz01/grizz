import { describe, expect, it } from 'vitest'
import { countStates, projectStateOf, tabStateOf, type StateSignal } from '../../src/renderer/src/state/tabState'

const signal = (extra: Partial<StateSignal>): StateSignal => ({ status: 'running', activity: 'quiet', attention: 'none', ...extra })

describe('탭 상태를 말 하나로', () => {
  it('아직 안 켠 탭은 꺼짐, 끝난 탭은 멈춤', () => {
    expect(tabStateOf(signal({ status: 'idle' }))).toBe('off')
    expect(tabStateOf(signal({ status: 'exited' }))).toBe('stopped')
    expect(tabStateOf(signal({ status: 'error' }))).toBe('stopped')
  })

  it('허락 필요가 작업 중보다 먼저, 작업 중이 끝남보다 먼저', () => {
    expect(tabStateOf(signal({ attention: 'approval', activity: 'busy' }))).toBe('ask')
    expect(tabStateOf(signal({ activity: 'busy', attention: 'done' }))).toBe('busy')
    expect(tabStateOf(signal({ status: 'starting' }))).toBe('busy')
    expect(tabStateOf(signal({ attention: 'done' }))).toBe('done')
    expect(tabStateOf(signal({}))).toBe('ready')
  })
})

describe('지금 상황 · 프로젝트 요약', () => {
  it('일하는 중 · 허락 필요 · 끝남만 센다', () => {
    expect(countStates(['busy', 'busy', 'ask', 'done', 'ready', 'off', 'stopped'])).toEqual({ busy: 2, ask: 1, done: 1 })
    expect(countStates([])).toEqual({ busy: 0, ask: 0, done: 0 })
  })

  it('프로젝트 한 줄에는 가장 급한 것 하나', () => {
    expect(projectStateOf([])).toBe('empty')
    expect(projectStateOf(['ready', 'busy', 'ask'])).toBe('ask')
    expect(projectStateOf(['done', 'busy'])).toBe('busy')
    expect(projectStateOf(['ready', 'done'])).toBe('done')
    expect(projectStateOf(['ready', 'off'])).toBe('rest')
  })
})
