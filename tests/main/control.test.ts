import { delimiter } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseArgv } from '../../src/cli/argv'
import { cmdLauncher, shLauncher } from '../../src/main/control/cliInstall'
import { runControlCommand, type ControlContext } from '../../src/main/control/controlCommands'
import { parseControlRequest } from '../../src/main/control/controlProtocol'
import { ControlTokens, RateLimiter } from '../../src/main/control/controlTokens'
import { buildShellEnv, withClaudeInstallDir } from '../../src/main/pty/ptyManager'
import { AGY_LIST_TIMEOUT_MS } from '../../src/main/orchestration/agyModels'
import { clientTimeoutMs, COMMANDS_BY_ROLE, execTimeoutSeconds, toAsciiJson } from '../../src/shared/control'
import { isControlCommandLine } from '../../src/shared/controlCommandLine'
import type { WorkspaceState } from '../../src/shared/workspace'

const TOKEN = 'a'.repeat(64)

describe('parseControlRequest', () => {
  it('올바른 요청을 읽는다', () => {
    const result = parseControlRequest(JSON.stringify({ token: TOKEN, command: 'status', args: { lines: '20', all: true } }))
    expect(result).toEqual({ ok: true, data: { token: TOKEN, command: 'status', args: { lines: '20', all: true } } })
  })

  it('args가 없으면 빈 값으로 본다', () => {
    const result = parseControlRequest(JSON.stringify({ token: TOKEN, command: 'ping' }))
    expect(result.ok && result.data.args).toEqual({})
  })

  it.each([
    ['JSON이 아님', 'not json'],
    ['토큰 없음', JSON.stringify({ command: 'ping' })],
    ['토큰 모양이 틀림', JSON.stringify({ token: 'abc', command: 'ping' })],
    ['모르는 명령', JSON.stringify({ token: TOKEN, command: 'rm' })],
    ['인자 이름이 이상함', JSON.stringify({ token: TOKEN, command: 'ping', args: { 'A B': '1' } })],
    ['인자 값이 숫자', JSON.stringify({ token: TOKEN, command: 'ping', args: { n: 1 } })],
    ['인자 값이 너무 김', JSON.stringify({ token: TOKEN, command: 'ping', args: { n: 'x'.repeat(5000) } })],
    ['요청이 너무 큼', JSON.stringify({ token: TOKEN, command: 'ping', pad: 'x'.repeat(70_000) })]
  ])('거절: %s', (_name, line) => {
    expect(parseControlRequest(line).ok).toBe(false)
  })
})

describe('ControlTokens', () => {
  it('발급한 토큰으로만 탭을 찾고, 버리면 더는 못 쓴다', () => {
    let n = 0
    const tokens = new ControlTokens(() => `token-${n++}`)
    const first = tokens.issue({ tabId: 't1', role: 'tab' })
    const second = tokens.issue({ tabId: 't2', role: 'tab' })
    expect(tokens.lookup(first)).toEqual({ tabId: 't1', role: 'tab' })
    expect(tokens.lookup(second)).toEqual({ tabId: 't2', role: 'tab' })
    expect(tokens.lookup('nope')).toBeUndefined()
    tokens.revoke(first)
    expect(tokens.lookup(first)).toBeUndefined()
    expect(tokens.size).toBe(1)
  })

  it('기본 토큰은 64글자 16진수이고 매번 다르다', () => {
    const tokens = new ControlTokens()
    const a = tokens.issue({ tabId: 't1', role: 'tab' })
    const b = tokens.issue({ tabId: 't1', role: 'tab' })
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(a).not.toBe(b)
  })
})

describe('RateLimiter', () => {
  it('정해진 시간 안의 요청 수를 넘으면 거절하고, 시간이 지나면 다시 받는다', () => {
    let now = 0
    const limiter = new RateLimiter(2, 1000, () => now)
    expect(limiter.allow('k')).toBe(true)
    expect(limiter.allow('k')).toBe(true)
    expect(limiter.allow('k')).toBe(false)
    expect(limiter.allow('other')).toBe(true)
    now = 1500
    expect(limiter.allow('k')).toBe(true)
  })

  it('시간이 지난 기록은 지워 쌓이지 않는다', () => {
    let now = 0
    const limiter = new RateLimiter(5, 1000, () => now)
    for (let i = 0; i < 100; i++) limiter.allow(`closed-tab-${i}`)
    now = 2000
    limiter.allow('k')
    expect(limiter.trackedKeys).toBe(1)
  })
})

describe('runControlCommand', () => {
  const workspace: WorkspaceState = {
    version: 1,
    projects: [
      { id: 'p1', name: '쇼핑몰', path: 'C:\\shop' },
      { id: 'p2', name: 'blog', path: 'C:\\blog' }
    ],
    tabs: [
      { id: 't1', projectId: 'p1', title: 'Claude 1', kind: 'claude' },
      { id: 't2', projectId: 'p1', title: '터미널 1', kind: 'shell' },
      { id: 't3', projectId: 'p2', title: 'Codex 1', kind: 'codex' }
    ],
    activeProjectId: 'p1',
    activeTabIds: {}
  }
  const context: ControlContext = { workspace, runningTabIds: new Set(['t1']), appVersion: '0.1.0', orchestration: null }

  it('ping은 내 탭 번호를 알려 준다', async () => {
    expect(await runControlCommand('ping', {}, { tabId: 't1', role: 'tab' }, context)).toEqual({
      ok: true,
      data: { app: 'grizz', version: '0.1.0', tabId: 't1', role: 'tab' }
    })
  })

  it('status는 내 프로젝트의 탭만 보여 준다 (다른 프로젝트는 숨김)', async () => {
    const result = await runControlCommand('status', {}, { tabId: 't2', role: 'tab' }, context)
    expect(result).toEqual({
      ok: true,
      data: {
        project: { name: '쇼핑몰', path: 'C:\\shop' },
        me: 't2',
        role: 'tab',
        tabs: [
          { id: 't1', title: 'Claude 1', kind: 'claude', isRunning: true, isMe: false },
          { id: 't2', title: '터미널 1', kind: 'shell', isRunning: false, isMe: true }
        ]
      }
    })
  })

  it('탭이 사라졌으면 거절한다', async () => {
    expect((await runControlCommand('status', {}, { tabId: 'gone', role: 'tab' }, context)).ok).toBe(false)
  })

  it('guide는 사용법 글을 준다', async () => {
    const result = await runControlCommand('guide', {}, { tabId: 't1', role: 'tab' }, context)
    expect(result.ok && (result.data as { text: string }).text).toContain('mterm status')
  })

  it('보통 탭은 지휘 명령을 쓸 수 없고, 일꾼은 일꾼을 띄울 수 없다', async () => {
    const asTab = await runControlCommand('worker-start', {}, { tabId: 't1', role: 'tab' }, context)
    expect(asTab).toMatchObject({ ok: false, error: expect.stringContaining('not allowed') })
    const asWorker = await runControlCommand('worker-start', {}, { tabId: 't1', role: 'worker', runId: 'r-1', taskId: 'T1' }, context)
    expect(asWorker.ok).toBe(false)
    const asOrchestrator = await runControlCommand('done', {}, { tabId: 't1', role: 'orchestrator', runId: 'r-1' }, context)
    expect(asOrchestrator.ok).toBe(false)
  })
})

describe('toAsciiJson', () => {
  it('한글은 \\uXXXX로 바꿔 ASCII만 남기고, 되읽으면 원래 값이다', () => {
    const value = { name: '쇼핑몰 😀', ok: true }
    const text = toAsciiJson(value)
    expect(text).toMatch(/^[\x20-\x7e]*$/)
    expect(JSON.parse(text)).toEqual(value)
  })
})

describe('parseArgv', () => {
  it('명령과 --이름 값, 값 없는 --이름을 읽는다', () => {
    expect(parseArgv(['status', '--lines', '20', '--all'])).toEqual({ command: 'status', args: { lines: '20', all: true } })
    expect(parseArgv([])).toEqual({ command: undefined, args: {} })
  })
})

describe('mterm 실행 파일 내용', () => {
  const paths = { executable: 'C:\\App\\multiterm.exe', script: 'C:\\App\\resources\\app.asar\\out\\main\\mt.js' }

  it('mterm.cmd는 앱을 Node처럼 돌려 mt.js에 인자를 넘긴다', () => {
    const text = cmdLauncher(paths)
    expect(text).toContain('set ELECTRON_RUN_AS_NODE=1')
    expect(text).toContain('"C:\\App\\multiterm.exe" "C:\\App\\resources\\app.asar\\out\\main\\mt.js" %*')
    expect(text).toContain('setlocal') // 이 값이 셸에 남지 않게
  })

  it('Git Bash용 mterm은 C:/ 모양 경로를 쓴다', () => {
    const text = shLauncher(paths)
    expect(text.startsWith('#!/bin/sh\n')).toBe(true)
    expect(text).toContain('ELECTRON_RUN_AS_NODE=1 NODE_NO_WARNINGS=1 exec "C:/App/multiterm.exe" "C:/App/resources/app.asar/out/main/mt.js" "$@"')
  })
})

describe('buildShellEnv', () => {
  it('mterm 폴더를 이미 있는 PATH 이름(대소문자 그대로) 앞에 붙이고, 같은 이름을 둘 만들지 않는다', () => {
    const env = buildShellEnv({ MULTITERM_TOKEN: TOKEN }, 'C:\\mt-bin')
    const pathKeys = Object.keys(env).filter((key) => key.toUpperCase() === 'PATH')
    expect(pathKeys).toHaveLength(1)
    expect(env[pathKeys[0]].startsWith(`C:\\mt-bin${delimiter}`)).toBe(true)
    expect(env.MULTITERM_TOKEN).toBe(TOKEN)
  })
})

describe('withClaudeInstallDir', () => {
  const home = 'C:\\Users\\me'
  const claudeDir = 'C:\\Users\\me\\.local\\bin'
  const installed = (path: string): boolean => path === `${claudeDir}\\claude.exe`

  it('claude.exe가 설치돼 있는데 PATH에 없으면 그 폴더를 PATH 맨 뒤에 붙인다 (이미 있는 PATH 이름 그대로)', () => {
    const env = withClaudeInstallDir({ Path: 'C:\\Windows;C:\\tools' }, home, installed, 'win32')
    expect(env).toEqual({ Path: `C:\\Windows;C:\\tools;${claudeDir}` })
  })

  it('이미 PATH에 있으면(대소문자·끝의 \\ 달라도) 그대로 둔다', () => {
    const before = { PATH: `C:\\Windows;c:\\users\\ME\\.local\\bin\\` }
    expect(withClaudeInstallDir(before, home, installed, 'win32')).toBe(before)
  })

  it('claude.exe가 없으면 PATH를 건드리지 않는다', () => {
    const before = { PATH: 'C:\\Windows' }
    expect(withClaudeInstallDir(before, home, () => false, 'win32')).toBe(before)
  })
})

describe('mterm exec 통로 약속', () => {
  it('지휘자 역할만 쓸 수 있다', () => {
    expect(COMMANDS_BY_ROLE.orchestrator).toContain('exec')
    expect(COMMANDS_BY_ROLE.worker).not.toContain('exec')
    expect(COMMANDS_BY_ROLE.tab).not.toContain('exec')
  })

  it('--timeout은 1~600초 정수 (없으면 120), mterm이 기다리는 시간은 확인 대기 + 실행 시간 + 여유', () => {
    expect(execTimeoutSeconds({})).toBe(120)
    expect(execTimeoutSeconds({ timeout: '600' })).toBe(600)
    for (const timeout of ['0', '601', 'x', '1e2', true]) expect(execTimeoutSeconds({ timeout })).toBeNull()
    // agy 모델 목록을 다 기다린 뒤에 답해도 mterm이 먼저 포기하지 않는다 (작업이 두 번 등록되지 않게)
    expect(clientTimeoutMs('task-add', {})).toBeGreaterThanOrEqual(AGY_LIST_TIMEOUT_MS + 10_000)
    expect(clientTimeoutMs('exec', {})).toBe((120 + 120 + 120 + 30) * 1000)
    expect(clientTimeoutMs('exec', { timeout: '600' })).toBe((120 + 120 + 600 + 30) * 1000)
    expect(clientTimeoutMs('exec', { timeout: 'bad' })).toBe((120 + 120 + 120 + 30) * 1000)
  })

  it('엄격한 모양의 mterm exec 한 줄은 Claude 지휘자의 셸 명령 규칙에서도 묻지 않고 통과한다 (앱 막대가 확인한다)', () => {
    expect(isControlCommandLine('mterm exec --cmd-file .multiterm/runs/r-1/c1.cmd.txt --timeout 60')).toBe(true)
    expect(isControlCommandLine('mterm exec --cmd-file x; rm y')).toBe(false)
  })
})
