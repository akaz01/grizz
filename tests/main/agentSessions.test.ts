// 보통 Claude·Codex 탭의 대화 번호 알아내기: 탭 안에서 대화가 바뀌어도, 탭을 잇달아 열어도 맞는 번호를 기억한다.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Result } from '../../src/shared/ipc'
import type { TerminalTab, WorkspaceState } from '../../src/shared/workspace'
import { AgentSessions } from '../../src/main/chat/agentSessions'
import { ROLE_KICKOFF } from '../../src/main/workspace/workspaceModel'

// 파일이 생긴 때는 시험에서 바꿀 수 없어서, 찾은 결과의 때만 바꾼다. (null이면 진짜 때)
const born = vi.hoisted(() => ({ at: null as number | null }))
vi.mock('../../src/main/chat/codexSessions', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/chat/codexSessions')>()
  return {
    ...real,
    codexSessionsBornSince: async (...args: Parameters<typeof real.codexSessionsBornSince>) =>
      (await real.codexSessionsBornSince(...args)).map((found) => ({ ...found, bornAt: born.at ?? found.bornAt }))
  }
})
const bornAt = (time: number): void => {
  born.at = time
}

/** 대화 번호의 앞부분은 만든 때다. 앱은 그날과 앞뒤 하루의 폴더에서 찾으므로 늘 오늘 날짜로 만든다. (적어 두면 이틀 뒤부터 실패한다) */
const madeToday = (rest: string): string => {
  const time = Date.now().toString(16).padStart(12, '0')
  return `${time.slice(0, 8)}-${time.slice(8)}-${rest}`
}
const OLD = madeToday('7580-97bd-15c42257ab0a')
const NEW = madeToday('77f1-93d8-c1da06c42d9b')
const CWD = 'C:\\work\\shop'
const CHECK_DELAY_MS = 60
const LATE_CHECK_MS = 400
/** 번호가 바뀌는 사이를 보는 시험: 컴퓨터가 바빠도 순서가 뒤바뀌지 않게 첫 확인을 넉넉히 미룬다. (늦은 확인은 시험이 끝난 뒤라, 첫 확인이 찾아야 통과한다) */
const ROOMY_CHECKS_MS: readonly number[] = [1_000, 60_000]
/** 꺼진 Claude의 프로그램 번호 (번호 파일만 남았다) */
const DEAD_PID = 50

let home: string
beforeEach(() => {
  born.at = null
  home = mkdtempSync(join(tmpdir(), 'mterm-agent-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const tab = (id: string, kind: TerminalTab['kind'], extra: Partial<TerminalTab> = {}): TerminalTab => ({ id, projectId: 'p1', title: id, kind, ...extra })

function setup(tabs: TerminalTab[], checkDelaysMs: readonly number[] = [CHECK_DELAY_MS, LATE_CHECK_MS]): { sessions: AgentSessions; idOf: (tabId: string) => string | undefined } {
  let state: WorkspaceState = { version: 1, projects: [{ id: 'p1', name: 'shop', path: CWD }], tabs, activeProjectId: 'p1', activeTabIds: {} }
  const store = {
    get: () => state,
    update: (change: (current: WorkspaceState) => Result<WorkspaceState>) => {
      const result = change(state)
      if (result.ok) state = result.data
      return result
    }
  }
  const sessions = new AgentSessions(store, { home, codexHome: join(home, '.codex'), checkDelaysMs, isAlive: (pid) => pid !== DEAD_PID })
  return { sessions, idOf: (tabId) => state.tabs.find((candidate) => candidate.id === tabId)?.agentSessionId }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
/** 번호 확인이 끝날 때까지 */
const settle = (): Promise<void> => wait(CHECK_DELAY_MS + 150)

/** /clear 하고 나서, 앱이 이 탭의 Claude를 알아 둔 뒤에 번호가 바뀐다 */
async function clearTo(sessions: AgentSessions, sessionId: string): Promise<void> {
  sessions.onInput('a', '/clear\r')
  await wait(ROOMY_CHECKS_MS[0] / 4)
  liveClaude(100, sessionId)
}

function liveClaude(pid: number, sessionId: string): void {
  mkdirSync(join(home, '.claude', 'sessions'), { recursive: true })
  writeFileSync(join(home, '.claude', 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId }))
}

function codexRollout(id: string, payload: Record<string, unknown> = {}, firstWords = '안녕'): void {
  const now = new Date()
  const two = (value: number): string => String(value).padStart(2, '0')
  const [year, month, day] = [String(now.getFullYear()), two(now.getMonth() + 1), two(now.getDate())]
  const folder = join(home, '.codex', 'sessions', year, month, day)
  mkdirSync(folder, { recursive: true })
  const time = `${two(now.getHours())}-${two(now.getMinutes())}-${two(now.getSeconds())}`
  const lines = [
    { type: 'session_meta', payload: { id, cwd: CWD, originator: 'codex-tui', thread_source: 'user', ...payload } },
    { type: 'event_msg', payload: { type: 'user_message', message: firstWords } }
  ]
  writeFileSync(join(folder, `rollout-${year}-${month}-${day}T${time}-${id}.jsonl`), lines.map((line) => JSON.stringify(line)).join('\n'))
}

describe('Claude 탭', () => {
  it('처음에는 새 번호로 켜고 그 번호를 기억한다', async () => {
    const { sessions, idOf } = setup([tab('a', 'claude')])
    const { claudeSession } = await sessions.launchFor('a')
    expect(claudeSession?.isTalked).toBe(false)
    expect(idOf('a')).toBe(claudeSession?.id)
  })

  it('탭 안에서 /clear 하면 바뀐 번호를 기억한다 (같은 폴더의 다른 Claude는 상관없다)', async () => {
    const { sessions, idOf } = setup([tab('a', 'claude')], ROOMY_CHECKS_MS)
    await sessions.launchFor('a')
    liveClaude(100, idOf('a') ?? '')
    liveClaude(200, OLD)
    await clearTo(sessions, NEW)
    await vi.waitFor(() => expect(idOf('a')).toBe(NEW), { timeout: 8_000 })
  }, 15_000)
})

describe('꺼진 Claude의 번호 파일이 남아 있을 때', () => {
  it('살아 있는 Claude를 보고 /clear로 바뀐 번호를 기억한다', async () => {
    const { sessions, idOf } = setup([tab('a', 'claude')], ROOMY_CHECKS_MS)
    await sessions.launchFor('a')
    liveClaude(DEAD_PID, idOf('a') ?? '')
    liveClaude(100, idOf('a') ?? '')
    await clearTo(sessions, NEW)
    await vi.waitFor(() => expect(idOf('a')).toBe(NEW), { timeout: 8_000 })
  }, 15_000)
})

describe('Codex 탭', () => {
  it('말을 보내자마자 생긴 대화를 기억하고, 다음에 켤 때 이어 간다', async () => {
    const { sessions, idOf } = setup([tab('a', 'codex')])
    expect(await sessions.launchFor('a')).toEqual({})
    sessions.onInput('a', '안녕\r')
    codexRollout(OLD)
    await settle()
    expect(idOf('a')).toBe(OLD)
    expect(await sessions.launchFor('a')).toEqual({ codexSessionId: OLD })
  })

  it('탭 안에서 /new 하고 말하면 새 대화로 바꿔 기억한다', async () => {
    const { sessions, idOf } = setup([tab('a', 'codex', { agentSessionId: OLD })])
    await sessions.launchFor('a')
    sessions.onInput('a', '새 이야기\r')
    codexRollout(NEW)
    await settle()
    expect(idOf('a')).toBe(NEW)
  })

  it('두 탭을 잇달아 열어도, 말을 한 탭만 그 대화를 가져간다', async () => {
    const { sessions, idOf } = setup([tab('a', 'codex'), tab('b', 'codex')])
    await sessions.launchFor('a')
    await sessions.launchFor('b')
    sessions.onInput('a', '안녕\r')
    codexRollout(OLD)
    await settle()
    sessions.onInput('b', '\r')
    await settle()
    expect(idOf('a')).toBe(OLD)
    expect(idOf('b')).toBeUndefined()
  })

  it('다른 탭에서도 바로 전에 Enter를 눌러 누구 것인지 모르면 기억하지 않는다', async () => {
    const { sessions, idOf } = setup([tab('a', 'codex'), tab('b', 'codex')])
    await sessions.launchFor('a')
    await sessions.launchFor('b')
    sessions.onInput('a', '안녕\r')
    sessions.onInput('b', '안녕\r')
    codexRollout(OLD)
    await settle()
    expect([idOf('a'), idOf('b')]).toEqual([undefined, undefined])
  })

  it('Codex가 늦게 떠서 기록이 몇 초 뒤에 생겨도 기억한다', async () => {
    const { sessions, idOf } = setup([tab('a', 'codex')])
    await sessions.launchFor('a')
    const pressedAt = Date.now()
    sessions.onInput('a', '안녕\r')
    await settle()
    expect(idOf('a')).toBeUndefined()
    codexRollout(OLD)
    bornAt(pressedAt + 8000)
    await wait(LATE_CHECK_MS)
    expect(idOf('a')).toBe(OLD)
  })

  it('늦게 생긴 기록이 아직 대화를 모르는 다른 탭의 것일 수 있으면 기억하지 않는다', async () => {
    const { sessions, idOf } = setup([tab('a', 'codex'), tab('b', 'codex')])
    await sessions.launchFor('a')
    await sessions.launchFor('b')
    const pressedAt = Date.now()
    sessions.onInput('a', '안녕\r')
    sessions.onInput('b', '안녕\r')
    codexRollout(OLD)
    bornAt(pressedAt + 8000)
    await wait(LATE_CHECK_MS + 150)
    expect([idOf('a'), idOf('b')]).toEqual([undefined, undefined])
  })

  it('지휘자·일꾼의 대화, 다른 폴더의 대화, 창 없이 돌린 대화는 가져가지 않는다', async () => {
    const { sessions, idOf } = setup([tab('a', 'codex')])
    await sessions.launchFor('a')
    sessions.onInput('a', '\r')
    codexRollout(madeToday('7580-97bd-000000000001'), {}, ROLE_KICKOFF.worker)
    codexRollout(madeToday('7580-97bd-000000000002'), {}, ROLE_KICKOFF.orchestrator)
    codexRollout(madeToday('7580-97bd-000000000003'), { cwd: 'C:\\work\\blog' })
    codexRollout(madeToday('7580-97bd-000000000004'), { originator: 'codex_exec' })
    codexRollout(madeToday('7580-97bd-000000000005'), { thread_source: 'subagent' })
    await settle()
    expect(idOf('a')).toBeUndefined()
  })
})

it('셸 탭·일꾼 탭에는 아무것도 붙이지 않는다', async () => {
  const { sessions, idOf } = setup([tab('s', 'shell'), tab('w', 'codex', { role: 'worker', runId: 'r-1' })])
  expect(await sessions.launchFor('s')).toEqual({})
  expect(await sessions.launchFor('w')).toEqual({})
  sessions.onInput('w', '\r')
  codexRollout(OLD)
  await settle()
  expect(idOf('w')).toBeUndefined()
})
