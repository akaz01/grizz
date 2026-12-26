// 맥에서 터미널로 보는 Claude 지휘자·일꾼에게 거는 PreToolUse hook 실행 파일. (Windows는 PowerShell 스크립트: orchestratorHook.ts의 hookScript)
// 인자: 역할(orchestrator·worker), 자동 수락(ask·auto·all). 표준 입력의 JSON을 읽어 판정을 표준 출력에 쓴다.
// 지휘자: 엄격한 모양의 mterm 명령만 통과(allow), 나머지는 묻기(ask). 판정하다 오류가 나도 묻고, 출력하지 못하면 종료 코드 2로 막는다.
// 일꾼: 같은 모양의 mterm 명령만 통과시키고, 나머지에는 아무것도 출력하지 않는다. (평소처럼 Claude가 묻는다)
import { AUTO_REASON, ASK_REASON, ALLOW_REASON, type HookRole } from '../main/orchestration/hookReasons'
import { isAutoAcceptMode } from '../shared/autoAccept'
import { clientTimeoutMs, CONTROL_ENV_PIPE, CONTROL_ENV_TOKEN, HOOK_CHECK_COMMAND, isControlPipe } from '../shared/control'
import { CLAUDE_SHELL_TOOLS, isControlCommandLine } from '../shared/controlCommandLine'
import { readStdin } from './hookInput'
import { sendToPipe } from './pipeClient'

const EXIT_BLOCK = 2
const PARENT_CHECK_MS = 500

/**
 * 이 프로그램은 sh의 자식이라, Claude가 물음을 거두며 sh만 끄면 혼자 남아 앱의 통로를 붙잡는다.
 * 부모가 바뀌면 스스로 끝낸다: 앱이 끊긴 것을 알고 확인 막대를 거둔다.
 */
const parent = process.ppid
setInterval(() => {
  if (process.ppid !== parent) process.exit(EXIT_BLOCK)
}, PARENT_CHECK_MS).unref()

const output = (decision: 'allow' | 'ask', reason: string): string =>
  JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } })

interface ToolCall {
  tool_name?: unknown
  tool_input?: { command?: unknown }
}

/** 자동 수락: 앱에 물어 앱의 답을 그대로 낸다. (규칙은 앱에만 둔다) */
async function askApp(input: string): Promise<string> {
  const { [CONTROL_ENV_PIPE]: pipe, [CONTROL_ENV_TOKEN]: token } = process.env
  if (!pipe || !token || !isControlPipe(pipe)) throw new Error('not inside a Grizz tab')
  const line = JSON.stringify({ token, command: HOOK_CHECK_COMMAND, args: { input } })
  const answer = await sendToPipe(pipe, line, clientTimeoutMs(HOOK_CHECK_COMMAND, {}))
  if (!answer.ok || typeof answer.data !== 'string' || !answer.data.includes('permissionDecision')) throw new Error('no answer')
  return answer.data
}

async function decide(role: HookRole, mode: unknown): Promise<string> {
  const isWorker = role === 'worker'
  const otherwise = isWorker ? '' : output('ask', ASK_REASON)
  try {
    const input = await readStdin()
    const call = JSON.parse(input) as ToolCall
    const isShell = typeof call.tool_name === 'string' && CLAUDE_SHELL_TOOLS.includes(call.tool_name)
    if (isShell && isControlCommandLine(call.tool_input?.command)) return output('allow', ALLOW_REASON)
    if (isWorker || !isAutoAcceptMode(mode)) return otherwise
    if (mode === 'all') return output('allow', AUTO_REASON)
    return mode === 'auto' ? await askApp(input) : otherwise
  } catch {
    return otherwise
  }
}

const [role, mode] = process.argv.slice(2)
// 모르는 역할이면 더 엄격한 쪽으로
decide(role === 'worker' ? 'worker' : 'orchestrator', mode)
  .then((text) => {
    process.stdout.on('error', () => process.exit(EXIT_BLOCK))
    process.stdout.write(text, (error) => process.exit(error ? EXIT_BLOCK : 0))
  })
  .catch(() => process.exit(EXIT_BLOCK))
