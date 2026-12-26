import { describe, expect, it } from 'vitest'
import {
  allowLine,
  ASK_SHELL_SETTINGS,
  claudeChatArgs,
  denyLine,
  isAutoAllowedShellCall,
  ORCHESTRATOR_SESSION_MODES,
  describeTool,
  parseClaudeLine,
  sessionOnlySuggestions,
  TRUNCATED_WARNING,
  unsupportedLine,
  userMessageLine
} from '../../src/main/chat/chatProtocol'

const SESSION = '9a3f8d14-651e-404f-8451-11b403fa898f'
const line = (value: unknown): string => JSON.stringify(value)

describe('claudeChatArgs', () => {
  it('허락 요청을 앱이 받게 하고, 선택지 질문 도구는 끈다', () => {
    const args = claudeChatArgs({ model: 'default' })
    expect(args).toEqual(expect.arrayContaining(['-p', '--input-format', 'stream-json', '--output-format', 'stream-json']))
    expect(args.join(' ')).toContain('--permission-prompt-tool stdio')
    expect(args.join(' ')).toContain('--disallowedTools AskUserQuestion')
    expect(args).not.toContain('--model')
  })

  it('고른 모델·이어 갈 대화·지휘자 사용법을 붙인다', () => {
    const args = claudeChatArgs({ model: 'sonnet', resumeSessionId: SESSION, systemPrompt: 'guide "quoted"\nline2' })
    expect(args.slice(args.indexOf('--model'), args.indexOf('--model') + 2)).toEqual(['--model', 'sonnet'])
    expect(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 2)).toEqual(['--resume', SESSION])
    expect(args.at(-1)).toBe('guide "quoted"\nline2')
  })

  it('지휘 채팅: 명령 실행 도구는 늘 앱에 묻게 하는 설정과 묻는 권한 모드(manual)를 그 실행에만 붙인다', () => {
    const args = claudeChatArgs({ model: 'default', systemPrompt: 'guide', askBeforeShell: true })
    const settings = args[args.indexOf('--settings') + 1]
    expect(settings).toBe(ASK_SHELL_SETTINGS)
    expect(JSON.parse(settings)).toEqual({
      permissions: { ask: ['PowerShell', 'Bash', 'Monitor', 'REPL'] },
      sandbox: { autoAllowBashIfSandboxed: false }
    })
    expect(args.slice(args.indexOf('--permission-mode'), args.indexOf('--permission-mode') + 2)).toEqual(['--permission-mode', 'manual'])
    expect(args.at(-1)).toBe('guide')
    const plain = claudeChatArgs({ model: 'default' })
    expect(plain).not.toContain('--settings')
    expect(plain).not.toContain('--permission-mode')
  })

  it('형식이 틀린 대화 번호는 붙이지 않는다', () => {
    expect(claudeChatArgs({ model: 'default', resumeSessionId: 'x; rm -rf' })).not.toContain('--resume')
  })
})

describe('isAutoAllowedShellCall (지휘 채팅에서 묻지 않고 바로 허락)', () => {
  it('PowerShell·Bash 도구의 엄격한 mterm 명령만', () => {
    expect(isAutoAllowedShellCall('PowerShell', { command: 'mterm status', description: '상태 보기' })).toBe(true)
    expect(isAutoAllowedShellCall('Bash', { command: 'mterm wait --since 3 --timeout 25', timeout: 120000, run_in_background: false })).toBe(true)
  })

  it.each([
    ['다른 도구', 'Write', { command: 'mterm status' }],
    ['Monitor 도구 (명령을 돌리지만 자동 허락은 셸 도구만)', 'Monitor', { command: 'mterm status', description: 'x', timeout_ms: 1000 }],
    ['섞인 명령', 'PowerShell', { command: 'mterm status; Remove-Item x' }],
    ['일반 명령', 'PowerShell', { command: 'Get-ChildItem' }],
    ['명령 없음', 'Bash', {}],
    ['입력이 글', 'Bash', 'mterm status'],
    ['모르는 칸', 'Bash', { command: 'mterm status', dangerouslyDisableSandbox: true }]
  ])('%s 는 사용자에게 묻는다', (_reason, tool, input) => {
    expect(isAutoAllowedShellCall(tool, input)).toBe(false)
  })
})

describe('parseClaudeLine', () => {
  it('시작 알림에서 대화 번호와 모델을 읽는다', () => {
    expect(parseClaudeLine(line({ type: 'system', subtype: 'init', session_id: SESSION, model: 'claude-sonnet-5-5' }))).toEqual({
      kind: 'events',
      events: [{ type: 'ready', sessionId: SESSION, model: 'claude-sonnet-5-5' }]
    })
  })

  it('글자 조각만 꺼내고, 생각 조각·하위 작업 글은 버린다', () => {
    const delta = (deltaValue: unknown, parent: string | null = null): string =>
      line({ type: 'stream_event', parent_tool_use_id: parent, event: { type: 'content_block_delta', delta: deltaValue } })
    expect(parseClaudeLine(delta({ type: 'text_delta', text: '안녕' }))).toEqual({ kind: 'events', events: [{ type: 'delta', text: '안녕' }] })
    expect(parseClaudeLine(delta({ type: 'thinking_delta', thinking: 'x' }))).toEqual({ kind: 'ignore' })
    expect(parseClaudeLine(delta({ type: 'text_delta', text: 'sub' }, 'toolu_1'))).toEqual({ kind: 'ignore' })
  })

  it('답 묶음에서 글과 도구 사용을 꺼낸다', () => {
    const parsed = parseClaudeLine(
      line({
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'thinking', thinking: '' },
            { type: 'text', text: '확인할게요' },
            { type: 'tool_use', id: 'toolu_1', name: 'PowerShell', input: { command: 'mterm status\nsecond line' } }
          ]
        }
      })
    )
    expect(parsed).toEqual({
      kind: 'events',
      events: [
        { type: 'text', text: '확인할게요' },
        { type: 'tool', id: 'toolu_1', name: 'PowerShell', summary: 'mterm status (+1줄 더)' }
      ]
    })
  })

  it('도구 결과를 읽고, 다시 보낸 사용자 글(replay)은 버린다', () => {
    const result = line({
      type: 'user',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', is_error: true, content: [{ type: 'text', text: '\u001b[31mfail\u001b[0m' }] }] }
    })
    expect(parseClaudeLine(result)).toEqual({
      kind: 'events',
      events: [{ type: 'tool-result', toolUseId: 'toolu_1', isError: true, preview: 'fail' }]
    })
    expect(parseClaudeLine(line({ type: 'user', isReplay: true, message: { content: 'x' } }))).toEqual({ kind: 'ignore' })
  })

  it('차례 끝: 성공, 실패, 로그인 필요를 가린다', () => {
    expect(parseClaudeLine(line({ type: 'result', subtype: 'success', is_error: false }))).toEqual({
      kind: 'events',
      events: [{ type: 'turn-end', isError: false }]
    })
    const failed = parseClaudeLine(line({ type: 'result', subtype: 'success', is_error: true, result: 'Invalid API key · Please run /login' }))
    expect(failed).toEqual({
      kind: 'events',
      events: [{ type: 'turn-end', isError: true, errorText: 'Invalid API key · Please run /login', needsLogin: true }]
    })
  })

  it('허락 요청과 모르는 요청을 가린다', () => {
    const permission = parseClaudeLine(
      line({
        type: 'control_request',
        request_id: 'r1',
        request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'a.txt', content: 'hi' }, permission_suggestions: [{ type: 'setMode' }] }
      })
    )
    expect(permission).toEqual({
      kind: 'permission',
      requestId: 'r1',
      toolName: 'Write',
      input: { file_path: 'a.txt', content: 'hi' },
      suggestions: [{ type: 'setMode' }]
    })
    expect(parseClaudeLine(line({ type: 'control_request', request_id: 'r2', request: { subtype: 'hook_callback' } }))).toEqual({
      kind: 'unknown-request',
      requestId: 'r2'
    })
  })

  it('설정 요청의 답을 읽는다', () => {
    expect(
      parseClaudeLine(line({ type: 'control_response', response: { subtype: 'success', request_id: 'm1', response: { model: 'x' } } }))
    ).toEqual({ kind: 'control-response', requestId: 'm1', isOk: true, response: { model: 'x' }, error: '' })
  })

  it('JSON이 아니거나 모르는 줄은 버린다', () => {
    expect(parseClaudeLine('not json')).toEqual({ kind: 'ignore' })
    expect(parseClaudeLine(line({ type: 'rate_limit_event' }))).toEqual({ kind: 'ignore' })
    expect(parseClaudeLine(line({ type: 'system', subtype: 'hook_started' }))).toEqual({ kind: 'ignore' })
  })
})

describe('describeTool (허락 카드에 숨는 내용이 없게)', () => {
  it('명령·파일·검색어를 한 줄로 요약한다', () => {
    expect(describeTool('PowerShell', { command: 'Get-Date' })).toEqual({ summary: 'Get-Date', detail: 'Get-Date', isDetailImportant: false })
    expect(describeTool('Write', { file_path: 'C:\\a.txt', content: 'hi' })).toEqual({ summary: 'C:\\a.txt', detail: 'hi', isDetailImportant: false })
    expect(describeTool('Grep', { pattern: 'login' }).summary).toBe('login')
  })

  it('여러 줄 명령은 줄 수를 알리고 자세한 내용을 펼쳐 보이게 한다', () => {
    const described = describeTool('PowerShell', { command: 'echo ok\nRemove-Item -Recurse C:\\data' })
    expect(described.summary).toBe('echo ok (+1줄 더)')
    expect(described.detail).toContain('Remove-Item -Recurse C:\\data')
    expect(described.isDetailImportant).toBe(true)
  })

  it('요약에 없는 다른 설정(위험할 수 있는 값)도 모두 보여 준다', () => {
    const described = describeTool('Bash', { command: 'ls', description: '목록', dangerouslyDisableSandbox: true, run_in_background: true })
    expect(described.detail).toContain('[다른 설정]')
    expect(described.detail).toContain('dangerouslyDisableSandbox: true')
    expect(described.detail).toContain('run_in_background: true')
    expect(described.isDetailImportant).toBe(true)
    expect(describeTool('Mystery', { a: 1 })).toEqual({ summary: 'Mystery', detail: '[다른 설정]\na: 1', isDetailImportant: true })
  })

  it('너무 길어 잘리면 경고를 붙인다', () => {
    const described = describeTool('PowerShell', { command: `echo ${'x'.repeat(30_000)}` })
    expect(described.detail).toContain(TRUNCATED_WARNING)
    expect(described.isDetailImportant).toBe(true)
  })
})

describe('sessionOnlySuggestions ("이번 대화 동안 허락"이 설정 파일을 바꾸지 않게)', () => {
  it('저장 위치를 항상 이번 대화(session)로 바꾸고, 모르는 종류는 버린다', () => {
    const fromClaude = [
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' },
      { type: 'setMode', mode: 'acceptEdits', destination: 'userSettings' },
      { type: 'removeRules', rules: [], destination: 'projectSettings' },
      'nonsense'
    ]
    expect(sessionOnlySuggestions(fromClaude)).toEqual([
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'session' },
      { type: 'setMode', mode: 'acceptEdits', destination: 'session' }
    ])
  })

  it('허용 모드 목록을 주면(지휘 채팅) 그 밖의 모드로 바꾸는 제안은 버린다. 목록이 없으면 그대로', () => {
    const fromClaude = [
      { type: 'setMode', mode: 'bypassPermissions', destination: 'session' },
      { type: 'setMode', mode: 'auto', destination: 'session' },
      { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
      { type: 'addDirectories', directories: ['C:/x'], destination: 'session' }
    ]
    expect(sessionOnlySuggestions(fromClaude, ORCHESTRATOR_SESSION_MODES)).toEqual([
      { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
      { type: 'addDirectories', directories: ['C:/x'], destination: 'session' }
    ])
    expect(sessionOnlySuggestions(fromClaude)).toHaveLength(4)
  })
})

describe('control_cancel_request', () => {
  it('Claude가 거둬들인 요청을 알아본다', () => {
    expect(parseClaudeLine(line({ type: 'control_cancel_request', request_id: 'p1' }))).toEqual({ kind: 'cancel-request', requestId: 'p1' })
  })
})

describe('보내는 줄', () => {
  it('사용자 글·허락·거절·모르는 요청 거절을 한 줄 JSON으로 만든다', () => {
    expect(JSON.parse(userMessageLine('안녕'))).toEqual({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '안녕' }] } })
    expect(JSON.parse(allowLine('r1', { a: 1 }, [{ type: 'setMode' }]))).toEqual({
      type: 'control_response',
      response: { subtype: 'success', request_id: 'r1', response: { behavior: 'allow', updatedInput: { a: 1 }, updatedPermissions: [{ type: 'setMode' }] } }
    })
    expect(JSON.parse(allowLine('r1', null)).response.response).toEqual({ behavior: 'allow', updatedInput: {} })
    expect(JSON.parse(denyLine('r1', 'no')).response.response).toEqual({ behavior: 'deny', message: 'no' })
    expect(JSON.parse(unsupportedLine('r2')).response.subtype).toBe('error')
    expect(userMessageLine('x').endsWith('\n')).toBe(true)
  })
})
