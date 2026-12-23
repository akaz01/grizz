// 실제 named pipe를 열고 요청 한 줄 → 응답 한 줄이 오가는지 확인한다.
import { connect } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  answerDeadlineMs,
  createControlAnswerer,
  newPipePath,
  startControlServer,
  type ControlServer
} from '../../src/main/control/controlServer'
import { ControlTokens } from '../../src/main/control/controlTokens'
import { clientTimeoutMs } from '../../src/shared/control'
import type { WorkspaceState } from '../../src/shared/workspace'

const workspace: WorkspaceState = {
  version: 1,
  projects: [{ id: 'p1', name: '쇼핑몰', path: 'C:\\shop' }],
  tabs: [{ id: 't1', projectId: 'p1', title: 'Claude 1', kind: 'claude' }],
  activeProjectId: 'p1',
  activeTabIds: {}
}

const answererFor = (tokens: ControlTokens) =>
  createControlAnswerer(tokens, () => ({ workspace, runningTabIds: new Set(['t1']), appVersion: '0.1.0', orchestration: null }))

function request(pipe: string, line: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(pipe)
    let received = ''
    socket.setEncoding('utf8')
    socket.on('connect', () => socket.write(`${line}\n`))
    socket.on('data', (chunk: string) => (received += chunk))
    socket.on('close', () => resolve(received))
    socket.on('error', reject)
  })
}

let server: ControlServer | null = null

afterEach(async () => {
  await server?.close()
  server = null
})

async function start(tokens: ControlTokens): Promise<ControlServer> {
  server = await startControlServer({ pipePath: newPipePath(), answer: answererFor(tokens) })
  return server
}

describe('답을 기다려 주는 시간', () => {
  it('mterm이 스스로 포기하는 때보다 늘 길다 (오래 걸리는 exec의 결과를 잃지 않게)', () => {
    const token = new ControlTokens().issue({ tabId: 't1', role: 'tab' })
    const cases: [string, Record<string, string>][] = [['exec', { timeout: '600' }], ['exec', {}], ['worker-start', { task: 'T1' }], ['wait', { timeout: '110' }], ['status', {}]]
    for (const [command, args] of cases) {
      expect(answerDeadlineMs(JSON.stringify({ token, command, args }))).toBeGreaterThan(clientTimeoutMs(command, args))
    }
    expect(answerDeadlineMs('broken')).toBeGreaterThan(60_000)
  })
})

describe('부른 쪽이 끊겼을 때', () => {
  it('답을 기다리는 사이에 연결이 닫히면 알려 주고, 답을 받아 간 뒤에는 알리지 않는다', async () => {
    const signals: AbortSignal[] = []
    let isSlow = true
    server = await startControlServer({
      pipePath: newPipePath(),
      answer: (_line, signal) => {
        if (signal) signals.push(signal)
        return isSlow ? new Promise(() => {}) : Promise.resolve({ ok: true, data: {} })
      }
    })
    const socket = connect(server.pipePath)
    socket.write('{}\n')
    await vi.waitFor(() => expect(signals).toHaveLength(1))
    expect(signals[0].aborted).toBe(false)
    socket.destroy()
    await vi.waitFor(() => expect(signals[0].aborted).toBe(true))
    isSlow = false
    await request(server.pipePath, '{}')
    expect(signals[1].aborted).toBe(false)
  })
})

describe('startControlServer', () => {
  it('발급된 토큰이면 답하고, 응답은 ASCII 한 줄이다', async () => {
    const tokens = new ControlTokens()
    const token = tokens.issue({ tabId: 't1', role: 'tab' })
    const { pipePath } = await start(tokens)

    const reply = await request(pipePath, JSON.stringify({ token, command: 'status' }))

    expect(reply.endsWith('\n')).toBe(true)
    expect(reply.trim()).toMatch(/^[\x20-\x7e]*$/)
    expect(JSON.parse(reply)).toMatchObject({ ok: true, data: { me: 't1', project: { name: '쇼핑몰' } } })
  })

  it('모르는 토큰·버린 토큰은 거절한다', async () => {
    const tokens = new ControlTokens()
    const token = tokens.issue({ tabId: 't1', role: 'tab' })
    const { pipePath } = await start(tokens)
    tokens.revoke(token)

    const reply = JSON.parse(await request(pipePath, JSON.stringify({ token, command: 'ping' })))
    expect(reply.ok).toBe(false)
    const other = JSON.parse(await request(pipePath, JSON.stringify({ token: 'b'.repeat(64), command: 'ping' })))
    expect(other.ok).toBe(false)
  })

  it('너무 큰 요청은 거절한다', async () => {
    const tokens = new ControlTokens()
    const { pipePath } = await start(tokens)
    const reply = JSON.parse(await request(pipePath, 'x'.repeat(70_000)))
    expect(reply).toEqual({ ok: false, error: 'request too large' })
  })

  it('답을 기다리는 연결이 있어도 바로 닫힌다 (앱이 꺼지지 않고 붙잡히지 않게)', async () => {
    let onAsked = (): void => {}
    const asked = new Promise<void>((resolve) => (onAsked = resolve))
    const waiting = await startControlServer({
      pipePath: newPipePath(),
      answer: () => {
        onAsked()
        return new Promise(() => {}) // 허용을 기다리는 것처럼 답하지 않는다
      }
    })
    const reply = request(waiting.pipePath, 'x')
    await asked
    await waiting.close()
    expect(await reply).toBe('')
  }, 3000)
})
