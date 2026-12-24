// 터미널에서 사용자가 직접 켠 AI 알아보기: 그 터미널에서 정말 도는 프로그램만 믿고, 끝나면 보통 터미널로 되돌린다.
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Result } from '../../src/shared/ipc'
import type { TerminalTab, WorkspaceState } from '../../src/shared/workspace'
import { AgentSessions } from '../../src/main/chat/agentSessions'
import type { CliKind, CliRun } from '../../src/main/chat/tabAgentFinder'
import { codexFreedomIn } from '../../src/main/chat/codexSessions'
import { consoleProcesses, parseTasklist, readAgyCommand, readCodexCommand } from '../../src/main/pty/consoleProcesses'
import { adoptTab, parseWorkspace, releaseTab, setDetectedAgent } from '../../src/main/workspace/workspaceModel'

/** 대화 번호의 앞부분은 만든 때다. 앱은 그날과 앞뒤 하루의 폴더에서 찾으므로 늘 오늘 날짜로 만든다. (적어 두면 이틀 뒤부터 실패한다) */
const madeToday = (rest: string): string => {
  const time = Date.now().toString(16).padStart(12, '0')
  return `${time.slice(0, 8)}-${time.slice(8)}-${rest}`
}
const OLD = madeToday('7580-97bd-15c42257ab0a')
const NEW = madeToday('77f1-93d8-c1da06c42d9b')
const CWD = 'C:\\work\\shop'
const CHECK_DELAY_MS = 40
const LATE_CHECK_MS = 650
/** 확인이 시작된 뒤 끝날 때까지 기다리는 틈. 컴퓨터가 바빠도 넉넉하고, 첫 확인만 볼 때 늦은 확인은 아직 돌지 않는다 */
const CHECK_ROOM_MS = 300

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'mterm-detect-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const tab = (id: string, kind: TerminalTab['kind'] = 'shell', extra: Partial<TerminalTab> = {}): TerminalTab => ({ id, projectId: 'p1', title: id, kind, ...extra })
const stateOf = (tabs: TerminalTab[]): WorkspaceState => ({ version: 1, projects: [{ id: 'p1', name: 'shop', path: CWD }], tabs, activeProjectId: 'p1', activeTabIds: {} })

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.data
}

function setup(tabs: TerminalTab[]) {
  let state = stateOf(tabs)
  const store = {
    get: () => state,
    update: (change: (current: WorkspaceState) => Result<WorkspaceState>) => {
      const result = change(state)
      if (result.ok) state = result.data
      return result
    }
  }
  /** 탭마다 그 터미널에서 도는 프로그램 번호들 (null이면 알 수 없음) */
  const consoles = new Map<string, readonly number[] | null>()
  const codexes = new Set<number>()
  const agys = new Set<number>()
  const consolePids = vi.fn(async (tabId: string) => consoles.get(tabId) ?? (consoles.has(tabId) ? null : []))
  const cliPids = vi.fn(
    async (): Promise<ReadonlyMap<number, CliKind> | null> =>
      new Map<number, CliKind>([...[...codexes].map((pid) => [pid, 'codex'] as const), ...[...agys].map((pid) => [pid, 'agy'] as const)])
  )
  const cliRunOf = vi.fn(async (_pid: number, _kind: CliKind): Promise<CliRun | null> => ({ isChat: true }))
  const onChange = vi.fn()
  const isAlive = (pid: number): boolean => [...consoles.values()].some((pids) => pids?.includes(pid))
  const sessions = new AgentSessions(store, {
    home,
    codexHome: join(home, '.codex'),
    agyHome: join(home, '.agy'),
    checkDelaysMs: [CHECK_DELAY_MS, LATE_CHECK_MS],
    isAlive,
    processes: { consolePids, cliPids, cliRunOf },
    onChange
  })
  return { sessions, store, consoles, codexes, agys, consolePids, cliPids, cliRunOf, onChange, tabOf: (tabId: string) => state.tabs.find(({ id }) => id === tabId) }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const firstCheck = (): Promise<void> => wait(CHECK_DELAY_MS + CHECK_ROOM_MS)
const lastCheck = (): Promise<void> => wait(LATE_CHECK_MS + CHECK_ROOM_MS)

function liveClaude(pid: number, sessionId: string, extra: Record<string, unknown> = {}): void {
  mkdirSync(join(home, '.claude', 'sessions'), { recursive: true })
  writeFileSync(join(home, '.claude', 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: CWD, kind: 'interactive', ...extra }))
}

function codexRollout(id: string, settings: Record<string, unknown> = {}): void {
  const now = new Date()
  const two = (value: number): string => String(value).padStart(2, '0')
  const day = [String(now.getFullYear()), two(now.getMonth() + 1), two(now.getDate())]
  const folder = join(home, '.codex', 'sessions', ...day)
  mkdirSync(folder, { recursive: true })
  const lines = [
    { type: 'session_meta', payload: { id, cwd: CWD, originator: 'codex-tui', thread_source: 'user' } },
    { type: 'event_msg', payload: { type: 'user_message', message: '안녕' } },
    { type: 'turn_context', payload: { approval_policy: 'on-request', sandbox_policy: { type: 'workspace-write' }, ...settings } }
  ]
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join('-')
  writeFileSync(join(folder, `rollout-${day.join('-')}T${time}-${id}.jsonl`), lines.map((line) => JSON.stringify(line)).join('\n'))
}

/** agy가 그 폴더에서 새 대화를 시작한 것처럼 파일을 만든다 */
function agyTalk(id: string, cwd = CWD): void {
  mkdirSync(join(home, '.agy', 'conversations'), { recursive: true })
  mkdirSync(join(home, '.agy', 'cache'), { recursive: true })
  writeFileSync(join(home, '.agy', 'conversations', `${id}.db`), '')
  writeFileSync(join(home, '.agy', 'cache', 'last_conversations.json'), JSON.stringify({ [cwd]: id }))
}

describe('직접 켠 agy(Gemini)', () => {
  it('알아보고, 첫 말로 생긴 대화를 기억해 다음에 이어 간다', async () => {
    const env = setup([tab('a')])
    env.consoles.set('a', [700])
    env.agys.add(700)
    env.sessions.onInput('a', 'agy\r')
    await firstCheck()
    expect(env.tabOf('a')).toEqual(tab('a', 'agy', { isDetected: true }))
    expect(env.cliRunOf).toHaveBeenCalledWith(700, 'agy')
    env.sessions.onInput('a', '안녕\r')
    agyTalk(OLD)
    await firstCheck()
    expect(env.tabOf('a')?.agentSessionId).toBe(OLD)
    expect(await env.sessions.launchFor('a')).toEqual({ agySessionId: OLD })
  })

  it('대화를 지웠으면 보통 터미널로 연다', async () => {
    const env = setup([tab('a', 'agy', { isDetected: true, agentSessionId: OLD })])
    expect(await env.sessions.launchFor('a')).toEqual({})
    expect(env.tabOf('a')).toEqual(tab('a'))
  })

  it('다른 폴더의 대화, 전부터 있던 대화는 이 탭의 것으로 여기지 않는다', async () => {
    const env = setup([tab('a', 'agy')])
    agyTalk(OLD)
    await wait(400)
    env.sessions.onInput('a', '안녕\r')
    await firstCheck()
    expect(env.tabOf('a')?.agentSessionId).toBeUndefined()
    env.sessions.onInput('a', '안녕\r')
    agyTalk(NEW, 'C:\\work\\other')
    await firstCheck()
    expect(env.tabOf('a')?.agentSessionId).toBeUndefined()
  })

  it('지휘자·일꾼 agy가 막 켜졌으면 그 대화일 수 있어 기억하지 않는다', async () => {
    const env = setup([tab('a', 'agy'), tab('w', 'agy', { role: 'worker', runId: 'r-1', taskId: 'T1' })])
    await env.sessions.launchFor('w')
    env.sessions.onInput('a', '안녕\r')
    agyTalk(OLD)
    await firstCheck()
    expect(env.tabOf('a')?.agentSessionId).toBeUndefined()
  })

  it('파일 시각이 앱 시각보다 조금 일러도 지휘자·일꾼 agy의 대화일 수 있다고 본다', async () => {
    const env = setup([tab('a', 'agy'), tab('w', 'agy', { role: 'worker', runId: 'r-1', taskId: 'T1' })])
    agyTalk(OLD)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(statSync(join(home, '.agy', 'conversations', `${OLD}.db`)).birthtimeMs + 50)
    const launched = env.sessions.launchFor('w')
    env.sessions.onInput('a', '안녕\r')
    clock.mockRestore()
    await launched
    await firstCheck()
    expect(env.tabOf('a')?.agentSessionId).toBeUndefined()
  })

  it('같은 폴더의 두 agy 탭에서 함께 보냈으면 누구 것인지 몰라 기억하지 않는다', async () => {
    const env = setup([tab('a', 'agy'), tab('b', 'agy')])
    env.sessions.onInput('a', '하나\r')
    env.sessions.onInput('b', '둘\r')
    agyTalk(OLD)
    await firstCheck()
    expect([env.tabOf('a')?.agentSessionId, env.tabOf('b')?.agentSessionId]).toEqual([undefined, undefined])
  })

  it('지휘자의 글은 agy 탭에 넣지 않는다 (묻지 않는 모드인지 확인할 수 없다)', async () => {
    const env = setup([tab('a')])
    env.consoles.set('a', [700])
    env.agys.add(700)
    env.sessions.onInput('a', 'agy\r')
    await firstCheck()
    expect(await env.sessions.checkHandover('a')).toMatchObject({ ok: false, error: expect.stringContaining('agy') })
  })

  it('Claude를 끄고 agy를 켠 탭도 agy로 바꿔 적고 글을 넣지 않는다', async () => {
    const env = setup([tab('a', 'claude', { isDetected: true, agentSessionId: OLD })])
    env.consoles.set('a', [700])
    env.agys.add(700)
    expect(await env.sessions.checkHandover('a')).toMatchObject({ ok: false })
    expect(env.tabOf('a')?.kind).toBe('agy')
  })

  it('앱이 Claude로 연 탭에서 agy로 바꿔 켰어도 글을 넣지 않는다', async () => {
    const env = setup([tab('a', 'claude')])
    expect(await env.sessions.checkHandover('a')).toMatchObject({ ok: true })
    env.consoles.set('a', [700])
    env.agys.add(700)
    expect(await env.sessions.checkHandover('a')).toMatchObject({ ok: false, error: expect.stringContaining('different AI') })
    expect(env.tabOf('a')?.kind).toBe('claude')
  })

  it('명령줄로 사람과 대화하는 agy인지와 이어 연 대화를 읽는다', () => {
    const exe = '"C:\\Users\\a b\\agy\\bin\\agy.EXE"'
    for (const line of [exe, 'agy', `${exe} --model x -i "server 고쳐 줘"`, 'agy agentview', 'agy --mode auto', 'agy --conversation 엉뚱']) {
      expect(readAgyCommand(line)).toEqual({ isChat: true })
    }
    for (const line of [`${exe} --conversation ${OLD}`, `agy -r ${OLD}`, `agy --resume=${OLD} --effort high`]) {
      expect(readAgyCommand(line)).toEqual({ isChat: true, sessionId: OLD })
    }
    for (const line of [`${exe} server run`, 'agy models', 'agy -p "안녕"', 'agy --model x --print=hi', 'agy --hub']) {
      expect(readAgyCommand(line)).toEqual({ isChat: false })
    }
  })
})

describe('직접 켠 Claude', () => {
  it('그 터미널에서 도는 Claude를 알아보고 대화 번호를 기억해 화면에 알린다', async () => {
    const env = setup([tab('a')])
    env.consoles.set('a', [100])
    liveClaude(100, OLD)
    env.sessions.onInput('a', 'claude\r')
    await firstCheck()
    expect(env.tabOf('a')).toEqual(tab('a', 'claude', { isDetected: true, agentSessionId: OLD }))
    expect(env.onChange).toHaveBeenCalledTimes(1)
  })

  it('다른 터미널에서 도는 Claude나 다른 프로그램이 부른 Claude는 무시한다', async () => {
    const env = setup([tab('a'), tab('b')])
    env.consoles.set('a', [])
    env.consoles.set('b', [100, 300])
    liveClaude(100, OLD)
    liveClaude(300, NEW, { kind: 'headless' })
    env.sessions.onInput('a', 'dir\r')
    env.sessions.onInput('b', 'claude\r')
    await firstCheck()
    expect(env.tabOf('a')).toEqual(tab('a'))
    expect(env.tabOf('b')?.agentSessionId).toBe(OLD)
  })

  it('/clear로 대화가 바뀌면 콘솔을 다시 보지 않고 새 번호를 기억한다', async () => {
    const env = setup([tab('a')])
    env.consoles.set('a', [100])
    liveClaude(100, OLD)
    env.sessions.onInput('a', 'claude\r')
    await firstCheck()
    const looked = env.consolePids.mock.calls.length
    liveClaude(100, NEW)
    env.sessions.onInput('a', '/clear\r')
    await firstCheck()
    expect(env.tabOf('a')?.agentSessionId).toBe(NEW)
    expect(env.consolePids.mock.calls.length).toBe(looked)
  })

  it('AI를 끄면(Ctrl+C) 보통 터미널로 되돌리고, 다음에 다시 켜지 않는다', async () => {
    const env = setup([tab('a')])
    env.consoles.set('a', [100])
    liveClaude(100, OLD)
    env.sessions.onInput('a', 'claude\r')
    await firstCheck()
    env.consoles.set('a', [])
    env.sessions.onInput('a', '\x03')
    await firstCheck()
    expect(env.tabOf('a')).toEqual(tab('a'))
    expect(await env.sessions.launchFor('a')).toEqual({})
  })

  it('프로젝트가 아닌 폴더에서 켰으면 알아보되, 다음에 이어 가지는 않는다', async () => {
    const env = setup([tab('a')])
    env.consoles.set('a', [100])
    liveClaude(100, OLD, { cwd: 'C:\\work\\blog' })
    env.sessions.onInput('a', 'claude\r')
    await firstCheck()
    expect(env.tabOf('a')).toMatchObject({ kind: 'claude', isElsewhere: true })
    expect(await env.sessions.launchFor('a')).toEqual({})
    expect(env.tabOf('a')).toEqual(tab('a'))
  })
})

describe('직접 켠 Codex', () => {
  it('첫 말을 하기 전에도 알아보고, 말하면 대화 번호를 기억한다', async () => {
    const env = setup([tab('a')])
    env.consoles.set('a', [200, 201])
    env.codexes.add(201)
    env.sessions.onInput('a', 'codex\r')
    await firstCheck()
    expect(env.tabOf('a')).toEqual(tab('a', 'codex', { isDetected: true }))
    env.sessions.onInput('a', '안녕\r')
    codexRollout(OLD)
    await firstCheck()
    expect(env.tabOf('a')?.agentSessionId).toBe(OLD)
    expect(await env.sessions.launchFor('a')).toEqual({ codexSessionId: OLD })
  })

  it('껐다가 다시 켜면 앞의 대화로 여기지 않는다', async () => {
    const env = setup([tab('a')])
    env.consoles.set('a', [201])
    env.codexes.add(201)
    env.sessions.onInput('a', 'codex\r')
    codexRollout(OLD)
    await firstCheck()
    expect(env.tabOf('a')?.agentSessionId).toBe(OLD)
    env.consoles.set('a', [202])
    env.codexes.add(202)
    expect((await env.sessions.checkHandover('a')).ok).toBe(false) // 새 Codex의 설정은 아직 모른다
    expect(env.tabOf('a')).toEqual(tab('a', 'codex', { isDetected: true }))
  })
})

describe('어긋나기 쉬운 순간', () => {
  it('Codex를 껐다 켜고 Enter를 눌러도 앞의 대화를 다시 붙이지 않는다', async () => {
    const env = setup([tab('a')])
    env.consoles.set('a', [201])
    env.codexes.add(201)
    env.sessions.onInput('a', 'codex\r')
    codexRollout(OLD)
    await firstCheck()
    expect(env.tabOf('a')?.agentSessionId).toBe(OLD)
    env.consoles.set('a', [202])
    env.codexes.add(202)
    env.sessions.onInput('a', 'codex\r')
    await firstCheck()
    expect(env.tabOf('a')).toEqual(tab('a', 'codex', { isDetected: true }))
  })

  it('사람과 대화하지 않는 Codex(codex exec)는 AI 탭으로 보지 않고, 다시 묻지도 않는다', async () => {
    const env = setup([tab('a')])
    env.consoles.set('a', [201])
    env.codexes.add(201)
    env.cliRunOf.mockResolvedValue({ isChat: false })
    env.sessions.onInput('a', 'codex exec x\r')
    await lastCheck()
    expect(env.tabOf('a')).toEqual(tab('a'))
    expect(env.cliRunOf).toHaveBeenCalledTimes(1)
  })

  it('살피는 사이에 탭을 다시 켜면 옛 셸을 본 결과를 버린다', async () => {
    const env = setup([tab('a', 'codex', { isDetected: true, agentSessionId: OLD })])
    codexRollout(OLD)
    let answer: (pids: readonly number[]) => void = () => {}
    env.consolePids.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const checking = env.sessions.checkHandover('a')
    await vi.waitFor(() => expect(env.consolePids).toHaveBeenCalled())
    expect(await env.sessions.launchFor('a')).toEqual({ codexSessionId: OLD })
    answer([])
    expect((await checking).ok).toBe(false)
    expect(env.tabOf('a')?.agentSessionId).toBe(OLD)
  })

  it('이어 켠 AI가 아직 뜨는 중이면 대화를 잊지 않는다', async () => {
    const env = setup([tab('a', 'codex', { isDetected: true, agentSessionId: OLD })])
    codexRollout(OLD)
    await env.sessions.launchFor('a')
    env.sessions.onInput('a', '\r')
    await firstCheck()
    expect(env.tabOf('a')?.agentSessionId).toBe(OLD)
    env.consoles.set('a', [201])
    env.codexes.add(201)
    await lastCheck()
    expect(env.tabOf('a')).toEqual(tab('a', 'codex', { isDetected: true, agentSessionId: OLD }))
  })

  it('확인하는 사이에 Enter를 또 눌러도 새 확인은 살아 있다', async () => {
    const env = setup([tab('a')])
    let answer: (pids: readonly number[]) => void = () => {}
    env.consolePids.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    env.sessions.onInput('a', 'dir\r')
    await vi.waitFor(() => expect(env.consolePids).toHaveBeenCalled())
    env.sessions.onInput('a', 'claude\r')
    answer([])
    env.consoles.set('a', [100])
    liveClaude(100, OLD)
    await firstCheck()
    expect(env.tabOf('a')?.agentSessionId).toBe(OLD)
  })

  it('codex resume <번호>로 연 옛 대화도 알고, 맡길 수 있다', async () => {
    const env = setup([tab('a')])
    env.consoles.set('a', [201])
    env.codexes.add(201)
    env.cliRunOf.mockResolvedValue({ isChat: true, sessionId: OLD })
    codexRollout(OLD)
    expect((await env.sessions.checkHandover('a')).ok).toBe(true)
    expect(env.tabOf('a')?.agentSessionId).toBe(OLD)
  })

  it('셸까지 끝나면 잠시 뒤 보통 터미널로 되돌리고, 그 전에 다시 켜도 끝낸 대화를 열지 않는다', async () => {
    const env = setup([tab('a', 'claude', { isDetected: true, agentSessionId: OLD }), tab('c', 'claude', { agentSessionId: NEW })])
    env.sessions.shellExited('a')
    env.sessions.shellExited('c')
    expect(env.tabOf('a')?.agentSessionId).toBe(OLD) // PC를 끄는 중일 수 있어 바로 지우지 않는다
    await firstCheck()
    expect(env.tabOf('a')).toEqual(tab('a'))
    expect(env.tabOf('c')?.agentSessionId).toBe(NEW)

    const again = setup([tab('a', 'codex', { isDetected: true, agentSessionId: OLD })])
    codexRollout(OLD)
    again.sessions.shellExited('a')
    expect(await again.sessions.launchFor('a')).toEqual({})
  })

  it('돌려받은 탭은 AI가 아직 도는지 한 번 본다', async () => {
    const env = setup([tab('a', 'claude', { isDetected: true, agentSessionId: OLD })])
    await env.sessions.recheck('a')
    expect(env.tabOf('a')).toEqual(tab('a'))
  })

  it('옆 터미널에서 Codex가 늦게 뜨는 중일 수 있으면, 새 대화를 이 탭의 것으로 정하지 않는다', async () => {
    const env = setup([tab('a'), tab('b', 'codex', { isDetected: true })])
    env.consoles.set('a', [900])
    env.consoles.set('b', [202])
    env.codexes.add(202)
    const now = vi.spyOn(Date, 'now')
    const start = new Date().getTime()
    now.mockReturnValue(start - 5000) // a는 5초 전에 눌렀다
    env.sessions.onInput('a', 'codex "할 일"\r')
    now.mockRestore()
    env.sessions.onInput('b', '안녕\r')
    codexRollout(OLD)
    await firstCheck()
    expect(env.tabOf('b')?.agentSessionId).toBeUndefined()
  })
})

describe('컴퓨터를 무겁게 하지 않기', () => {
  it('Enter 없이 글자만 치거나, 보통 터미널에서 Ctrl+C를 누르면 아무것도 살피지 않는다', async () => {
    const env = setup([tab('a')])
    env.sessions.onInput('a', 'claude')
    env.sessions.onInput('a', '\x03')
    await lastCheck()
    expect(env.consolePids).not.toHaveBeenCalled()
  })

  it('셸만 있으면 한 번만 보고, 오래 도는 개발 서버는 Codex인지 다시 묻지 않는다', async () => {
    const env = setup([tab('a'), tab('b')])
    env.consoles.set('b', [500])
    env.sessions.onInput('a', 'dir\r')
    env.sessions.onInput('b', 'npm run dev\r')
    await lastCheck()
    expect(env.consolePids.mock.calls.filter(([id]) => id === 'a')).toHaveLength(1)
    env.sessions.onInput('b', '\r')
    await lastCheck()
    expect(env.cliPids).toHaveBeenCalledTimes(1)
    expect(env.onChange).not.toHaveBeenCalled()
  })
})

describe('지휘자의 글을 넣기 바로 전 확인', () => {
  it('AI가 이미 끝난 터미널이면 막고 보통 터미널로 되돌린다', async () => {
    const env = setup([tab('a', 'claude', { isDetected: true, agentSessionId: OLD })])
    expect(await env.sessions.checkHandover('a')).toMatchObject({ ok: false, error: expect.stringContaining('not running') })
    expect(env.tabOf('a')).toEqual(tab('a'))
  })

  it('맡긴 뒤에 AI가 끝났거나 다른 AI로 바뀌었으면 막고, 맡긴 표시는 그대로 둔다', async () => {
    const adopted = tab('a', 'claude', { isDetected: true, isAdopted: true, role: 'worker', runId: 'r-1', taskId: 'T1' })
    const env = setup([adopted])
    expect((await env.sessions.checkHandover('a')).ok).toBe(false)
    env.consoles.set('a', [201])
    env.codexes.add(201)
    expect((await env.sessions.checkHandover('a')).ok).toBe(false)
    expect(env.tabOf('a')).toEqual(adopted)
  })

  it('무엇이 도는지 알 수 없으면 막되, 탭은 바꾸지 않는다', async () => {
    const detected = tab('a', 'claude', { isDetected: true, agentSessionId: OLD })
    const env = setup([detected])
    env.consoles.set('a', null)
    expect((await env.sessions.checkHandover('a')).ok).toBe(false)
    env.consoles.set('a', [201])
    env.cliPids.mockResolvedValue(null)
    expect((await env.sessions.checkHandover('a')).ok).toBe(false)
    expect(env.tabOf('a')).toEqual(detected)
  })

  it('없는 탭이거나, 묻는 설정인지 아직 알 수 없는 Codex면 막는다', async () => {
    const env = setup([tab('a')])
    env.consoles.set('a', [201])
    env.codexes.add(201)
    expect((await env.sessions.checkHandover('none')).ok).toBe(false)
    expect(await env.sessions.checkHandover('a')).toMatchObject({ ok: false, error: expect.stringContaining('first message') })
    expect(env.tabOf('a')).toEqual(tab('a', 'codex', { isDetected: true }))
  })

  it('묻지 않고 실행하는 모드로 켠 Codex면 막는다', async () => {
    const env = setup([tab('a', 'codex', { isDetected: true, agentSessionId: OLD }), tab('b', 'codex', { isDetected: true, agentSessionId: NEW })])
    env.consoles.set('a', [201])
    env.consoles.set('b', [202])
    env.codexes.add(201).add(202)
    codexRollout(OLD, { approval_policy: 'never' })
    codexRollout(NEW)
    expect(await env.sessions.checkHandover('a')).toMatchObject({ ok: false, error: expect.stringContaining('without asking') })
    expect((await env.sessions.checkHandover('b')).ok).toBe(true)
  })
})

describe('Codex 기록의 허락 설정', () => {
  const turn = (payload: Record<string, unknown>): string => JSON.stringify({ type: 'turn_context', payload })
  it('마지막 설정만 보고, 없으면 모른다고 한다', () => {
    expect(codexFreedomIn([turn({ approval_policy: 'on-request' }), turn({ approval_policy: 'never' })].join('\n'))).toBe('free')
    expect(codexFreedomIn([turn({ approval_policy: 'never' }), turn({ approval_policy: 'on-request' })].join('\n'))).toBe('asks')
    expect(codexFreedomIn(turn({ approval_policy: 'on-request', sandbox_policy: { type: 'danger-full-access' } }))).toBe('free')
    expect(codexFreedomIn('잘린 줄 "turn_context" }')).toBe('unknown')
    expect(codexFreedomIn('')).toBe('unknown')
  })

  it('명령줄에서 사람과 대화하는 Codex를 가려낸다', () => {
    for (const line of ['codex', '"C:\\a b\\codex.exe"', 'codex.exe resume --last', 'codex -m gpt-6 "exec 폴더를 봐 줘"', 'codex -p review', 'codex -C sandbox']) {
      expect(readCodexCommand(line)).toEqual({ isChat: true })
    }
    expect(readCodexCommand(`codex.exe resume ${OLD}`)).toEqual({ isChat: true, sessionId: OLD })
    for (const line of ['codex exec hi', '"C:\\a b\\codex.exe" app-server', 'codex.exe -c a=b mcp-server']) expect(readCodexCommand(line)).toEqual({ isChat: false })
  })
})

describe('탭 정보', () => {
  it('셸 탭만 알아본 AI 탭으로 바꾸고, 앱이 연 AI 탭·보조 터미널은 건드리지 않는다', () => {
    const state = stateOf([tab('a'), tab('c', 'claude'), tab('h', 'shell', { role: 'helper', runId: 'r-1' })])
    expect(unwrap(setDetectedAgent(state, 'a', { kind: 'codex' })).tabs[0]).toEqual(tab('a', 'codex', { isDetected: true }))
    expect(setDetectedAgent(state, 'c', null).ok).toBe(false)
    expect(setDetectedAgent(state, 'h', { kind: 'claude' }).ok).toBe(false)
    expect(setDetectedAgent(state, 'a', { kind: 'claude', sessionId: '../evil' }).ok).toBe(false)
    expect(unwrap(setDetectedAgent(state, 'a', null))).toBe(state)
  })

  it('맡겼다가 돌려받아도 알아본 표시가 남는다', () => {
    const detected = tab('a', 'claude', { isDetected: true, agentSessionId: OLD })
    const adopted = unwrap(adoptTab(stateOf([detected]), 'a', 'r-1', 'T1'))
    expect(unwrap(releaseTab(adopted, 'a')).tabs[0]).toEqual(detected)
  })

  it('저장 파일에서는 이어 갈 대화가 있는 것만 AI 탭으로 살린다', () => {
    const saved = stateOf([
      tab('a', 'claude', { isDetected: true, agentSessionId: OLD }),
      tab('b', 'codex', { isDetected: true }),
      tab('c', 'claude', { isDetected: true, isElsewhere: true, agentSessionId: NEW }),
      tab('d', 'codex')
    ])
    const tabs = parseWorkspace(JSON.parse(JSON.stringify(saved))).tabs
    expect(tabs).toEqual([saved.tabs[0], tab('b'), tab('c'), saved.tabs[3]])
  })
})

describe('Windows에서 프로그램 보기', () => {
  it('tasklist 결과에서 번호만 읽는다', () => {
    expect([...parseTasklist('"codex.exe","1234","Console","1","10,000 K"\r\n"codex.exe","56","Console","1","9 K"\r\n')]).toEqual([1234, 56])
    expect(parseTasklist('INFO: No tasks are running which match the specified criteria.\r\n').size).toBe(0)
  })

  it.runIf(process.platform === 'win32')('없는 셸이면 null을 준다', async () => {
    expect(await consoleProcesses(999_999_996)).toBeNull()
  })
})
