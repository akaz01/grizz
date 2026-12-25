import { describe, expect, it } from 'vitest'
import type { ChatEvent } from '../../src/shared/chat'
import { ClaudeChat, looksLikeMissingSession } from '../../src/main/chat/claudeChat'
import { FakeChatChild, settle } from './fakeChatChild'

function setup(): { chat: ClaudeChat; child: FakeChatChild; events: ChatEvent[] } {
  const child = new FakeChatChild()
  const events: ChatEvent[] = []
  const chat = new ClaudeChat({ spawn: () => child, onEvent: (event) => events.push(event), controlTimeoutMs: 200 })
  return { chat, child, events }
}

async function started(): Promise<ReturnType<typeof setup>> {
  const env = setup()
  env.chat.start()
  await settle()
  env.child.answerControl('initialize')
  await settle()
  return env
}

const statuses = (events: ChatEvent[]): string[] => events.flatMap((event) => (event.type === 'status' ? [event.status] : []))

it('알아보는 사이에 거둔 요청의 번호가 다시 쓰여도, 옛 판정이 새 요청에 답하지 않는다', async () => {
  const child = new FakeChatChild()
  const events: ChatEvent[] = []
  const answers: ((isAccepted: boolean) => void)[] = []
  const chat = new ClaudeChat({
    spawn: () => child,
    onEvent: (event) => events.push(event),
    autoAccept: () => new Promise((resolve) => answers.push((isAccepted) => resolve({ isAccepted })))
  })
  chat.start()
  await settle()
  const ask = (command: string): void =>
    child.emitLine({ type: 'control_request', request_id: 'same', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command }, permission_suggestions: [] } })
  ask('npm test')
  child.emitLine({ type: 'control_cancel_request', request_id: 'same' })
  ask('git push')
  await settle()
  answers[0](true)
  await settle()
  expect(events.filter(({ type }) => type === 'auto-accepted' || type === 'permission')).toEqual([])
  answers[1](false)
  await settle()
  expect(events.flatMap((event) => (event.type === 'permission' ? [event.permission.summary] : []))).toEqual(['git push'])
})

describe('ClaudeChat', () => {
  it('켜면 시작 요청을 보내고, 답이 오면 기다리는 상태가 된다', async () => {
    const { chat, events } = await started()
    expect(statuses(events)).toEqual(['starting', 'idle'])
    expect(chat.currentStatus).toBe('idle')
  })

  it('글을 보내면 일하는 중이 되고, 차례가 끝나면 다시 기다린다', async () => {
    const { chat, child, events } = await started()
    chat.send('로그인 기능 만들어 줘')
    await settle()
    expect(child.received.at(-1)).toEqual({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '로그인 기능 만들어 줘' }] } })
    expect(chat.currentStatus).toBe('busy')
    child.emitLine({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '네' } } })
    child.emitLine({ type: 'result', subtype: 'success', is_error: false })
    await settle()
    expect(events).toEqual(expect.arrayContaining([{ type: 'user', text: '로그인 기능 만들어 줘' }, { type: 'delta', text: '네' }]))
    expect(chat.currentStatus).toBe('idle')
  })

  it('켜지는 중에 보낸 글의 답이 켜졌다는 소식과 한꺼번에 와도, 일하는 중을 거쳐 끝난다 (끝났다는 알림을 놓치지 않게)', async () => {
    const { chat, child, events } = setup()
    chat.start()
    await settle()
    chat.send('안녕')
    await settle()
    const lines = [
      { type: 'control_response', response: { subtype: 'success', request_id: child.lastControl('initialize')?.request_id, response: {} } },
      { type: 'result', subtype: 'success', is_error: false }
    ]
    child.stdout.write(lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
    await settle()
    expect(statuses(events)).toEqual(['starting', 'busy', 'idle'])
    expect(events.findIndex((event) => event.type === 'status' && event.status === 'busy')).toBeLessThan(events.findIndex((event) => event.type === 'turn-end'))
  })

  it('허락 요청은 사용자가 누른 대로만 답한다 (허락·거절)', async () => {
    const { chat, child, events } = await started()
    child.emitLine({
      type: 'control_request',
      request_id: 'p1',
      request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'a.txt', content: 'hi' }, permission_suggestions: [] }
    })
    await settle()
    expect(events.find((event) => event.type === 'permission')).toEqual({
      type: 'permission',
      permission: { requestId: 'p1', toolName: 'Write', summary: 'a.txt', detail: 'hi', canAllowAlways: false, isDetailImportant: false }
    })
    // 사용자가 누르기 전에는 아무 답도 보내지 않는다.
    expect(child.received.some((item) => item.type === 'control_response')).toBe(false)
    chat.decide('p1', 'deny')
    chat.decide('p1', 'allow') // 이미 답한 요청은 다시 답하지 않는다.
    await settle()
    const answers = child.received.filter((item) => item.type === 'control_response')
    expect(answers).toHaveLength(1)
    expect((answers[0].response as { response: { behavior: string } }).response.behavior).toBe('deny')
    expect(events.at(-1)).toEqual({ type: 'permission-done', requestId: 'p1', decision: 'deny' })
  })

  it('autoAllow가 참인 요청은 카드 없이 바로 허락한다 (입력은 그대로, 규칙은 남기지 않음). 거짓이면 카드', async () => {
    const child = new FakeChatChild()
    const events: ChatEvent[] = []
    const asked: string[] = []
    const chat = new ClaudeChat({
      spawn: () => child,
      onEvent: (event) => events.push(event),
      controlTimeoutMs: 200,
      autoAllow: (toolName, input) => {
        asked.push(toolName)
        return toolName === 'PowerShell' && (input as { command?: string }).command === 'mterm status'
      }
    })
    chat.start()
    await settle()
    child.answerControl('initialize')
    await settle()
    const input = { command: 'mterm status', description: '상태' }
    const suggestion = { type: 'addRules', rules: [{ toolName: 'PowerShell' }], behavior: 'allow', destination: 'localSettings' }
    child.emitLine({
      type: 'control_request',
      request_id: 'auto',
      request: { subtype: 'can_use_tool', tool_name: 'PowerShell', input, permission_suggestions: [suggestion] }
    })
    child.emitLine({
      type: 'control_request',
      request_id: 'card',
      request: { subtype: 'can_use_tool', tool_name: 'PowerShell', input: { command: 'Remove-Item x' }, permission_suggestions: [] }
    })
    await settle()
    expect(asked).toEqual(['PowerShell', 'PowerShell'])
    const answers = child.received.filter((item) => item.type === 'control_response')
    expect(answers).toEqual([
      { type: 'control_response', response: { subtype: 'success', request_id: 'auto', response: { behavior: 'allow', updatedInput: input } } }
    ])
    const cards = events.flatMap((event) => (event.type === 'permission' ? [event.permission.requestId] : []))
    expect(cards).toEqual(['card'])
  })

  it('"이번 대화 동안 허락"은 Claude가 제안한 규칙을 함께 보낸다', async () => {
    const { chat, child } = await started()
    const suggestion = { type: 'setMode', mode: 'acceptEdits', destination: 'session' }
    child.emitLine({
      type: 'control_request',
      request_id: 'p2',
      request: { subtype: 'can_use_tool', tool_name: 'Edit', input: { file_path: 'b.ts' }, permission_suggestions: [suggestion] }
    })
    await settle()
    chat.decide('p2', 'allow-always')
    await settle()
    const answer = child.received.find((item) => item.type === 'control_response') as { response: { response: unknown } }
    expect(answer.response.response).toEqual({ behavior: 'allow', updatedInput: { file_path: 'b.ts' }, updatedPermissions: [suggestion] })
  })

  it('Claude가 설정 파일 저장(localSettings)을 제안해도 이번 대화에만 적용되게 보낸다', async () => {
    const { chat, child } = await started()
    child.emitLine({
      type: 'control_request',
      request_id: 'p4',
      request: {
        subtype: 'can_use_tool',
        tool_name: 'Bash',
        input: { command: 'npm test' },
        permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' }]
      }
    })
    await settle()
    chat.decide('p4', 'allow-always')
    await settle()
    const answer = child.received.find((item) => item.type === 'control_response') as { response: { response: { updatedPermissions: { destination: string }[] } } }
    expect(answer.response.response.updatedPermissions.map((rule) => rule.destination)).toEqual(['session'])
  })

  it('제안이 모두 모르는 종류면 "이번 대화 동안 허락" 버튼을 보이지 않는다', async () => {
    const { child, events } = await started()
    child.emitLine({
      type: 'control_request',
      request_id: 'p5',
      request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, permission_suggestions: [{ type: 'removeRules', destination: 'localSettings' }] }
    })
    await settle()
    expect(events.find((event) => event.type === 'permission')).toMatchObject({ permission: { canAllowAlways: false } })
  })

  it('Claude가 허락 요청을 거둬들이면 카드를 닫고, 나중에 눌러도 답하지 않는다', async () => {
    const { chat, child, events } = await started()
    child.emitLine({ type: 'control_request', request_id: 'p6', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } })
    await settle()
    child.emitLine({ type: 'control_cancel_request', request_id: 'p6' })
    await settle()
    expect(events.at(-1)).toEqual({ type: 'permission-done', requestId: 'p6', decision: 'cancelled' })
    chat.decide('p6', 'allow')
    await settle()
    expect(child.received.some((item) => item.type === 'control_response')).toBe(false)
  })

  it('끄는 중에는 켜진 것으로 치지 않고, 실제로 끝나면 기다림이 풀린다', async () => {
    const { chat, child } = await started()
    child.kill = () => {
      child.isKilled = true
    }
    chat.stop()
    expect(chat.isRunning).toBe(false)
    expect(chat.send('x').ok).toBe(false)
    let isDone = false
    const waiting = chat.whenExited().then(() => {
      isDone = true
    })
    await settle()
    expect(isDone).toBe(false)
    child.emit('exit', null)
    await waiting
    expect(isDone).toBe(true)
  })

  it('모델을 바꾸면 그 대화의 모델이 바뀌었다고 알린다', async () => {
    const { chat, child, events } = await started()
    const changing = chat.setModel('sonnet')
    await settle()
    expect(child.lastControl('set_model')?.request).toEqual({ subtype: 'set_model', model: 'sonnet' })
    child.answerControl('set_model', { model: 'claude-sonnet-5-5' })
    expect(await changing).toEqual({ ok: true })
    expect(events.at(-1)).toEqual({ type: 'model', model: 'claude-sonnet-5-5' })
  })

  it('기본 모델로 되돌릴 때는 모델 이름 없이 보낸다', async () => {
    const { chat, child } = await started()
    const changing = chat.setModel('default')
    await settle()
    expect(child.lastControl('set_model')?.request).toEqual({ subtype: 'set_model' })
    child.answerControl('set_model', {})
    expect(await changing).toEqual({ ok: true })
  })

  it('모르는 요청에는 거절로 답해 Claude가 멈추지 않게 한다', async () => {
    const { child } = await started()
    child.emitLine({ type: 'control_request', request_id: 'h1', request: { subtype: 'hook_callback' } })
    await settle()
    const answer = child.received.find((item) => item.type === 'control_response') as { response: { subtype: string; request_id: string } }
    expect(answer.response).toMatchObject({ subtype: 'error', request_id: 'h1' })
  })

  it('갑자기 꺼지면 오류로 알리고, 로그인 문제면 표시한다', async () => {
    const { child, events } = await started()
    child.stderr.write('Error: Not logged in. Please run /login\n')
    await settle()
    child.emit('exit', 1)
    const last = events.at(-1)
    expect(last).toMatchObject({ type: 'status', status: 'error', needsLogin: true })
  })

  it('끄면 답하지 않은 허락 요청을 거두고 꺼짐으로 알린다', async () => {
    const { chat, child, events } = await started()
    child.emitLine({ type: 'control_request', request_id: 'p3', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } })
    await settle()
    chat.stop()
    expect(child.isKilled).toBe(true)
    expect(events).toEqual(expect.arrayContaining([{ type: 'permission-done', requestId: 'p3', decision: 'cancelled' }]))
    expect(chat.currentStatus).toBe('exited')
    expect(chat.send('x')).toEqual({ ok: false, error: expect.any(String) })
  })

  it('켜지 못하면 오류 상태가 된다', () => {
    const events: ChatEvent[] = []
    const chat = new ClaudeChat({
      spawn: () => {
        throw new Error('ENOENT')
      },
      onEvent: (event) => events.push(event)
    })
    expect(chat.start().ok).toBe(false)
    expect(chat.currentStatus).toBe('error')
  })
})

describe('looksLikeMissingSession', () => {
  it('이어 갈 대화가 없다는 오류를 알아본다', () => {
    expect(looksLikeMissingSession('지휘자가 멈췄어요: No conversation found with session ID: abc')).toBe(true)
    expect(looksLikeMissingSession('지휘자가 멈췄어요: network error')).toBe(false)
    expect(looksLikeMissingSession(undefined)).toBe(false)
  })
})
