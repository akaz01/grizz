// 검토를 통과해야 합치기: 격리 작업의 변경이 크면 다른 AI의 검토를 통과한 그 커밋만 합칠 수 있다.
import { execFileSync } from 'node:child_process'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ControlArgs, ControlCommand, ControlResponse } from '../../src/shared/control'
import { DEFAULT_SETTINGS, type AgentKind, type Settings, type WorkerChoice } from '../../src/shared/settings'
import type { ControlGrant } from '../../src/main/control/controlTokens'
import { Orchestrator } from '../../src/main/orchestration/orchestrator'
import { MAX_REWORKS, measureChange, reviewerFor, reviewNeed } from '../../src/main/orchestration/reviewGate'
import { writeRunFile } from '../../src/main/orchestration/runFiles'
import { addTask, afterRestart, createRun, isIdleRun, RUN_LIMITS, type Run } from '../../src/main/orchestration/runModel'
import { parseRun } from '../../src/main/orchestration/runStorage'
import { addProject, createTab } from '../../src/main/workspace/workspaceModel'
import { WorkspaceStore } from '../../src/main/workspace/workspaceStore'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const must = (response: ControlResponse): Record<string, unknown> => {
  if (!response.ok) throw new Error(response.error)
  return response.data as Record<string, unknown>
}
const lines = (count: number, word = 'line'): string => Array.from({ length: count }, (_, index) => `${word} ${index}\n`).join('')
const BIG = lines(200)

async function setup(agents: { defaultAgent: WorkerChoice; orchestratorAgent: AgentKind; autoAgents?: Settings['autoAgents'] } = { defaultAgent: 'claude', orchestratorAgent: 'claude' }) {
  const root = mkdtempSync(join(tmpdir(), 'mterm-review-'))
  const project = join(root, 'shop')
  mkdirSync(project)
  git(project, 'init', '-q')
  git(project, 'config', 'user.name', 'tester')
  git(project, 'config', 'user.email', 'tester@example.com')
  git(project, 'config', 'core.autocrlf', 'false')
  writeFileSync(join(project, 'app.txt'), 'hello\n')
  git(project, 'add', '-A')
  git(project, 'commit', '-q', '-m', 'first')
  const store = await WorkspaceStore.open(join(root, 'workspace.json'), { saveDelayMs: 5 })
  store.update((state) => addProject(state, { id: 'p1', path: project }))
  const killTab = vi.fn<(tabId: string) => void>()
  const runsDir = join(root, 'orchestration')
  const orchestrator = await Orchestrator.open({
    store,
    workerSettings: () => ({ defaultAgent: agents.defaultAgent, autoAgents: agents.autoAgents ?? DEFAULT_SETTINGS.autoAgents }),
    orchestratorAgent: () => agents.orchestratorAgent,
    runsDir,
    broadcast: () => {},
    killTab,
    tabs: {
      peek: async () => ({ ok: true, data: [] }),
      send: async () => ({ ok: true, data: null }),
      interrupt: async () => ({ ok: true, data: null })
    },
    askWorkerApproval: async () => true,
    inspectRepo: async () => [],
    worktreesRoot: join(root, 'worktrees'),
    readCodexModels: async () => null
  })
  cleanups.push(async () => {
    orchestrator.close()
    await orchestrator.flush()
    await store.flush()
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  const opened = orchestrator.startOrchestrator('p1')
  if (!opened.ok) throw new Error(opened.error)
  const tab = opened.data.tabs.find((candidate) => candidate.role === 'orchestrator')!
  const boss: ControlGrant = { tabId: tab.id, role: 'orchestrator', runId: tab.runId }
  const runId = tab.runId!
  const runFolder = join(project, '.multiterm', 'runs', runId)
  mkdirSync(runFolder, { recursive: true })
  writeFileSync(join(project, '.multiterm', '.gitignore'), '*\n')

  const ask = (command: ControlCommand, args: ControlArgs = {}, grant = boss): Promise<ControlResponse> => orchestrator.handle(command, args, grant)
  const add = (id: string, args: ControlArgs): Promise<ControlResponse> => {
    writeFileSync(join(runFolder, `${id}.md`), `# ${id} 지시문`)
    return ask('task-add', { id, title: `${id} 제목`, 'brief-file': `.multiterm/runs/${runId}/${id}.md`, ...args })
  }
  const start = async (id: string): Promise<{ worker: ControlGrant; dir: string; brief: Record<string, unknown> }> => {
    const started = must(await ask('worker-start', { task: id }))
    const worker: ControlGrant = { tabId: started.tabId as string, role: 'worker', runId, taskId: id }
    const dir = store.get().tabs.find((candidate) => candidate.id === worker.tabId)?.workdir ?? project
    return { worker, dir, brief: must(await ask('brief', {}, worker)) }
  }
  /** 격리 작업 하나를 띄워 app.txt를 고치고 끝낸다. */
  const build = async (id: string, content: string, args: ControlArgs = {}): Promise<{ worker: ControlGrant; dir: string }> => {
    must(await add(id, { isolate: true, ...args }))
    return rebuild(id, content)
  }
  const rebuild = async (id: string, content: string): Promise<{ worker: ControlGrant; dir: string }> => {
    const { worker, dir } = await start(id)
    writeFileSync(join(dir, 'app.txt'), content)
    must(await ask('done', { summary: `${id} 끝` }, worker))
    return { worker, dir }
  }
  /** 검토 작업을 더하고 띄워 판정을 보고한다. */
  const review = async (id: string, of: string, verdict: 'pass' | 'changes', args: ControlArgs = {}): Promise<Record<string, unknown>> => {
    must(await add(id, { 'review-of': of, ...args }))
    const { worker, brief: received } = await start(id)
    // 변경 내용 파일은 판정이 끝나면 지워지므로 그 전에 읽어 둔다
    const brief: Record<string, unknown> = { ...received, diff: readFileSync(join(project, (received.review as { diffFile: string }).diffFile), 'utf8') }
    writeFileSync(join(project, brief.resultFile as string), `${id} 지적`)
    must(await ask('done', { summary: `${id} 판정`, verdict, 'result-file': brief.resultFile as string }, worker))
    return brief
  }
  const taskOf = (id: string): Record<string, unknown> =>
    (orchestrator.describe(boss) as { tasks: Record<string, unknown>[] }).tasks.find((task) => task.id === id)!
  return { root, project, store, killTab, runsDir, orchestrator, boss, runId, ask, add, start, build, rebuild, review, taskOf }
}

const errorOf = (response: ControlResponse): string => (response.ok ? '(통과함)' : response.error)

describe('검토가 필요한지 정하기', () => {
  const task = { kind: 'build', isHeavy: false } as const
  it('작은 변경은 빼고, 파일이 많거나 줄이 많으면 필요하다', () => {
    expect(reviewNeed(task, { files: 3, lines: 80 })).toBeNull()
    expect(reviewNeed(task, { files: 4, lines: 4 })).toContain('4 files')
    expect(reviewNeed(task, { files: 1, lines: 81 })).toContain('81')
  })
  it('무거운 일과 설계는 작아도 필요하고, 크기를 재지 못하면 필요한 것으로 본다', () => {
    expect(reviewNeed(task, { files: 1, lines: 2, chars: 500_000 })).toContain('long lines')
    // 줄을 셀 수 없는 파일은 그림·글꼴만 봐준다. git이 파일을 다루는 법을 바꾸는 파일은 한 줄이라도 본다
    expect(reviewNeed(task, measureChange(['-\t-\tlogo.png', '1\t0\ta.ts'], 50))).toBeNull()
    expect(reviewNeed(task, measureChange(['-\t-\ta.js'], 50))).toContain('cannot count')
    expect(reviewNeed(task, measureChange(['1\t0\tsub/.gitattributes'], 50))).toContain('git settings')
    expect(reviewNeed(task, measureChange(['1\t0\t.env.local'], 50))).toContain('.env')
    expect(reviewNeed({ ...task, isHeavy: true }, { files: 1, lines: 1 })).not.toBeNull()
    expect(reviewNeed({ ...task, kind: 'design' }, { files: 1, lines: 1 })).not.toBeNull()
    expect(reviewNeed(task, null)).not.toBeNull()
  })
  it('검토는 만든 AI가 아닌 AI가 맡는다: 설정한 AI를 먼저 본다', () => {
    expect(reviewerFor('claude', ['claude', 'agy'])).toBe('agy')
    expect(reviewerFor('claude', ['claude', 'claude'])).toBe('codex')
    expect(reviewerFor('codex', ['codex', 'codex'])).toBe('claude')
    expect(reviewerFor('agy', ['agy', 'agy'])).toBe('claude')
    // 멈춰졌던 AI는 뒤로 미루되, 그것뿐이면 만든 AI보다 먼저다
    expect(reviewerFor('claude', ['claude'], [], ['codex'])).toBe('agy')
    expect(reviewerFor('claude', ['claude'], ['agy'], ['codex'])).toBe('codex')
    // 넘겨주기 전에 만들던 AI(earlier)는, 멈춰졌던 AI보다도 뒤다
    expect(reviewerFor('claude', ['codex'], [], ['agy'], ['codex'])).toBe('agy')
    expect(reviewerFor('claude', ['codex'], ['agy'], [], ['codex'])).toBe('codex')
    expect(reviewerFor('claude', ['codex'], ['agy', 'codex'], [], ['codex'])).toBe('claude')
  })
})

describe('검토를 통과해야 합치기', { timeout: 60_000 }, () => {
  it('작은 변경은 검토 없이 합친다', async () => {
    const env = await setup()
    await env.build('T1', 'small\n')
    expect(must(await env.ask('merge', { task: 'T1' }))).toMatchObject({ merged: true })
  })

  it('큰 변경은 끝났을 때 검토가 필요하다고 알리고, 검토 전에는 합치지 않는다', async () => {
    const env = await setup()
    await env.build('T1', BIG)
    const waited = must(await env.ask('wait', { since: '0', timeout: '1' }))
    expect(waited.events).toEqual([expect.objectContaining({ type: 'task_done', taskId: 'T1', reviewNeeded: expect.stringContaining('lines') })])
    const refused = await env.ask('merge', { task: 'T1' })
    expect(errorOf(refused)).toContain('--review-of T1')
    expect(readFileSync(join(env.project, 'app.txt'), 'utf8')).toBe('hello\n')
  })

  it('다른 AI가 통과시키면 합친다. 검토하는 쪽은 변경 내용 파일과 원래 지시문을 받는다', async () => {
    const env = await setup()
    await env.build('T1', BIG)
    const brief = await env.review('R1', 'T1', 'pass')
    expect(env.taskOf('R1')).toMatchObject({ agent: 'codex', kind: 'review', readonly: true, reviewOf: 'T1', verdict: 'pass' })
    const given = brief.review as Record<string, string>
    expect(given).toMatchObject({ task: 'T1', reviewedBrief: '# T1 지시문', how: expect.stringContaining('--verdict') })
    expect(brief.diff).toContain('+line 199')
    expect(existsSync(join(env.project, given.diffFile))).toBe(false)
    expect(must(await env.ask('merge', { task: 'T1' }))).toMatchObject({ merged: true })
    expect(readFileSync(join(env.project, 'app.txt'), 'utf8')).toBe(BIG)
  })

  it('만든 AI와 같은 AI의 검토는 받지 않되, 다른 AI가 모두 검토하지 못했으면 받는다', async () => {
    const env = await setup()
    await env.build('T1', BIG)
    expect(errorOf(await env.add('R1', { 'review-of': 'T1', agent: 'claude' }))).toContain('different agent')
    must(await env.add('R1', { 'review-of': 'T1', agent: 'codex' }))
    const { worker } = await env.start('R1')
    must(await env.ask('fail', { reason: '로그인 안 됨' }, worker))
    // 하나가 못 했다고 만든 AI로 넘어가지 않는다: 남은 다른 AI가 먼저다
    expect(errorOf(await env.add('R2', { 'review-of': 'T1', agent: 'claude' }))).toContain('different agent')
    must(await env.add('R2', { 'review-of': 'T1', agent: 'agy' }))
    must(await env.ask('fail', { reason: '로그인 안 됨' }, (await env.start('R2')).worker))
    await env.review('R3', 'T1', 'pass', { agent: 'claude' })
    expect(must(await env.ask('merge', { task: 'T1' }))).toMatchObject({ merged: true, reviewNote: expect.stringContaining('same agent') })
  })

  it('자동일 때도 만든 AI가 아닌 AI가 검토한다 (네 칸이 모두 같은 AI여도)', async () => {
    const mixed = await setup({ defaultAgent: 'auto', orchestratorAgent: 'claude' })
    await mixed.build('T1', BIG)
    expect(mixed.taskOf('T1')).toMatchObject({ agent: 'codex' })
    must(await mixed.add('R1', { 'review-of': 'T1' }))
    expect(mixed.taskOf('R1')).toMatchObject({ agent: 'claude' })

    const same = await setup({ defaultAgent: 'auto', orchestratorAgent: 'agy', autoAgents: { design: 'claude', build: 'claude', visual: 'claude', research: 'claude' } })
    await same.build('T1', BIG)
    must(await same.add('R1', { 'review-of': 'T1' }))
    expect(same.taskOf('R1')).toMatchObject({ agent: 'agy' })
  })

  it('고쳐야 한다면 합치지 않고, 같은 작업을 같은 폴더에서 이어 고친 뒤 새 검토를 통과해야 합친다', async () => {
    const env = await setup()
    const first = await env.build('T1', BIG)
    await env.review('R1', 'T1', 'changes')
    expect(errorOf(await env.ask('merge', { task: 'T1' }))).toContain('worker-start --task T1')
    // 고치기 전에 다른 검토로 갈아타 통과를 받을 수는 없다
    must(await env.add('R2', { 'review-of': 'T1' }))
    expect(errorOf(await env.ask('worker-start', { task: 'R2' }))).toContain('R1')

    const again = await env.start('T1')
    expect(env.killTab).toHaveBeenCalledWith(first.worker.tabId)
    expect(again.dir).toBe(first.dir)
    expect(readFileSync(join(again.dir, 'app.txt'), 'utf8')).toBe(BIG)
    const rework = again.brief.rework as { findingsFile: string; round: number }
    expect(rework.round).toBe(1)
    expect(readFileSync(rework.findingsFile, 'utf8')).toBe('R1 지적')
    writeFileSync(join(again.dir, 'app.txt'), lines(200, 'fixed'))
    must(await env.ask('done', { summary: '고침' }, again.worker))

    expect(errorOf(await env.ask('merge', { task: 'T1' }))).toContain('--review-of T1')
    const { worker, brief } = await env.start('R2')
    expect(brief.inputs).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'R1' })]))
    must(await env.ask('done', { summary: '좋음', verdict: 'pass' }, worker))
    expect(must(await env.ask('merge', { task: 'T1' }))).toMatchObject({ merged: true })
    expect(readFileSync(join(env.project, 'app.txt'), 'utf8')).toBe(lines(200, 'fixed'))
  })

  it('통과한 뒤 브랜치가 바뀌면 그 통과는 쓰지 못한다', async () => {
    const env = await setup()
    const { dir } = await env.build('T1', BIG)
    await env.review('R1', 'T1', 'pass')
    writeFileSync(join(dir, 'app.txt'), lines(200, 'sneaky'))
    git(dir, 'commit', '-q', '-am', 'later')
    expect(errorOf(await env.ask('merge', { task: 'T1' }))).toContain('changed after')
    expect(readFileSync(join(env.project, 'app.txt'), 'utf8')).toBe('hello\n')
    await env.review('R2', 'T1', 'pass')
    expect(must(await env.ask('merge', { task: 'T1' }))).toMatchObject({ merged: true })
  })

  it(`고치기는 ${MAX_REWORKS}번까지만 하고, 그다음은 사용자에게 묻게 한다`, async () => {
    const env = await setup()
    await env.build('T1', BIG)
    for (let round = 1; round <= MAX_REWORKS; round++) {
      await env.review(`R${round}`, 'T1', 'changes')
      await env.rebuild('T1', lines(200, `round${round}`))
    }
    await env.review('R9', 'T1', 'changes')
    expect(errorOf(await env.ask('worker-start', { task: 'T1' }))).toContain('ask the user')
    expect(errorOf(await env.ask('merge', { task: 'T1' }))).toContain('ask the user')
  })

  it('검토는 판정이 있어야 끝나고, 고쳐야 한다면 지적을 적은 파일도 있어야 한다. 보통 작업은 판정을 못 쓴다', async () => {
    const env = await setup()
    must(await env.add('T1', { isolate: true }))
    const made = await env.start('T1')
    writeFileSync(join(made.dir, 'app.txt'), BIG)
    expect(errorOf(await env.ask('done', { summary: 'x', verdict: 'pass' }, made.worker))).toContain('--verdict')
    must(await env.ask('done', { summary: 'x' }, made.worker))
    must(await env.add('R1', { 'review-of': 'T1' }))
    const { worker } = await env.start('R1')
    expect(errorOf(await env.ask('done', { summary: 'x' }, worker))).toContain('--verdict')
    expect(errorOf(await env.ask('done', { summary: 'x', verdict: 'maybe' }, worker))).toContain('--verdict')
    expect(errorOf(await env.ask('done', { summary: 'x', verdict: 'changes' }, worker))).toContain('--result-file')
  })

  it('검토가 도는 동안에는 합치거나 다른 검토를 띄우지 못하고, 지휘자가 멈춘 검토는 "다른 AI가 못 함"으로 치지 않는다', async () => {
    const env = await setup()
    await env.build('T1', 'small\n')
    must(await env.add('R1', { 'review-of': 'T1' }))
    must(await env.add('R2', { 'review-of': 'T1' }))
    await env.start('R1')
    expect(errorOf(await env.ask('merge', { task: 'T1' }))).toContain('R1 is still reviewing')
    expect(errorOf(await env.ask('worker-start', { task: 'R2' }))).toContain('R1 is already reviewing')
    must(await env.ask('worker-stop', { task: 'R1' }))
    expect(errorOf(await env.add('R3', { 'review-of': 'T1', agent: 'claude' }))).toContain('different agent')
    expect(must(await env.ask('merge', { task: 'T1' }))).toMatchObject({ merged: true, reviewNote: expect.stringContaining('you stopped R1') })
  })

  it('바이너리처럼 보이게 하거나 앞선 합치기로 비교를 꺼 두어도 검토를 피하지 못하고, 검토자는 내용을 본다', async () => {
    const env = await setup()
    // .git/info/attributes 는 git status에도 보이지 않는다
    mkdirSync(join(env.project, '.git', 'info'), { recursive: true })
    writeFileSync(join(env.project, '.git', 'info', 'attributes'), '*.txt -diff\n')
    await env.build('T1', `// ${String.fromCharCode(0)}\n${BIG}`)
    expect(errorOf(await env.ask('merge', { task: 'T1' }))).toContain('cannot count')
    const brief = await env.review('R1', 'T1', 'pass')
    expect(brief.diff).toContain('+// <NUL>')
    expect(brief.diff).toContain('+line 199')
  })

  it('git replace로 같은 커밋 번호에 다른 내용을 보이게 해도 진짜 내용으로 잰다', async () => {
    const env = await setup()
    await env.build('T1', BIG)
    const branch = `mterm/${env.runId}/T1`
    git(env.project, 'replace', git(env.project, 'rev-parse', branch), git(env.project, 'rev-parse', 'HEAD'))
    expect(errorOf(await env.ask('merge', { task: 'T1' }))).toContain('--review-of T1')
  })

  it('앱이 복사해 준 .env는 일꾼이 .gitignore를 고쳐도 커밋되지 않고, 직접 커밋해도 검토자에게 내용이 가지 않는다', async () => {
    const env = await setup()
    writeFileSync(join(env.project, '.gitignore'), '.env\n')
    git(env.project, 'add', '-A')
    git(env.project, 'commit', '-q', '-m', 'ignore')
    writeFileSync(join(env.project, '.env'), 'SECRET=1\n')
    must(await env.add('T1', { isolate: true }))
    const { worker, dir } = await env.start('T1')
    writeFileSync(join(dir, '.gitignore'), '')
    must(await env.ask('done', { summary: 'x' }, worker))
    const branch = `mterm/${env.runId}/T1`
    expect(git(env.project, 'ls-tree', '--name-only', branch).split(/\r?\n/)).not.toContain('.env')
    git(dir, 'add', '.env')
    git(dir, 'commit', '-q', '-m', 'by worker')
    expect(errorOf(await env.ask('merge', { task: 'T1' }))).toContain('.env')
    const brief = await env.review('R1', 'T1', 'changes')
    expect(brief.diff).toContain('.env')
    expect(brief.diff).not.toContain('SECRET')
  })

  it('검토자의 프로그램이 스스로 끝나면 다음 검토는 또 다른 AI가, 모두 못 하면 만든 AI가 맡는다', async () => {
    const env = await setup()
    await env.build('T1', BIG)
    for (const [id, agent] of [['R1', 'codex'], ['R2', 'agy']] as const) {
      must(await env.add(id, { 'review-of': 'T1' }))
      expect(env.taskOf(id)).toMatchObject({ agent })
      const { worker } = await env.start(id)
      env.orchestrator.tabGone(worker.tabId, 'exited')
    }
    must(await env.add('R3', { 'review-of': 'T1' }))
    expect(env.taskOf('R3')).toMatchObject({ agent: 'claude' })
  })

  it('작은 변경도 검토에서 고칠 것이 나오면 막고, 고친 뒤에는 다시 검토받아야 한다. 고치던 일꾼이 멈춰도 지적은 이어진다', async () => {
    const env = await setup()
    await env.build('T1', 'small\n')
    await env.review('R1', 'T1', 'changes')
    expect(errorOf(await env.ask('merge', { task: 'T1' }))).toContain('R1 asked for changes')
    await env.start('T1')
    must(await env.ask('worker-stop', { task: 'T1' }))
    const { worker, brief } = await env.start('T1')
    expect(brief.rework).toMatchObject({ round: 1, by: 'R1' })
    must(await env.ask('done', { summary: '고침' }, worker))
    expect(errorOf(await env.ask('merge', { task: 'T1' }))).toContain('after a review')
  })

  it('앱을 다시 켜면 하던 검토는 멈춘 것으로 되고, 판정 없는 그 작업은 합치지 못한다', async () => {
    const env = await setup()
    await env.build('T1', BIG)
    must(await env.add('R1', { 'review-of': 'T1' }))
    await env.start('R1')
    await env.orchestrator.flush()
    const reopened = afterRestart(parseRun(JSON.parse(readFileSync(join(env.runsDir, `${env.runId}.json`), 'utf8')))!)
    expect(reopened.tasks[1]).toMatchObject({ status: 'stopped', verdict: null, reviewOf: 'T1' })
    expect(reopened.tasks[0]).toMatchObject({ review: null, mergeState: 'pending' })
  })

  it('변경 내용 파일은 링크를 따라가지 않는다: 걸어 둔 링크는 끊고, 지휘 폴더가 링크면 쓰지 않는다', async () => {
    const env = await setup()
    const outside = join(env.root, 'outside.txt')
    writeFileSync(outside, '그대로')
    linkSync(outside, join(env.project, '.multiterm', 'runs', env.runId, 'R1.diff'))
    must(await writeRunFile(env.project, env.runId, 'R1.diff', '새 글'))
    expect(readFileSync(outside, 'utf8')).toBe('그대로')
    mkdirSync(join(env.root, 'elsewhere'))
    symlinkSync(join(env.root, 'elsewhere'), join(env.project, '.multiterm', 'runs', 'r-0000beef'), 'junction')
    expect((await writeRunFile(env.project, 'r-0000beef', 'R1.diff', 'x')).ok).toBe(false)
    expect(existsSync(join(env.root, 'elsewhere', 'R1.diff'))).toBe(false)
  })

  it('고치던 일꾼이 멈춰도 끝낸 일은 합치기 전으로 남는다: finish는 막고, 직접 합치면 정리된다', async () => {
    const env = await setup()
    const { dir } = await env.build('T1', BIG)
    await env.review('R1', 'T1', 'changes')
    for (let attempt = 0; attempt < 2; attempt++) {
      await env.start('T1')
      must(await env.ask('worker-stop', { task: 'T1' }))
    }
    expect(errorOf(await env.ask('worker-start', { task: 'T1' }))).toContain('ask the user')
    expect(errorOf(await env.ask('merge', { task: 'T1' }))).toContain('rework of T1 is not finished')
    expect(errorOf(await env.ask('finish'))).toContain('not merged')
    expect(env.orchestrator.runSummaries()[0].tasks[0]).toMatchObject({ status: 'stopped', mergeState: 'none' })
    git(env.project, 'merge', '--no-ff', '-q', '-m', 'by hand', `mterm/${env.runId}/T1`)
    expect(must(await env.ask('merge', { task: 'T1' }))).toMatchObject({ merged: true, reviewNote: expect.stringContaining('without') })
    expect(existsSync(dir)).toBe(false)
    must(await env.ask('finish'))
  })

  it('합칠 때 충돌이 나서 직접 합쳤어도, 통과한 커밋이면 검토가 없었다고 하지 않는다', async () => {
    const env = await setup()
    await env.build('T1', BIG)
    await env.review('R1', 'T1', 'pass')
    writeFileSync(join(env.project, 'app.txt'), 'other\n')
    git(env.project, 'commit', '-q', '-am', 'other')
    expect(errorOf(await env.ask('merge', { task: 'T1' }))).toContain('merge conflict')
    git(env.project, 'merge', '--no-ff', '-q', '-X', 'theirs', '-m', 'by hand', `mterm/${env.runId}/T1`)
    const merged = must(await env.ask('merge', { task: 'T1' }))
    expect(merged).toMatchObject({ merged: true })
    expect(merged.reviewNote).toBeUndefined()
  })

  it('무거운 일은 작아도 검토 없이 합치지 않는다. 검토는 사용자가 연 탭에 맡길 수 없다', async () => {
    const env = await setup()
    await env.build('T1', 'small\n', { heavy: true })
    expect(errorOf(await env.ask('merge', { task: 'T1' }))).toContain('heavy')
    must(await env.add('R1', { 'review-of': 'T1' }))
    env.store.update((state) => createTab(state, 'p1', 'codex', 'mine', {}))
    expect(errorOf(await env.ask('worker-adopt', { task: 'R1', tab: 'mine' }))).toContain('worker-start')
  })

  it('작업 칸이 다 차도 검토는 더할 수 있고, 그만큼 늘어난 지휘도 다시 읽힌다. 합치기 전 작업이 있으면 쉬는 지휘가 아니다', () => {
    const add = (run: Run, id: string, reviewOf: string | null = null): Run => {
      const next = addTask(run, { id, title: id, agent: 'claude', briefFile: 'b.md', briefText: 'x', dependsOn: [], files: [], isReadOnly: reviewOf !== null, isIsolated: reviewOf === null, reviewOf })
      if (!next.ok) throw new Error(next.error)
      return next.data
    }
    let run = createRun({ id: 'r-0123abcd', projectId: 'p1', orchestratorTabId: '', now: 0 })
    for (let i = 0; i < RUN_LIMITS.maxTasks; i++) run = add(run, `T${i}`)
    expect(() => add(run, 'T99')).toThrow('at most 20 tasks')
    run = add(run, 'R1', 'T1')
    expect(parseRun(JSON.parse(JSON.stringify(run)))?.tasks).toHaveLength(RUN_LIMITS.maxTasks + 1)
    const done = { ...run.tasks[0], status: 'done' as const, mergeState: 'pending' as const }
    expect(isIdleRun({ ...run, orchestratorTabId: null, tasks: [done] })).toBe(false)
    expect(isIdleRun({ ...run, orchestratorTabId: null, tasks: [{ ...done, mergeState: 'merged' }] })).toBe(true)
  })

  it('검토는 격리 작업에만 걸 수 있고, 다른 종류나 고치는 작업으로 만들 수 없다', async () => {
    const env = await setup()
    must(await env.add('T1', { files: 'app.txt' }))
    must(await env.add('T2', { isolate: true }))
    expect(errorOf(await env.add('R1', { 'review-of': 'T1' }))).toContain('isolated')
    expect(errorOf(await env.add('R1', { 'review-of': 'T9' }))).toContain('unknown task')
    expect(errorOf(await env.add('R1', { 'review-of': true }))).toContain('--review-of')
    expect(errorOf(await env.add('R1', { 'review-of': 'T2', kind: 'build' }))).toContain('--kind')
    expect(errorOf(await env.add('R1', { 'review-of': 'T2', isolate: true }))).toContain('--isolate')
    // 만드는 작업이 끝나기 전에 미리 더해 둘 수는 있지만 띄울 수는 없다
    must(await env.add('R1', { 'review-of': 'T2' }))
    expect(errorOf(await env.ask('worker-start', { task: 'R1' }))).toContain('T2')
  })

  it('사용자 확인을 거쳐 이미 직접 합친 브랜치는 검토 없이도 정리하되, 검토가 없었다고 알린다', async () => {
    const env = await setup()
    const { dir } = await env.build('T1', BIG)
    git(env.project, 'merge', '--no-ff', '-q', '-m', 'by hand', `mterm/${env.runId}/T1`)
    expect(must(await env.ask('merge', { task: 'T1' }))).toMatchObject({ merged: true, reviewNote: expect.stringContaining('without') })
    expect(existsSync(dir)).toBe(false)
  })

  it('판정은 저장했다가 다시 읽어도 남고, 모양이 틀린 판정은 버린다', async () => {
    const env = await setup()
    await env.build('T1', BIG)
    await env.review('R1', 'T1', 'pass')
    await env.orchestrator.flush()
    const saved = JSON.parse(readFileSync(join(env.runsDir, `${env.runId}.json`), 'utf8')) as { tasks: Record<string, unknown>[] }
    expect(parseRun(saved)?.tasks[0].review).toEqual({ by: 'R1', verdict: 'pass', commit: git(env.project, 'rev-parse', `mterm/${env.runId}/T1`) })
    expect(parseRun(saved)?.tasks[1]).toMatchObject({ reviewOf: 'T1', verdict: 'pass' })
    const broken = { ...saved, tasks: [{ ...saved.tasks[0], review: { by: 'R1', verdict: 'pass', commit: '--all' } }] }
    expect(parseRun(broken)?.tasks[0].review).toBeNull()
  })
})
