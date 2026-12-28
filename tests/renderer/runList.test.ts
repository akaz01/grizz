import { describe, expect, test } from 'vitest'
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
const ids = (tasks: readonly RunTaskSummary[]): string[] => tasks.map((item) => item.id)

describe('일꾼 목록에서 끝난 일 모으기', () => {
  test('끝난 일이 둘 이상이면 따로 모으고, 양쪽 모두 원래 순서를 지킨다', () => {
    const groups = splitRunTasks([task('T1', 'done'), task('T2', 'running'), task('T3', 'done'), task('T4', 'waiting')])
    expect(ids(groups.shown)).toEqual(['T2', 'T4'])
    expect(ids(groups.folded)).toEqual(['T1', 'T3'])
  })

  test('끝난 일이 하나뿐이면 모으지 않는다', () => {
    const groups = splitRunTasks([task('T1', 'done'), task('T2', 'running')])
    expect(ids(groups.shown)).toEqual(['T1', 'T2'])
    expect(groups.folded).toEqual([])
  })

  test('실패하거나 멈춘 일은 계속 보여 준다', () => {
    const groups = splitRunTasks([task('T1', 'done'), task('T2', 'failed'), task('T3', 'stopped'), task('T4', 'done')])
    expect(ids(groups.shown)).toEqual(['T2', 'T3'])
    expect(ids(groups.folded)).toEqual(['T1', 'T4'])
  })

  test('끝났어도 허락을 기다리면 계속 보여 준다', () => {
    const groups = splitRunTasks([task('T1', 'done'), task('T2', 'done', true), task('T3', 'done')])
    expect(ids(groups.shown)).toEqual(['T2'])
    expect(ids(groups.folded)).toEqual(['T1', 'T3'])
  })

  test('일이 없으면 둘 다 비어 있다', () => {
    expect(splitRunTasks([])).toEqual({ shown: [], folded: [] })
  })

  test('허락을 기다리는 일꾼의 수를 센다', () => {
    expect(countAwaiting([task('T1', 'running', true), task('T2', 'running'), task('T3', 'done', true)])).toBe(2)
    expect(countAwaiting([])).toBe(0)
  })
})
