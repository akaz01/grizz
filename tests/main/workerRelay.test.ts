// AI 이어달리기: 맡긴 AI가 사용량 한도에 걸리면 다른 AI가 같은 폴더에서 이어받는다 (지휘마다 처음 한 번만 묻는다)
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ControlArgs, ControlCommand, ControlResponse } from '../../src/shared/control'
import type { WorkspaceNotice } from '../../src/shared/ipc'
import { DEFAULT_SETTINGS, type AgentKind } from '../../src/shared/settings'
import type { WorkspaceState } from '../../src/shared/workspace'
import type { ControlGrant } from '../../src/main/control/controlTokens'
import type { ApprovalOutcome } from '../../src/main/orchestration/approvalQueue'
import { Orchestrator } from '../../src/main/orchestration/orchestrator'
import { relayAgent } from '../../src/main/orchestration/relayRules'
import { planReview, reviewStartBlocker } from '../../src/main/orchestration/reviewGate'
import { writeRunFile } from '../../src/main/orchestration/runFiles'
import { addTask, afterRestart, createRun, type Run } from '../../src/main/orchestration/runModel'
import { parseRun } from '../../src/main/orchestration/runStorage'
import type { TabAccess } from '../../src/main/orchestration/tabBridge'
import type { RelayApprovalRequest } from '../../src/main/orchestration/workerRelay'
import { LOOK_AFTER_MS, STALL_AFTER_MS } from '../../src/main/orchestration/workerWatch'
import { addProject, closeTab } from '../../src/main/workspace/workspaceModel'
import { WorkspaceStore } from '../../src/main/workspace/workspaceStore'

const LIMIT: Record<AgentKind, string> = {
  claude: '  ⎿  You’ve hit your session limit · resets 3pm',
  codex: '■ You’ve hit your usage limit. Try again at 3:45 PM.',
  agy: "You've reached your quota limit. Resets 3:45 PM."
}

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

const must = (response: ControlResponse): Record<string, unknown> => {
  if (!response.ok) throw new Error(response.error)
  return response.data as Record<string, unknown>
}

async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'mterm-relay-'))
  const project = join(root, 'shop')
  mkdirSync(project)
  const store = await WorkspaceStore.open(join(root, 'workspace.json'), { saveDelayMs: 5 })
  store.update((state) => addProject(state, { id: 'p1', path: project }))
  const clock = { now: 0 }
  const screens = new Map<string, string[]>()
  const missing = new Set<AgentKind>()
  const killTab = vi.fn<(tabId: string) => void>()
  const askRelayApproval = vi.fn<(request: RelayApprovalRequest, runId?: string) => Promise<ApprovalOutcome>>(async () => 'approved')
  const broadcast = vi.fn<(state: WorkspaceState, startTabIds: string[], notice?: WorkspaceNotice) => void>()
  const peek = vi.fn<TabAccess['peek']>(async (tabId) => ({ ok: true, data: screens.get(tabId) ?? ['> '] }))
  const orchestrator = await Orchestrator.open({
    store,
    workerSettings: () => ({ defaultAgent: 'codex', autoAgents: DEFAULT_SETTINGS.autoAgents }),
    orchestratorAgent: () => 'claude',
    runsDir: join(root, 'orchestration'),
    broadcast,
    killTab,
    tabs: { peek, send: async () => ({ ok: true, data: null }), interrupt: async () => ({ ok: true, data: null }) },
    askWorkerApproval: async () => true,
    askRelayApproval,
    isAgentInstalled: (agent) => !missing.has(agent),
    inspectRepo: async () => [],
    worktreesRoot: join(root, 'worktrees'),
    readCodexModels: async () => null,
    now: () => clock.now,
    monotonicNow: () => clock.now
  })
  cleanups.push(async () => {
    orchestrator.close()
    await orchestrator.flush()
    await store.flush()
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  const opened = orchestrator.startOrchestrator('p1')
  if (!opened.ok) throw new Error(opened.error)
  const bossTab = opened.data.tabs.find((tab) => tab.role === 'orchestrator')!
  const boss: ControlGrant = { tabId: bossTab.id, role: 'orchestrator', runId: bossTab.runId }
  const ask = (command: ControlCommand, args: ControlArgs = {}, grant = boss): Promise<ControlResponse> => orchestrator.handle(command, args, grant)
  let since = 0
  return {
    store, clock, screens, missing, killTab, askRelayApproval, broadcast, peek, orchestrator, boss, ask,
    async start(id: string, agent: AgentKind = 'codex'): Promise<string> {
      const file = await writeRunFile(project, boss.runId!, `${id}.md`, `# ${id}`)
      if (!file.ok) throw new Error(file.error)
      must(await ask('task-add', { id, title: '배송비 고치기', agent, 'brief-file': file.data, files: `src/${id}` }))
      return must(await ask('worker-start', { task: id })).tabId as string
    },
    /** 그 탭이 이 글을 보이며 멈춘 채로 확인 시간이 지났다 */
    async stopWith(tabId: string, line: string, isAwaitingApproval = false): Promise<void> {
      screens.set(tabId, [line, '> '])
      orchestrator.tabSignal(tabId, { isRunning: true, activity: 'busy', isAwaitingApproval: false })
      orchestrator.tabSignal(tabId, { isRunning: true, activity: 'quiet', isAwaitingApproval })
      clock.now += LOOK_AFTER_MS
      orchestrator.checkStalls()
      await new Promise((resolve) => setTimeout(resolve, 20))
    },
    task: (id: string) => (orchestrator.describe(boss) as { tasks: Record<string, unknown>[] }).tasks.find((task) => task.id === id)!,
    workerTabs: () => store.get().tabs.filter((tab) => tab.role === 'worker'),
    async events(): Promise<Record<string, unknown>[]> {
      const answer = must(await ask('wait', { timeout: '1', since: String(since) }))
      since = answer.nextSince as number
      return answer.events as Record<string, unknown>[]
    },
    notices: () => broadcast.mock.calls.flatMap(([, , notice]) => (notice ? [notice] : []))
  }
}

describe('이어받기', () => {
  it('한도에 걸리면 한 번 묻고, 허락하면 다른 AI가 같은 작업을 이어받는다', async () => {
    const env = await setup()
    const old = await env.start('T1')
    await env.stopWith(old, LIMIT.codex)
    expect(env.askRelayApproval).toHaveBeenCalledWith({ projectName: 'shop', taskId: 'T1', taskTitle: '배송비 고치기', from: 'codex', to: 'claude' }, env.boss.runId)
    const [tab, ...rest] = env.workerTabs()
    expect(rest).toEqual([])
    expect(tab).toMatchObject({ kind: 'claude', role: 'worker', taskId: 'T1', title: 'T1 배송비 고치기' })
    expect(tab.id).not.toBe(old)
    expect(env.killTab).toHaveBeenCalledWith(old)
    expect(env.broadcast.mock.calls.at(-1)?.[1]).toEqual([tab.id])
    // 이어받기는 시도 횟수를 쓰지 않고, 모델도 새 AI에 맞게 다시 정한다
    expect(env.task('T1')).toMatchObject({ agent: 'claude', status: 'running', attempts: 1, model: expect.stringContaining('Claude') })
    expect(env.notices()).toEqual([{ tone: 'info', text: 'T1 배송비 고치기 · Claude가 이어받았어요 (Codex 사용량 한도).' }])
    expect(await env.events()).toMatchObject([
      { type: 'agent_blocked', taskId: 'T1', agent: 'codex', why: 'limit', relay: 'asking_user' },
      { type: 'relayed', taskId: 'T1', from: 'codex', to: 'claude' }
    ])
    // 이어받은 일꾼은 원래 지시와 함께, 앞 AI가 하던 일이 폴더에 있다는 것을 받는다
    const brief = must(await env.ask('brief', {}, { tabId: tab.id, role: 'worker', runId: env.boss.runId, taskId: 'T1' }))
    expect(brief).toMatchObject({ brief: '# T1', continued: { from: ['codex'], note: expect.stringContaining('git diff') } })
    // 닫힌 앞 탭은 더는 이 작업을 보고할 수 없다
    expect((await env.ask('done', { summary: 'x' }, { tabId: old, role: 'worker', runId: env.boss.runId, taskId: 'T1' })).ok).toBe(false)
    env.orchestrator.tabGone(old, 'exited')
    expect(env.task('T1')).toMatchObject({ status: 'running' })
  })

  it('두 번째부터는 묻지 않고, 한도에 걸린 AI로 되돌아가지 않으며, 맡을 AI가 없으면 알리기만 한다', async () => {
    const env = await setup()
    await env.stopWith(await env.start('T1'), LIMIT.codex)
    await env.stopWith(env.workerTabs()[0].id, LIMIT.claude)
    expect(env.askRelayApproval).toHaveBeenCalledTimes(1)
    expect(env.workerTabs()).toMatchObject([{ kind: 'agy', taskId: 'T1' }])
    await env.events()
    await env.stopWith(env.workerTabs()[0].id, LIMIT.agy)
    expect(env.workerTabs()).toMatchObject([{ kind: 'agy' }])
    expect(await env.events()).toMatchObject([{ type: 'agent_blocked', agent: 'agy', why: 'limit', relay: 'no_agent' }])
  })

  it('[기다리기]를 고르면 그대로 두고, 같은 작업을 다시 묻지 않는다', async () => {
    const env = await setup()
    env.askRelayApproval.mockResolvedValue('declined')
    const tabId = await env.start('T1')
    await env.stopWith(tabId, LIMIT.codex)
    await env.stopWith(tabId, LIMIT.codex)
    expect(env.askRelayApproval).toHaveBeenCalledTimes(1)
    expect(env.workerTabs()).toMatchObject([{ id: tabId, kind: 'codex' }])
    expect((await env.events()).map((event) => event.relay)).toEqual(['asking_user', 'user_waits'])
    // 까닭을 이미 알렸으므로 "오래 멈춤"은 따로 알리지 않는다
    env.clock.now += STALL_AFTER_MS
    env.orchestrator.checkStalls()
    expect(await env.events()).toEqual([])
  })

  it('답이 없으면 질문을 다시 올리고, 두 작업이 함께 걸려도 질문은 하나만 띄운다', async () => {
    const env = await setup()
    let answer: (outcome: ApprovalOutcome) => void = () => {}
    env.askRelayApproval
      .mockResolvedValueOnce('timeout')
      .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    const first = await env.start('T1')
    const second = await env.start('T2')
    await env.stopWith(first, LIMIT.codex)
    await env.stopWith(second, LIMIT.codex)
    expect(env.askRelayApproval).toHaveBeenCalledTimes(2)
    answer('approved')
    await vi.waitFor(() => expect(env.workerTabs().map((tab) => tab.kind)).toEqual(['claude', 'claude']))
  })

  it('묻는 사이에 다시 일하기 시작했거나 멈춰졌으면 이어받지 않는다', async () => {
    const env = await setup()
    let answer: (outcome: ApprovalOutcome) => void = () => {}
    env.askRelayApproval.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    const tabId = await env.start('T1')
    await env.stopWith(tabId, LIMIT.codex)
    env.screens.set(tabId, [LIMIT.codex, '• 이어서 고치는 중', '> '])
    answer('approved')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(env.workerTabs()).toMatchObject([{ id: tabId, kind: 'codex' }])
    // 허락은 이 지휘에 남아 있어, 다음에 또 걸리면 바로 이어받는다
    await env.stopWith(tabId, LIMIT.codex)
    expect(env.askRelayApproval).toHaveBeenCalledTimes(1)
    expect(env.workerTabs()).toMatchObject([{ kind: 'claude' }])
  })

  it('질문 줄이 닫히며 화면이 다시 그려져도(잠깐 바쁨) 바로 이어받는다', async () => {
    const env = await setup()
    const tabId = await env.start('T1')
    env.askRelayApproval.mockImplementation(async () => {
      env.orchestrator.tabSignal(tabId, { isRunning: true, activity: 'busy', isAwaitingApproval: false })
      return 'approved'
    })
    await env.stopWith(tabId, LIMIT.codex)
    expect(env.workerTabs()).toMatchObject([{ kind: 'claude' }])
  })

  it('같은 까닭은 화면이 다시 그려질 때마다 되풀이해 알리지 않는다', async () => {
    const env = await setup()
    const tabId = await env.start('T1', 'claude')
    await env.stopWith(tabId, 'Login expired · Please run /login')
    await env.events()
    await env.stopWith(tabId, 'Login expired · Please run /login')
    expect(env.notices()).toHaveLength(1)
    env.clock.now += STALL_AFTER_MS
    env.orchestrator.checkStalls()
    expect(await env.events()).toEqual([])
    // 고쳐진 뒤 또 풀리면 다시 알린다
    await env.stopWith(tabId, '● 다시 일해요')
    await env.stopWith(tabId, 'Login expired · Please run /login')
    expect(env.notices()).toHaveLength(2)
  })

  it('묻는 중에 지휘자 탭을 닫았다 다시 열면 다시 묻는다', async () => {
    const env = await setup()
    let answer: (outcome: ApprovalOutcome) => void = () => {}
    env.askRelayApproval.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    const tabId = await env.start('T1')
    await env.stopWith(tabId, LIMIT.codex)
    env.orchestrator.tabGone(env.boss.tabId, 'closed')
    env.store.update((state) => closeTab(state, env.boss.tabId))
    answer('cancelled')
    await new Promise((resolve) => setTimeout(resolve, 20))
    env.orchestrator.checkStalls()
    expect(env.askRelayApproval).toHaveBeenCalledTimes(1)
    expect(env.orchestrator.startOrchestrator('p1').ok).toBe(true)
    env.orchestrator.checkStalls()
    await vi.waitFor(() => expect(env.workerTabs()).toMatchObject([{ kind: 'claude' }]))
    expect(env.askRelayApproval).toHaveBeenCalledTimes(2)
  })

  it('허락한 뒤 화면을 읽지 못하면 넘기지 않고 지휘자에게 알린다', async () => {
    const env = await setup()
    const tabId = await env.start('T1')
    env.askRelayApproval.mockImplementation(async () => {
      env.peek.mockResolvedValue({ ok: false, error: 'x' })
      return 'approved'
    })
    await env.stopWith(tabId, LIMIT.codex)
    expect(env.workerTabs()).toMatchObject([{ id: tabId, kind: 'codex' }])
    expect((await env.events()).map((event) => event.relay)).toEqual(['asking_user', 'failed'])
  })

  it('설치되지 않은 AI는 건너뛴다', async () => {
    const env = await setup()
    env.missing.add('claude')
    await env.stopWith(await env.start('T1'), LIMIT.codex)
    expect(env.workerTabs()).toMatchObject([{ kind: 'agy' }])
  })

  it('한도 메뉴가 떠서 "허락 기다림"으로 보여도 알아본다', async () => {
    const env = await setup()
    await env.stopWith(await env.start('T1', 'claude'), ' ❯ 1. Stop and wait for limit to reset', true)
    expect(env.workerTabs()).toMatchObject([{ kind: 'codex' }])
  })
})

describe('한도가 아닌 까닭', () => {
  it('로그인이 풀렸으면 이어받지 않고 로그인하라고 알린다', async () => {
    const env = await setup()
    const tabId = await env.start('T1', 'claude')
    await env.stopWith(tabId, 'Login expired · Please run /login')
    expect(env.askRelayApproval).not.toHaveBeenCalled()
    expect(env.workerTabs()).toMatchObject([{ id: tabId }])
    expect(env.notices()).toMatchObject([{ tone: 'warn', text: expect.stringContaining('로그인') }])
    expect(await env.events()).toMatchObject([{ type: 'agent_blocked', why: 'login', relay: 'none' }])
  })

  it('설치되지 않아 곧바로 끝난 일꾼은 까닭을 알린다', async () => {
    const env = await setup()
    const tabId = await env.start('T1')
    env.missing.add('codex')
    env.orchestrator.tabGone(tabId, 'exited')
    expect(env.notices()).toMatchObject([{ tone: 'warn', text: expect.stringContaining('설치') }])
    expect(await env.events()).toMatchObject([{ type: 'worker_exited', hint: 'agent_not_installed' }])
  })
})

describe('무게', () => {
  it('멈출 때마다 화면을 한 번만 읽고, 일하는 동안에는 읽지 않는다', async () => {
    const env = await setup()
    const tabId = await env.start('T1')
    env.orchestrator.tabSignal(tabId, { isRunning: true, activity: 'busy', isAwaitingApproval: false })
    for (let index = 0; index < 5; index += 1) {
      env.clock.now += LOOK_AFTER_MS
      env.orchestrator.checkStalls()
    }
    expect(env.peek).not.toHaveBeenCalled()
    await env.stopWith(tabId, '다 했어요')
    env.clock.now += LOOK_AFTER_MS
    env.orchestrator.checkStalls()
    expect(env.peek).toHaveBeenCalledTimes(1)
  })
})

describe('규칙', () => {
  const add = (run: Run, id: string, agent: AgentKind, extra: object = {}): Run => {
    const added = addTask(run, { id, title: id, agent, briefFile: 'b.md', briefText: 'b', dependsOn: [], files: [id], isReadOnly: false, isIsolated: false, ...extra })
    if (!added.ok) throw new Error(added.error)
    return added.data
  }
  const empty = createRun({ id: 'r-0123abcd', projectId: 'p1', orchestratorTabId: 't', now: 0 })
  const everyone = { preferred: [], isLimited: () => false, isInstalled: () => true }

  it('검토는 그 일을 만든 AI들이 이어받지 않는다', () => {
    let run = add(empty, 'T1', 'codex', { isIsolated: true })
    run = add(run, 'R1', 'claude', { reviewOf: 'T1', isReadOnly: true, kind: 'review' })
    expect(relayAgent(run, run.tasks[1], everyone)).toBe('agy')
    run = { ...run, tasks: run.tasks.map((task) => (task.id === 'T1' ? { ...task, relayedFrom: ['agy' as const] } : task)) }
    expect(relayAgent(run, run.tasks[1], everyone)).toBeNull()
  })

  it('미리 등록해 둔 검토를 맡은 AI는 뒤로 미루고, 그래도 만든 AI가 된 검토는 띄우지 않는다', () => {
    let run = add(empty, 'T1', 'codex', { isIsolated: true })
    run = add(run, 'R1', 'claude', { reviewOf: 'T1', isReadOnly: true, kind: 'review' })
    expect(relayAgent(run, run.tasks[0], everyone)).toBe('agy')
    expect(relayAgent(run, run.tasks[0], { ...everyone, isInstalled: (agent) => agent !== 'agy' })).toBe('claude')
    const made = { ...run.tasks[0], agent: 'claude' as const, relayedFrom: ['codex' as const], status: 'done' as const, mergeState: 'pending' as const }
    run = { ...run, tasks: [made, run.tasks[1]] }
    expect(reviewStartBlocker(run, run.tasks[1])).toContain('made by claude and codex')
    // 만들지 않은 AI가 하지 못했으면 그때는 맡길 수 있다
    const failed = { ...run.tasks[1], id: 'R0', agent: 'agy' as const, status: 'failed' as const }
    run = { ...run, tasks: [...run.tasks, failed] }
    expect(reviewStartBlocker(run, run.tasks[1])).toBeNull()
  })

  it('이어달린 작업은 앞뒤로 만든 AI가 아닌 AI에게 검토를 맡긴다', () => {
    let run = add(empty, 'T1', 'claude', { isIsolated: true })
    run = { ...run, tasks: run.tasks.map((task) => ({ ...task, relayedFrom: ['codex' as const] })) }
    expect(planReview(run, 'T1', null, ['codex', 'claude'])).toEqual({ ok: true, data: { agent: 'agy' } })
    expect(planReview(run, 'T1', 'codex', []).ok).toBe(false)
  })

  it('허락과 이어받은 기록은 저장하고, 모양이 틀린 것은 믿지 않는다', () => {
    let run: Run = { ...add(empty, 'T1', 'claude'), relayApproved: true }
    run = { ...run, tasks: run.tasks.map((task) => ({ ...task, relayedFrom: ['codex' as const], isContinued: true })) }
    const saved = parseRun(JSON.parse(JSON.stringify(run)))
    expect(saved).toMatchObject({ relayApproved: true, tasks: [{ relayedFrom: ['codex'], isContinued: true }] })
    expect(afterRestart(saved!).relayApproved).toBe(true)
    expect(parseRun({ ...run, relayApproved: 'yes', tasks: [{ ...run.tasks[0], relayedFrom: ['gpt', 3] }] })).toMatchObject({ tasks: [{ relayedFrom: [] }] })
    expect(parseRun({ ...run, relayApproved: 'yes' })?.relayApproved).toBeUndefined()
  })
})
