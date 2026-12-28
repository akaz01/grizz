import { describe, expect, it } from 'vitest'
import { countAwaiting, splitRunTasks } from '../../src/renderer/src/state/runList'
import type { RunTaskSummary } from '../../src/shared/ipc'

const task = (id: string, status: RunTaskSummary['status'], isAwaitingUser = false): RunTaskSummary => ({
  id,
  title: id,
  status,
  summary: null,
  reason: null,
  workerTabId: null,
  mergeState: 'none',
  model: null,
  isAwaitingUser
})
const ids = (tasks: readonly RunTaskSummary[]): string[] => tasks.map(({ id }) => id)

describe('splitRunTasks (끝난 일을 한 줄로 모으기)', () => {
  it('끝난 일이 둘 이상이면 하고 있는 일과 나누고, 순서는 그대로 둔다', () => {
    const { shown, folded } = splitRunTasks([task('T1', 'done'), task('T2', 'running'), task('T3', 'done'), task('T4', 'waiting')])
    expect(ids(shown)).toEqual(['T2', 'T4'])
    expect(ids(folded)).toEqual(['T1', 'T3'])
  })

  it('끝난 일이 하나뿐이면 모으지 않는다 (줄 수가 줄지 않는다)', () => {
    const { shown, folded } = splitRunTasks([task('T1', 'done'), task('T2', 'running')])
    expect(ids(shown)).toEqual(['T1', 'T2'])
    expect(folded).toEqual([])
  })

  it('실패하거나 멈춘 일은 숨기지 않는다', () => {
    const { shown } = splitRunTasks([task('T1', 'done'), task('T2', 'failed'), task('T3', 'stopped'), task('T4', 'done')])
    expect(ids(shown)).toEqual(['T2', 'T3'])
  })

  it('끝났다고 적혀 있어도 허락을 기다리면 숨기지 않는다', () => {
    const { shown } = splitRunTasks([task('T1', 'done'), task('T2', 'done', true), task('T3', 'done')])
    expect(ids(shown)).toEqual(['T2'])
  })
})

describe('countAwaiting (접힌 제목 줄에 보일 허락 필요)', () => {
  it('허락을 기다리는 일꾼만 센다', () => {
    expect(countAwaiting([task('T1', 'running', true), task('T2', 'running'), task('T3', 'running', true)])).toBe(2)
    expect(countAwaiting([])).toBe(0)
  })
})
