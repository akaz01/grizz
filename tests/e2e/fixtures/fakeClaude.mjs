// 자동 테스트용 가짜 Claude: 진짜 Claude Code의 대화 방식(stream-json)을 흉내 낸다. (구독 사용량을 쓰지 않게)
// 받은 글에 따라: 그대로 되돌려 주기 / mterm 통로 확인 / 허락 요청 / 모델·사용법·이어가기 확인
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
const valueOf = (flag) => {
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] : undefined
}
const resumed = valueOf('--resume')
const sessionId = resumed ?? randomUUID()
const systemPrompt = valueOf('--append-system-prompt') ?? ''
let model = valueOf('--model') ?? 'default'
let pendingPermission = null

const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`)
const textMessage = (text) => send({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text }] } })
const done = () => send({ type: 'result', subtype: 'success', is_error: false })

/** 글자 조각으로 흘려보낸 뒤 완성된 글을 보낸다. (진짜 Claude처럼) */
function reply(text) {
  const half = Math.ceil(text.length / 2)
  for (const part of [text.slice(0, half), text.slice(half)]) {
    send({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: part } } })
  }
  textMessage(text)
  done()
}

function mterm(command) {
  const [shell, args] = process.platform === 'win32' ? ['cmd.exe', ['/d', '/c']] : ['/bin/sh', ['-c']]
  const out = execFileSync(shell, [...args, `mterm ${command}`], { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  return JSON.parse(out.trim().split(/\r?\n/).at(-1)).data
}

/** 작업 하나를 일꾼에게 맡기고 답을 마친다. (소식은 앱이 알려 준다) */
function delegate() {
  const { folder } = mterm('status').run
  writeFileSync(`${folder}/T1.md`, '# T1')
  mterm(`task-add --id T1 --title wakeup --brief-file ${folder}/T1.md --readonly`)
  mterm('worker-start --task T1')
  return reply('맡겼어요')
}

/** 앱이 깨운 글에 적힌 명령으로 소식을 읽는다. */
function readNews(text) {
  const { events } = mterm(/mterm (wait --since \d+ --timeout 1)$/.exec(text)[1])
  return reply(`소식:${events.map((event) => `${event.taskId} ${event.type}`).join(',')}`)
}

function mtermRole() {
  try {
    return mterm('ping').role
  } catch (error) {
    return `error ${error.message.slice(0, 80)}`
  }
}

function askPermission(tool, input) {
  send({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 'toolu_fake', name: tool, input }] } })
  pendingPermission = `perm-${randomUUID()}`
  send({
    type: 'control_request',
    request_id: pendingPermission,
    request: {
      subtype: 'can_use_tool',
      tool_name: tool,
      input,
      // 진짜 Claude처럼 설정 파일(localSettings)에 저장하자고 제안한다. 앱은 이번 대화(session)로 바꿔 돌려보내야 한다.
      permission_suggestions: [{ type: 'addRules', rules: [{ toolName: tool }], behavior: 'allow', destination: 'localSettings' }]
    }
  })
}

/** 명령을 앱에 청한다 (mterm exec: Codex 지휘자가 명령을 실행하는 길) */
function runByApp(command) {
  const { folder } = mterm('status').run
  writeFileSync(`${folder}/c1.cmd.txt`, command)
  return reply(`결과:${mterm(`exec --cmd-file ${folder}/c1.cmd.txt`).output}`)
}

function handleUser(text) {
  send({ type: 'system', subtype: 'init', session_id: sessionId, model: `fake-${model}` })
  if (text.includes('허락 시험')) {
    // "긴 경로": 프로젝트 밖의 긴 전체 경로 (허락 카드의 글이 잘리지 않는지 본다)
    const isLong = text.includes('긴 경로')
    const input = { file_path: isLong ? 'C:\\Users\\someone\\AppData\\Local\\Temp\\a-very-long-folder-name\\another-long-folder\\settings-notes.txt' : 'hello.txt', content: 'hi' }
    return askPermission('Write', input)
  }
  // "명령 시험: node a.js" → 그 명령을 실행해도 되는지 앱에 묻는다
  if (text.startsWith('명령 시험: ')) return askPermission('Bash', { command: text.slice('명령 시험: '.length) })
  if (text.startsWith('실행 시험: ')) return runByApp(text.slice('실행 시험: '.length))
  if (text.includes('정리 시험')) {
    const results = [false, true, false]
    results.forEach((isError, index) => {
      const id = `toolu_did_${index}`
      send({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: `file${index}.ts` } }] } })
      send({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'ok' }] } })
    })
    return reply(
      '## 배송비\n\n5만원이 넘으면 배송비가 **무료**예요.\n\n1. 계산 고치기\n2. 시험 더하기\n\n고친 곳은 `shipping.ts` 예요.\n\n```\nnpm test\n```\n\n| 곳 | 값 |\n|---|---|\n| 서울 | 0원 |'
    )
  }
  if (text.startsWith('[News from Grizz]')) return readNews(text)
  if (text.includes('맡기기 시험')) return delegate()
  if (text.includes('환경 확인')) return reply(`역할:${mtermRole()}`)
  if (text.includes('사용법 확인')) return reply(`사용법:${systemPrompt.includes('ORCHESTRATOR') ? '있음' : '없음'}`)
  if (text.includes('모델 확인')) return reply(`model:${model}`)
  if (text.includes('이어가기 확인')) return reply(`resume:${resumed ?? 'none'}`)
  return reply(`받았어요: ${text}`)
}

function handleControl(message) {
  const { request_id: requestId, request } = message
  const answer = (response) => send({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } })
  if (request.subtype === 'set_model') {
    model = request.model ?? 'default'
    return answer({ model: `fake-${model}` })
  }
  return answer({})
}

function handlePermissionAnswer(message) {
  const response = message.response
  if (!pendingPermission || response.request_id !== pendingPermission) return
  pendingPermission = null
  const isAllowed = response.response?.behavior === 'allow'
  const scopes = (response.response?.updatedPermissions ?? []).map((rule) => rule.destination).join(',')
  send({
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_fake', is_error: !isAllowed, content: isAllowed ? 'File created' : 'denied' }] }
  })
  textMessage(isAllowed ? `허락됨: 파일을 만들었어요${scopes ? ` (범위:${scopes})` : ''}` : '거절됨: 만들지 않았어요')
  done()
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  if (message.type === 'control_request') return handleControl(message)
  if (message.type === 'control_response') return handlePermissionAnswer(message)
  if (message.type === 'user') {
    const text = (message.message?.content ?? []).map((part) => part.text ?? '').join('')
    handleUser(text)
  }
})
