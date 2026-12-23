import { describe, expect, it } from 'vitest'
import type { RunSummary, RunTaskSummary } from '../../src/shared/ipc'
import { RunAlerts } from '../../src/renderer/src/state/runAlerts'

const task = (id: string, status: RunTaskSummary['status']): RunTaskSummary => ({
  id,
  title: `일 ${id}`,
  status,
  summary: null,
  reason: null,
  workerTabId: null,
  mergeState: 'none',
  model: null,
  isAwaitingUser: false
})
const run = (...statuses: RunTaskSummary['status'][]): RunSummary => ({
  runId: 'r1',
  projectId: 'p1',
  status: 'active',
  orchestratorTabId: 'orch',
  tasks: statuses.map((status, index) => task(`T${index + 1}`, status)),
  hasNews: false,
  terms: []
})

describe('RunAlerts (맡긴 일이 모두 끝났는지)', () => {
  it('하나씩 끝날 때는 조용하고, 모두 끝나면 한 번만 알린다', () => {
    const alerts = new RunAlerts()
    expect(alerts.update([run('running', 'waiting')])).toEqual([])
    expect(alerts.update([run('done', 'running')])).toEqual([])
    expect(alerts.update([run('done', 'done')]).map((ended) => ended.runId)).toEqual(['r1'])
    expect(alerts.take('orch')?.tasks).toHaveLength(2)
    expect(alerts.take('orch')).toBeNull()
    expect(alerts.update([run('done', 'done')])).toEqual([])
  })

  it('끝난 뒤에 일을 더 맡기면, 새로 맡긴 일이 끝날 때 다시 알린다', () => {
    const alerts = new RunAlerts()
    alerts.update([run('running')])
    alerts.update([run('done')])
    alerts.take('orch')
    expect(alerts.update([run('done', 'running')])).toEqual([])
    expect(alerts.update([run('done', 'done')])).toHaveLength(1)
    expect(alerts.take('orch')?.tasks.map((item) => item.id)).toEqual(['T2'])
  })

  it('시작하지 않은 일만 남기고 지휘를 끝내면 알리지 않는다', () => {
    const never = new RunAlerts()
    never.update([run('waiting')])
    expect(never.update([])).toEqual([])
    const after = new RunAlerts()
    after.update([run('running')])
    after.update([run('done')])
    after.take('orch')
    after.update([run('done', 'waiting')])
    expect(after.update([])).toEqual([])
    expect(after.take('orch')).toBeNull()
  })

  it('알리기 전에 일을 더 맡기면 미뤄서 한 번에 알린다', () => {
    const alerts = new RunAlerts()
    alerts.update([run('running')])
    expect(alerts.update([run('done')])).toHaveLength(1)
    alerts.update([run('done', 'running')])
    expect(alerts.take('orch')).toBeNull()
    expect(alerts.update([run('done', 'done')])).toHaveLength(1)
    expect(alerts.take('orch')?.tasks).toHaveLength(2)
  })

  it('Orchestrator가 지휘를 끝내 목록에서 사라져도 놓치지 않는다', () => {
    const alerts = new RunAlerts()
    alerts.update([run('done', 'running')])
    expect(alerts.update([])).toHaveLength(1)
    expect(alerts.take('orch')?.tasks.map((item) => item.status)).toEqual(['done'])
    expect(alerts.update([])).toEqual([])
  })

  it('앱을 켰을 때 이미 끝나 있던 일은 알리지 않는다', () => {
    const alerts = new RunAlerts()
    expect(alerts.update([run('done', 'stopped')])).toEqual([])
    expect(alerts.take('orch')).toBeNull()
  })

  it('일하는 일꾼이 있는지 안다', () => {
    const alerts = new RunAlerts()
    alerts.update([run('running')])
    expect(alerts.isWorking('orch')).toBe(true)
    alerts.update([run('waiting')])
    expect(alerts.isWorking('orch')).toBe(false)
    expect(alerts.isWorking('다른 탭')).toBe(false)
  })
})
