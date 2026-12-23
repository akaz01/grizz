import { describe, expect, it } from 'vitest'
import type { RunSummary } from '../../src/shared/ipc'
import type { TerminalTab } from '../../src/shared/workspace'
import {
  elapsedText,
  groupSessions,
  nextTodo,
  pickRun,
  taskMarkOf,
  taskProgress,
  todoItems,
  type SessionEntry
} from '../../src/renderer/src/state/sidebarModel'
import type { TabState } from '../../src/renderer/src/state/tabState'

const tab = (id: string, extra: Partial<TerminalTab> = {}): TerminalTab => ({ id, projectId: 'p1', title: id, kind: 'claude', ...extra })
const entry = (id: string, state: TabState, extra: Partial<TerminalTab> = {}): SessionEntry => ({ tab: tab(id, extra), state })

const run: RunSummary = {
  runId: 'r1',
  projectId: 'p1',
  status: 'active',
  orchestratorTabId: 'boss',
  hasNews: false,
  terms: [],
  tasks: [
    { id: 'T1', title: '장바구니 합계', status: 'done', summary: '끝', reason: null, workerTabId: null, mergeState: 'none', model: null, isAwaitingUser: false },
    { id: 'T2', title: '결제 버튼', status: 'running', summary: null, reason: null, workerTabId: 'w2', mergeState: 'none', model: null, isAwaitingUser: false },
    { id: 'T3', title: '주문 메일', status: 'running', summary: null, reason: null, workerTabId: 'w3', mergeState: 'none', model: null, isAwaitingUser: true },
    { id: 'T4', title: '재고 숫자', status: 'waiting', summary: null, reason: null, workerTabId: null, mergeState: 'none', model: null, isAwaitingUser: false }
  ]
}

describe('확인할 것', () => {
  it('허락은 오래 기다린 것부터, 끝남은 최근 것부터, 허락이 먼저 온다', () => {
    const since: Record<string, number> = { a1: 300, a2: 100, d1: 200, d2: 400 }
    const entries = [entry('d1', 'done'), entry('a1', 'ask'), entry('x', 'busy'), entry('d2', 'done'), entry('a2', 'ask')]
    const items = todoItems(entries, (id) => since[id] ?? null)
    expect(items.map((item) => item.tab.id)).toEqual(['a2', 'a1', 'd2', 'd1'])
    expect(items[0]).toMatchObject({ kind: 'ask', since: 100 })
  })

  it('Ctrl+.은 지금 보는 탭 다음 것으로, 끝에서는 처음으로 간다', () => {
    const items = todoItems([entry('a', 'ask'), entry('b', 'done')], () => null)
    expect(nextTodo(items, null)?.tab.id).toBe('a')
    expect(nextTodo(items, 'a')?.tab.id).toBe('b')
    expect(nextTodo(items, 'b')?.tab.id).toBe('a')
    expect(nextTodo([], 'a')).toBeNull()
  })
})

describe('프로젝트 안 나누기', () => {
  const entries = [
    entry('boss', 'busy', { role: 'orchestrator', runId: 'r1' }),
    entry('w2', 'busy', { role: 'worker', runId: 'r1', taskId: 'T2', kind: 'codex' }),
    entry('w3', 'ask', { role: 'worker', runId: 'r1', taskId: 'T3' }),
    entry('c1', 'ready'),
    entry('s1', 'off', { kind: 'shell' }),
    entry('s2', 'stopped', { kind: 'shell' })
  ]

  it('Orchestrator 아래에 Workers 작업을 묶고, 나머지는 꺼진 것도 탭 순서 그대로 둔다', () => {
    const groups = groupSessions(entries, run)
    expect(groups.orchestrator?.tab.id).toBe('boss')
    expect(groups.workers.map((row) => [row.task.id, row.entry?.tab.id ?? null])).toEqual([
      ['T1', null],
      ['T2', 'w2'],
      ['T3', 'w3'],
      ['T4', null]
    ])
    expect(groups.sessions.map((item) => item.tab.id)).toEqual(['c1', 's1', 's2'])
  })

  it('맡긴 내 터미널과 돌려받은 터미널은 작업 줄이 아니라 제 이름으로 따로 남는다', () => {
    const boss = entry('boss', 'busy', { role: 'orchestrator', runId: 'r1' })
    const adopted = entry('w2', 'busy', { role: 'worker', runId: 'r1', taskId: 'T2', isAdopted: true })
    for (const mine of [adopted, entry('w2', 'ready')]) {
      const groups = groupSessions([boss, mine], run)
      expect(groups.workers.every((row) => row.entry === null)).toBe(true)
      expect(groups.sessions).toEqual([mine])
    }
  })

  it('같은 터미널이 여러 작업을 했어도 지금 맡은 작업에만 한 번 묶는다', () => {
    const twice: RunSummary = { ...run, tasks: run.tasks.map((task) => ({ ...task, workerTabId: 'w2' })) }
    const groups = groupSessions([entries[0], entries[1]], twice)
    expect(groups.workers.filter((row) => row.entry).map((row) => row.task.id)).toEqual(['T2'])
    expect(groups.sessions).toEqual([])
  })

  it('지휘가 없으면 Workers 묶음도 없다', () => {
    const groups = groupSessions([entry('c1', 'ready')], undefined)
    expect(groups.orchestrator).toBeNull()
    expect(groups.workers).toEqual([])
  })

  it('작업 상태: 허락 대기가 먼저, 진행 막대는 끝남·일하는 중·허락·기다림으로 센다', () => {
    const rows = groupSessions(entries, run).workers
    expect(rows.map(taskMarkOf)).toEqual(['done', 'busy', 'ask', 'wait'])
    expect(taskProgress(rows)).toEqual({ done: 1, busy: 1, ask: 1, wait: 1, fail: 0 })
  })
})

describe('보여 줄 지휘 고르기', () => {
  const old: RunSummary = { ...run, runId: 'r0', orchestratorTabId: 'gone', tasks: [] }
  it('이 프로젝트의 Orchestrator 탭이 맡은 지휘를 고르고, 없으면 마지막 것', () => {
    expect(pickRun([run, old], 'p1', ['boss'])?.runId).toBe('r1')
    expect(pickRun([run, old], 'p1', [])?.runId).toBe('r0')
    expect(pickRun([run], 'p2', ['boss'])).toBeUndefined()
  })
})

describe('지난 시간', () => {
  it.each([
    [0, '방금'],
    [59_000, '방금'],
    [60_000, '1분'],
    [59 * 60_000, '59분'],
    [2 * 3_600_000, '2시간'],
    [-5_000, '방금']
  ])('%i ms → %s', (ms, text) => {
    expect(elapsedText(ms)).toBe(text)
  })
})
