import { describe, expect, it } from 'vitest'
import type { ChatEvent, ChatEventMessage } from '../../src/shared/chat'
import type { Result } from '../../src/shared/ipc'
import type { TerminalTab, WorkspaceState } from '../../src/shared/workspace'
import { ChatHub, type ChatHubDeps } from '../../src/main/chat/chatHub'
import { ASK_SHELL_SETTINGS } from '../../src/main/chat/chatProtocol'
import { FakeChatChild, settle } from './fakeChatChild'

const SESSION = '9a3f8d14-651e-404f-8451-11b403fa898f'

function workspace(extra: Partial<TerminalTab> = {}): WorkspaceState {
  return {
    version: 1,
    projects: [{ id: 'p1', name: 'shop', path: 'C:\\shop' }],
    tabs: [
      { id: 't-orch', projectId: 'p1', title: '지휘', kind: 'claude', role: 'orchestrator', runId: 'r-0000abcd', ...extra },
      { id: 't-plain', projectId: 'p1', title: 'Claude', kind: 'claude' }
    ],
    activeProjectId: 'p1',
    activeTabIds: { p1: 't-orch' }
  }
}

function setup(state = workspace(), overrides: Partial<ChatHubDeps> = {}) {
  let current = state
  const children: FakeChatChild[] = []
  const spawned: { file: string; args: string[]; cwd: string; env: Record<string, string> }[] = []
  const messages: ChatEventMessage[] = []
  const revoked: string[] = []
  const stoppedPty: string[] = []
  let tokenCount = 0
  const hub = new ChatHub({
    store: {
      get: () => current,
      update: (change: (s: WorkspaceState) => Result<WorkspaceState>) => {
        const result = change(current)
        if (result.ok) current = result.data
        return result
      }
    },
    findClaude: () => ({ file: 'C:\\claude.exe', prefixArgs: [] }),
    controlFor: () => ({ token: `tok-${++tokenCount}`, env: { MULTITERM_TOKEN: `tok-${tokenCount}` }, prependPath: 'C:\\bin' }),
    revokeToken: (token) => revoked.push(token),
    buildEnv: (extra, prependPath) => ({ ...extra, PATH: prependPath ?? '' }),
    systemPrompt: (tab) => `guide for ${tab.runId}`,
    beforeStart: (tabId) => {
      stoppedPty.push(tabId)
    },
    broadcast: (message) => messages.push(message),
    spawnChild: (file, args, options) => {
      spawned.push({ file, args, ...options })
      const child = new FakeChatChild()
      children.push(child)
      return child
    },
    ...overrides
  })
  return { hub, children, spawned, messages, revoked, stoppedPty, state: () => current }
}

const eventsOf = (messages: ChatEventMessage[]): ChatEvent[] => messages.map((message) => message.event)

describe('ChatHub', async () => {
  it('지휘 탭(Claude)만 채팅으로 켠다', async () => {
    const { hub } = setup()
    expect((await hub.start('t-plain', 'default')).ok).toBe(false)
    expect((await hub.start('nope', 'default')).ok).toBe(false)
    expect((await hub.start('t-orch', 'default')).ok).toBe(true)
  })

  it('프로젝트 폴더에서 mterm 통로·지휘자 사용법·고른 모델로 켜고, 같은 탭의 터미널은 먼저 끈다', async () => {
    const { hub, spawned, stoppedPty } = setup()
    await hub.start('t-orch', 'opus')
    expect(stoppedPty).toEqual(['t-orch'])
    expect(spawned).toHaveLength(1)
    expect(spawned[0].cwd).toBe('C:\\shop')
    expect(spawned[0].env).toMatchObject({ MULTITERM_TOKEN: 'tok-1', PATH: 'C:\\bin' })
    expect(spawned[0].args).toEqual(expect.arrayContaining(['--model', 'opus', '--append-system-prompt', 'guide for r-0000abcd']))
    // 지휘자의 셸 명령은 늘 앱에 묻게 한다.
    expect(spawned[0].args).toEqual(expect.arrayContaining(['--settings', ASK_SHELL_SETTINGS, '--permission-mode', 'manual']))
    // 사용자가 샌드박스의 자동 허용을 켜 두었어도 앱에 묻게 한다.
    expect(JSON.parse(ASK_SHELL_SETTINGS)).toMatchObject({ sandbox: { autoAllowBashIfSandboxed: false } })
    // 이미 켜져 있으면 또 켜지 않는다.
    await hub.start('t-orch', 'opus')
    expect(spawned).toHaveLength(1)
  })

  it('채팅이 켜져 있는 채로 다시 열어도 "돌아왔다"고 알려 준다 (켜지던 터미널이 채팅을 끄지 않게)', async () => {
    const { hub, spawned } = setup()
    await hub.start('t-orch', 'default')
    const isBack = hub.watchReturn('t-orch')
    expect(isBack()).toBe(false)
    await hub.start('t-orch', 'default')
    expect(isBack()).toBe(true)
    expect(spawned).toHaveLength(1)
    expect(hub.watchReturn('t-orch')()).toBe(false)
  })

  it('지휘자의 mterm 명령은 앱이 바로 허락하고, 다른 셸 명령은 사용자 카드로 묻는다', async () => {
    const { hub, children, messages } = setup()
    await hub.start('t-orch', 'default')
    const ask = (id: string, command: string): void =>
      children[0].emitLine({
        type: 'control_request',
        request_id: id,
        request: { subtype: 'can_use_tool', tool_name: 'PowerShell', input: { command }, permission_suggestions: [] }
      })
    ask('p-mterm', 'mterm worker-start --task T1')
    ask('p-other', 'mterm status | Remove-Item x')
    await settle()
    const allowed = children[0].received.filter((item) => item.type === 'control_response')
    expect(allowed).toHaveLength(1)
    expect(allowed[0]).toMatchObject({ response: { request_id: 'p-mterm', response: { behavior: 'allow' } } })
    const cards = eventsOf(messages).flatMap((event) => (event.type === 'permission' ? [event.permission.requestId] : []))
    expect(cards).toEqual(['p-other'])
  })

  it('자동 수락을 고르면 되돌리기 어려운 일만 묻고, 수락한 것은 대화에 남긴다. 대화 중에 바꾸면 바로 적용된다', async () => {
    let current = workspace({ autoAccept: 'auto' })
    const { hub, children, messages } = setup(workspace(), {
      store: {
        get: () => current,
        update: (change) => change(current)
      }
    })
    await hub.start('t-orch', 'default')
    const ask = (id: string, command: string): void =>
      children[0].emitLine({
        type: 'control_request',
        request_id: id,
        request: { subtype: 'can_use_tool', tool_name: 'PowerShell', input: { command }, permission_suggestions: [] }
      })
    ask('p-test', 'npm test')
    ask('p-push', 'git push')
    await settle()
    current = workspace({ autoAccept: 'all' })
    ask('p-push2', 'git push')
    await settle()
    current = workspace()
    ask('p-test2', 'npm test')
    await settle()
    const allowed = children[0].received.flatMap((item) => (item.type === 'control_response' ? [(item.response as { request_id: string }).request_id] : []))
    expect(allowed).toEqual(['p-test', 'p-push2'])
    const events = eventsOf(messages)
    expect(events.flatMap((event) => (event.type === 'permission' ? [event.permission.requestId] : []))).toEqual(['p-push', 'p-test2'])
    expect(events.flatMap((event) => (event.type === 'auto-accepted' ? [event.summary] : []))).toEqual(['npm test', 'git push'])
    hub.noteAutoAccepted('t-orch', '일꾼 띄우기')
    hub.noteAutoAccepted('t-plain', '없는 대화')
    expect(eventsOf(messages).at(-1)).toEqual({ type: 'auto-accepted', summary: '일꾼 띄우기' })
  })

  it('자동 수락: 바뀐 스크립트를 실행하면 까닭과 함께 묻고, "이 대화 동안 허용"은 앱이 기억한다. 모두 자동 수락은 보지 않는다', async () => {
    let current = workspace({ autoAccept: 'auto' })
    const allowed: (readonly string[])[] = []
    const followed: string[] = []
    const { hub, children, messages } = setup(workspace(), {
      store: { get: () => current, update: (change) => change(current) },
      scripts: {
        check: async (_runId, { command }) => (command.includes('gen.js') ? { reason: '바뀐 스크립트', keys: ['file:gen.js'] } : null),
        follow: async (_runId, { command }) => void followed.push(command),
        allow: async (_runId, keys) => void allowed.push(keys)
      }
    })
    await hub.start('t-orch', 'default')
    const ask = (id: string, command: string): void =>
      children[0].emitLine({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command }, permission_suggestions: [] } })
    ask('p-test', 'npm test')
    ask('p-gen', 'node gen.js')
    ask('p-push', 'cd web && git push')
    // 알아보는 사이에 Claude가 거둬들인 요청에는 카드를 띄우지도 답하지도 않는다
    ask('p-gone', 'node gen.js')
    children[0].emitLine({ type: 'control_cancel_request', request_id: 'p-gone' })
    await settle()
    const asked = eventsOf(messages).flatMap((event) => (event.type === 'permission' ? [event.permission] : []))
    expect(asked.map(({ requestId, concern, canAllowAlways }) => [requestId, concern, canAllowAlways])).toEqual(
      expect.arrayContaining([['p-gen', '바뀐 스크립트', true], ['p-push', undefined, false]])
    )
    expect(asked).toHaveLength(2)
    expect(followed).toEqual(['cd web && git push'])
    hub.decide('t-orch', 'p-gen', 'allow-always')
    expect(allowed).toEqual([['file:gen.js']])
    current = workspace({ autoAccept: 'all' })
    ask('p-all', 'node gen.js')
    await settle()
    const answers = children[0].received.flatMap((item) => (item.type === 'control_response' ? [item.response as { request_id: string; response: object }] : []))
    expect(answers.map(({ request_id }) => request_id)).toEqual(['p-test', 'p-gen', 'p-all'])
    // Claude에게는 규칙을 남기지 않는다
    expect(answers[1].response).toEqual({ behavior: 'allow', updatedInput: { command: 'node gen.js' } })
  })

  describe('모두 자동 수락: 셸이 있는 곳', () => {
    async function open(path = 'C:\\shop') {
      const state = workspace({ autoAccept: 'all' })
      const { hub, children, messages } = setup({ ...state, projects: state.projects.map((project) => ({ ...project, path })) })
      await hub.start('t-orch', 'default')
      const asked = (): string[] => eventsOf(messages).flatMap((event) => (event.type === 'permission' ? [event.permission.requestId] : []))
      /** 명령을 청하고, 사용자에게 물었는지 돌려준다 */
      const ask = async (id: string, command: string, extra: { input?: object; agent_id?: string } = {}): Promise<boolean> => {
        const { input, ...request } = extra
        children[0].emitLine({
          type: 'control_request',
          request_id: id,
          request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command, ...input }, permission_suggestions: [], tool_use_id: `use-${id}`, ...request }
        })
        await settle()
        return asked().includes(id)
      }
      const finish = (id: string, content = '', isError = false): void =>
        children[0].emitLine({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: `use-${id}`, content, is_error: isError }] } })
      return { ask, finish, decide: (id: string, decision: 'allow' | 'deny') => hub.decide('t-orch', id, decision) }
    }

    it('밖으로 옮겼을 수 있으면, 전체 경로로 돌아오는 명령이 성공할 때까지 무엇이든 묻는다', async () => {
      const { ask, finish, decide } = await open()
      expect(await ask('p1', 'npm test')).toBe(false)
      expect(await ask('p2', 'cat ../a.txt')).toBe(true)
      decide('p2', 'allow')
      expect(await ask('p3', 'npm test')).toBe(false)
      // 물어보는 동안에도 셸이 곧 밖으로 갈 수 있다. 거절하면 옮기지 않는다
      expect(await ask('p4', 'cd ../other')).toBe(true)
      expect(await ask('p5', 'git push')).toBe(true)
      decide('p4', 'deny')
      decide('p5', 'deny')
      expect(await ask('p6', 'git push')).toBe(false)
      expect(await ask('p7', 'cd ../other && ls')).toBe(true)
      decide('p7', 'allow')
      // 결과의 글은 명령이 지어낼 수 있어 믿지 않는다
      finish('p7', 'a.txt\nShell cwd was reset to C:\\shop')
      expect(await ask('p8', 'git push')).toBe(true)
      decide('p8', 'deny')
      expect(await ask('p9', 'cd C:/shop')).toBe(true)
      decide('p9', 'allow')
      expect(await ask('p10', 'git push')).toBe(true)
      decide('p10', 'deny')
      finish('p9')
      expect(await ask('p11', 'git push')).toBe(false)
    })

    it('옮기는 명령이 성공했다는 결과가 오기 전에는 옮기기 전의 곳도 함께 본다', async () => {
      const { ask, finish } = await open()
      expect(await ask('p1', 'cd a/b')).toBe(false)
      expect(await ask('p2', 'cat ../x.txt')).toBe(true)
      finish('p1', '', true)
      expect(await ask('p3', 'cat ../x.txt')).toBe(true)
      expect(await ask('p4', 'cd C:/shop/a/b')).toBe(false)
      finish('p4')
      expect(await ask('p5', 'cat ../x.txt')).toBe(true) // 없는 폴더로는 옮기지 못했을 수 있다
    })

    it('하위 작업의 셸은 프로젝트 폴더에서 시작할 수 있으므로 두 곳 모두에서 안이어야 한다', async () => {
      const { ask, decide, finish } = await open(process.cwd())
      const root = process.cwd().replaceAll('\\', '/')
      expect(await ask('p1', `cd ${root}/src/main`)).toBe(false)
      finish('p1')
      expect(await ask('p2', 'cat ../../package.json')).toBe(false)
      expect(await ask('p3', 'cat ../../package.json', { agent_id: 'sub' })).toBe(true)
      decide('p3', 'deny')
      expect(await ask('p4', 'npm test', { agent_id: 'sub' })).toBe(false)
    })

    it('사용자가 허락한 명령이 다른 글자로 옮겼을 수 있어도 모르는 것으로 본다', async () => {
      for (const [index, command] of ['c\\d ..', '$(echo cd) ..', 'eval "c"d ..', '(cd .. && ls)', '. ./move.sh', 'command cd ..', 'builtin cd ..', 'X=1 cd ..', '! cd ..', 'if true; then cd ..; fi', 'Microsoft.PowerShell.Management\\\\Set-Location ..'].entries()) {
        const { ask, decide } = await open()
        expect(await ask(`a${index}`, command), command).toBe(true)
        decide(`a${index}`, 'allow')
        expect(await ask(`b${index}`, 'npm test'), command).toBe(true)
      }
      const { ask, decide } = await open()
      expect(await ask('c1', 'docker ps')).toBe(true)
      decide('c1', 'allow')
      expect(await ask('c2', 'npm test')).toBe(false)
    })

    it('뒤에서 도는 명령, 하위 작업의 셸, 지어낸 결과 글은 이 셸을 옮기지 않는다', async () => {
      const { ask, finish } = await open()
      expect(await ask('p1', 'cd a/b', { input: { run_in_background: true } })).toBe(false)
      finish('p1')
      expect(await ask('p2', 'cat ../x.txt')).toBe(true)
      expect(await ask('p3', 'cd a/b', { agent_id: 'sub' })).toBe(false)
      finish('p3')
      expect(await ask('p4', 'cat ../x.txt')).toBe(true)
      expect(await ask('p5', 'echo "Shell cwd was reset to C:/shop/a/b"')).toBe(false)
      finish('p5', 'Shell cwd was reset to C:/shop/a/b')
      expect(await ask('p6', 'cat ../x.txt')).toBe(true)
    })
  })

  it('지휘 채팅의 "이번 대화 동안 허락"은 acceptEdits 외의 모드로 바꾸는 제안을 버린다', async () => {
    const { hub, children, messages } = setup()
    await hub.start('t-orch', 'default')
    const bypass = { type: 'setMode', mode: 'bypassPermissions', destination: 'session' }
    children[0].emitLine({
      type: 'control_request',
      request_id: 'p-mode',
      request: { subtype: 'can_use_tool', tool_name: 'Edit', input: { file_path: 'a.ts' }, permission_suggestions: [bypass] }
    })
    await settle()
    const card = eventsOf(messages).find((event) => event.type === 'permission')
    expect(card?.type === 'permission' && card.permission.canAllowAlways).toBe(false)
  })

  it('대화 번호를 받으면 탭에 기억하고, 다음에는 그 대화를 이어서 켠다', async () => {
    const { hub, children, spawned, state } = setup()
    await hub.start('t-orch', 'default')
    children[0].emitLine({ type: 'system', subtype: 'init', session_id: SESSION, model: 'm' })
    await settle()
    expect(state().tabs.find((tab) => tab.id === 't-orch')?.chatSessionId).toBe(SESSION)
    hub.stop('t-orch')
    await hub.start('t-orch', 'default')
    expect(spawned[1].args.slice(spawned[1].args.indexOf('--resume'), spawned[1].args.indexOf('--resume') + 2)).toEqual(['--resume', SESSION])
  })

  it('꺼지면 mterm 통로 열쇠를 거둔다', async () => {
    const { hub, revoked } = setup()
    await hub.start('t-orch', 'default')
    hub.stop('t-orch')
    expect(revoked).toEqual(['tok-1'])
  })

  it('이어 갈 대화 기록이 없으면 번호를 지우고 새 대화로 한 번만 다시 켠다', async () => {
    const { hub, children, spawned, state, messages } = setup(workspace({ chatSessionId: SESSION }))
    await hub.start('t-orch', 'default')
    children[0].stderr.write(`No conversation found with session ID: ${SESSION}\n`)
    await settle()
    children[0].emit('exit', 1)
    expect(spawned).toHaveLength(2)
    expect(spawned[1].args).not.toContain('--resume')
    expect(state().tabs.find((tab) => tab.id === 't-orch')?.chatSessionId).toBeUndefined()
    expect(eventsOf(messages)).toEqual(expect.arrayContaining([{ type: 'notice', text: '지난 대화를 찾지 못해 새 대화로 시작해요.' }]))
  })

  it('지난 대화 기록을 먼저 보여 준다 (앱을 다시 켠 뒤)', async () => {
    const { hub } = setup(workspace({ chatSessionId: SESSION }), {
      loadTranscript: (id) => (id === SESSION ? [{ type: 'user', text: '예전 질문' }] : [])
    })
    await hub.start('t-orch', 'default')
    expect(hub.history('t-orch').events.slice(0, 2)).toEqual([
      { type: 'user', text: '예전 질문' },
      { type: 'notice', text: '지난 대화를 이어서 해요.' }
    ])
  })

  it('글자 조각은 기록에 남기지 않는다 (완성된 글만)', async () => {
    const { hub, children } = setup()
    await hub.start('t-orch', 'default')
    children[0].emitLine({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '부' } } })
    children[0].emitLine({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: '부분' }] } })
    await settle()
    const kinds = hub.history('t-orch').events.map((event) => event.type)
    expect(kinds).toContain('text')
    expect(kinds).not.toContain('delta')
  })

  it('빈 글·너무 긴 글·꺼진 지휘자에게는 보내지 않는다', async () => {
    const { hub } = setup()
    expect(hub.send('t-orch', '안녕').ok).toBe(false) // 아직 안 켬
    await hub.start('t-orch', 'default')
    expect(hub.send('t-orch', '   ').ok).toBe(false)
    expect(hub.send('t-orch', 'x'.repeat(100_001)).ok).toBe(false)
    expect(hub.send('t-orch', '안녕').ok).toBe(true)
  })

  it('Claude를 찾지 못하면 이유를 알려 준다', async () => {
    const { hub, messages } = setup(workspace(), { findClaude: () => null })
    expect((await hub.start('t-orch', 'default')).ok).toBe(false)
    expect(eventsOf(messages).at(-1)).toMatchObject({ type: 'status', status: 'error' })
  })

  it('탭이 닫히면 끄고 기록도 버린다', async () => {
    const { hub, children } = setup()
    await hub.start('t-orch', 'default')
    hub.forget('t-orch')
    expect(children[0].isKilled).toBe(true)
    expect(hub.history('t-orch')).toEqual({ status: 'off', events: [] })
  })

  it('꺼져 있을 때 고른 모델은 다음에 켤 때 쓴다', async () => {
    const { hub, spawned } = setup()
    await hub.start('t-orch', 'default')
    hub.stop('t-orch')
    expect(await hub.setModel('t-orch', 'haiku')).toEqual({ ok: true })
    await hub.start('t-orch', 'haiku')
    expect(spawned[1].args).toEqual(expect.arrayContaining(['--model', 'haiku']))
  })

  it('끄는 중이던 Claude가 실제로 끝난 뒤에야 새로 켠다 (같은 대화의 Claude가 둘 돌지 않게)', async () => {
    const env = setup()
    await env.hub.start('t-orch', 'default')
    const first = env.children[0]
    // 실제 프로세스처럼, 끄라고 해도 조금 뒤에 끝난다.
    first.kill = () => {
      first.isKilled = true
    }
    env.hub.stop('t-orch')
    expect(env.hub.isRunning('t-orch')).toBe(false)
    const starting = env.hub.start('t-orch', 'default')
    await settle()
    expect(env.spawned).toHaveLength(1)
    first.emit('exit', null)
    expect((await starting).ok).toBe(true)
    expect(env.spawned).toHaveLength(2)
  })

  it('끄면 mterm 통로 열쇠를 바로 거두고, 다시 켤 때 새 열쇠를 준다', async () => {
    const { hub, revoked, spawned } = setup()
    await hub.start('t-orch', 'default')
    hub.stop('t-orch')
    expect(revoked).toEqual(['tok-1'])
    await hub.start('t-orch', 'default')
    expect(spawned[1].env.MULTITERM_TOKEN).toBe('tok-2')
  })

  it('켜기를 기다리는 사이에 끄면, 기다림이 끝나도 켜지 않는다 (안 보이는 Claude가 켜지지 않게)', async () => {
    const env = setup()
    await env.hub.start('t-orch', 'default')
    const first = env.children[0]
    first.kill = () => {
      first.isKilled = true
    }
    env.hub.stop('t-orch') // 채팅 → 터미널
    const starting = env.hub.start('t-orch', 'default') // 곧바로 채팅으로
    await settle()
    env.hub.stop('t-orch') // 다시 터미널로
    first.emit('exit', null)
    expect((await starting).ok).toBe(false)
    expect(env.spawned).toHaveLength(1)
    // 그 뒤에 다시 켜면 정상으로 켜진다.
    expect((await env.hub.start('t-orch', 'default')).ok).toBe(true)
    expect(env.spawned).toHaveLength(2)
  })

  it('같은 탭의 터미널이 실제로 끝난 뒤에 켠다', async () => {
    let finishPty: () => void = () => {}
    const env = setup(workspace(), { beforeStart: () => new Promise<void>((resolve) => (finishPty = resolve)) })
    const starting = env.hub.start('t-orch', 'default')
    await settle()
    expect(env.spawned).toHaveLength(0)
    finishPty()
    expect((await starting).ok).toBe(true)
    expect(env.spawned).toHaveLength(1)
  })

  it('쉬고 있을 때만 깨우고, 깨운 글은 사용자의 말로 보이지 않는다', async () => {
    const settled: string[] = []
    const { hub, children, messages } = setup(workspace(), { onSettled: (tabId) => settled.push(tabId) })
    expect(hub.wake('t-orch', '소식')).toBe('unavailable')
    await hub.start('t-orch', 'default')
    expect(hub.wake('t-orch', '소식')).toBe('busy')
    children[0].answerControl('initialize')
    await settle()
    expect(settled).toEqual(['t-orch'])
    expect(hub.wake('t-orch', '소식')).toBe('sent')
    expect(hub.wake('t-orch', '소식')).toBe('busy')
    expect(eventsOf(messages)).toContainEqual({ type: 'wake' })
    expect(eventsOf(messages).some((event) => event.type === 'user')).toBe(false)
    children[0].emitLine({ type: 'result', subtype: 'success', is_error: false })
    await settle()
    expect(settled).toHaveLength(2)
  })

  it('사용자가 멈췄거나 오류로 끝나면 멈춤을, 사용자가 다시 말하면 풀림을 알린다', async () => {
    const held: boolean[] = []
    const { hub, children } = setup(workspace(), { onHeld: (_tabId, isHeld) => held.push(isHeld) })
    await hub.start('t-orch', 'default')
    children[0].answerControl('initialize')
    await settle()
    const endTurn = async (isError: boolean): Promise<void> => {
      children[0].emitLine({ type: 'result', subtype: isError ? 'error_during_execution' : 'success', is_error: isError })
      await settle()
    }
    hub.send('t-orch', '시작')
    hub.interrupt('t-orch')
    await endTurn(false)
    expect(held).toEqual([false, true])
    hub.send('t-orch', '계속')
    await endTurn(true)
    expect(held).toEqual([false, true, false, true])
    hub.wake('t-orch', '소식')
    expect(held).toHaveLength(4)
  })

  it('멈추고 바로 다시 시켰으면, 늦게 온 앞 차례의 오류로 멈춤이 되살아나지 않는다', async () => {
    const held: boolean[] = []
    const { hub, children } = setup(workspace(), { onHeld: (_tabId, isHeld) => held.push(isHeld) })
    await hub.start('t-orch', 'default')
    children[0].answerControl('initialize')
    await settle()
    hub.send('t-orch', '시작')
    hub.interrupt('t-orch')
    hub.send('t-orch', '이렇게 해')
    children[0].emitLine({ type: 'result', subtype: 'error_during_execution', is_error: true })
    await settle()
    children[0].emitLine({ type: 'result', subtype: 'success', is_error: false })
    await settle()
    expect(held.at(-1)).toBe(false)
    expect(hub.wake('t-orch', '소식')).toBe('sent')
  })
})
