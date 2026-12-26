// 바뀐 스크립트를 실행하는 명령을 확인 막대로 묻고, 답을 hook의 출력으로 바꾸는지
import { describe, expect, it } from 'vitest'
import { ApprovalQueue, type ApprovalAnswer, type ApprovalRequest } from '../../src/main/orchestration/approvalQueue'
import { ScriptApproval } from '../../src/main/orchestration/scriptApproval'
import { parseControlRequest } from '../../src/main/control/controlProtocol'
import { isControlCommandLine } from '../../src/shared/controlCommandLine'
import { COMMANDS_BY_ROLE, HOOK_CHECK_COMMAND } from '../../src/shared/control'
import { parseApprovalPrompt } from '../../src/renderer/src/state/approvalPrompt'
import type { ApprovalPrompt } from '../../src/shared/ipc'
import type { WorkspaceState } from '../../src/shared/workspace'
import { fullPath } from './hostShell'

const PROJECT = fullPath('no-such-shop')
const workspace: WorkspaceState = {
  version: 1,
  projects: [{ id: 'p1', name: 'shop', path: PROJECT }],
  tabs: [{ id: 't-orch', projectId: 'p1', title: '지휘', kind: 'claude', role: 'orchestrator', runId: 'r-0000abcd', autoAccept: 'auto' }],
  activeProjectId: 'p1',
  activeTabIds: {}
}
const grant = { tabId: 't-orch', role: 'orchestrator', runId: 'r-0000abcd' } as const

const inputOf = (command: string, cwd = fullPath('no-such-shop', 'web'), tool = 'Bash'): { input: string } => ({ input: JSON.stringify({ tool_name: tool, tool_input: { command }, cwd }) })

function setup(answer: ApprovalAnswer | Promise<ApprovalAnswer> = 'approved') {
  const asked: { request: ApprovalRequest; group?: string }[] = []
  const allowed: string[] = []
  const cancelled: string[] = []
  const folders: (string | undefined)[] = []
  const approval = new ScriptApproval({
    scripts: {
      check: async (_runId, { command, folder }) => {
        folders.push(folder)
        return command.includes('gen.js') ? { reason: '바뀐 스크립트예요: gen.js', keys: ['file:gen.js'] } : null
      },
      allow: async (_runId, keys) => void allowed.push(...keys)
    },
    prompter: {
      ask: async (request, group) => {
        asked.push({ request, group })
        return answer
      },
      cancelGroup: (group) => void cancelled.push(group)
    },
    workspace: () => workspace
  })
  const hook = async (command: string, cwd?: string): Promise<[string, string]> => {
    const response = await approval.answerHook(grant, inputOf(command, cwd))
    const output = JSON.parse(response.ok ? (response.data as string) : '{}').hookSpecificOutput
    return [output?.permissionDecision, output?.permissionDecisionReason]
  }
  return { approval, asked, allowed, cancelled, folders, hook }
}

describe('hook의 물음', () => {
  it('바뀌지 않았으면 막대를 띄우지 않고 통과시킨다. Claude가 있는 폴더를 기준으로 본다', async () => {
    const { hook, asked, folders } = setup()
    expect((await hook('npm test'))[0]).toBe('allow')
    expect((await hook('git push'))[0]).toBe('ask')
    expect((await hook('npm test', fullPath('other')))[0]).toBe('ask')
    expect(asked).toEqual([])
    expect(folders).toEqual([fullPath('no-such-shop', 'web')])
  })

  it.each([
    ['approved', 'allow', []],
    ['approved-always', 'allow', ['file:gen.js']],
    ['declined', 'deny', []],
    ['timeout', 'ask', []],
    ['unavailable', 'ask', []]
  ] as const)('막대의 답 %s → %s', async (answer, decision, keys) => {
    const { hook, asked, allowed } = setup(answer)
    const [given, reason] = await hook('node gen.js')
    expect([given, allowed]).toEqual([decision, keys])
    expect(asked[0].request).toMatchObject({ kind: 'command', command: 'node gen.js', projectName: 'shop', concern: '바뀐 스크립트예요: gen.js' })
    if (decision === 'ask') expect(reason).toContain('바뀐 스크립트예요: gen.js')
  })

  it('hook에 주는 글은 ASCII뿐이고, 부른 쪽이 끊기면 막대를 거둔다', async () => {
    const caller = new AbortController()
    let finish: (answer: ApprovalAnswer) => void = () => {}
    const { approval, asked, cancelled } = setup(new Promise((resolve) => (finish = resolve)))
    const waiting = approval.answerHook(grant, inputOf('node gen.js'), caller.signal)
    await new Promise((resolve) => setTimeout(resolve))
    caller.abort()
    expect(cancelled).toEqual([asked[0].group])
    finish('cancelled')
    const response = await waiting
    expect(response.ok && response.data).toMatch(/^[\x20-\x7e]+$/)
  })

  it('모양이 틀리거나 지휘자가 아니면 답하지 않는다', async () => {
    const { approval } = setup()
    expect((await approval.answerHook({ tabId: 'other', role: 'orchestrator' }, inputOf('git status'))).ok).toBe(false)
    for (const args of [{}, { input: '{' }, { input: 'null' }, inputOf('git status', 'web')]) expect((await approval.answerHook(grant, args)).ok).toBe(false)
  })

  it('지휘자의 토큰으로만 부를 수 있고, AI가 묻지 않고 부를 수 있는 mterm 명령은 아니다', () => {
    expect(isControlCommandLine(`mterm ${HOOK_CHECK_COMMAND}`)).toBe(false)
    expect(parseControlRequest(JSON.stringify({ token: 'a'.repeat(64), command: HOOK_CHECK_COMMAND, args: {} })).ok).toBe(true)
    expect([COMMANDS_BY_ROLE.tab, COMMANDS_BY_ROLE.worker].some((commands) => commands.includes(HOOK_CHECK_COMMAND))).toBe(false)
  })
})

it('"이 대화 동안 허용"은 까닭이 있는 명령에만 통한다', async () => {
  const shown: ApprovalPrompt[] = []
  let count = 0
  const queue = new ApprovalQueue({ show: (prompt) => shown.push(prompt) > 0, withdraw: () => {}, newId: () => `q${++count}`, answerTimeoutMs: 1000, queueTimeoutMs: 1000 })
  const request: ApprovalRequest = { kind: 'command', projectName: 'shop', command: 'node gen.js', cwd: 'C:\\shop', shell: 'gitbash', why: '' }
  const plain = queue.ask(request)
  queue.answer('q1', 'always')
  const changed = queue.ask({ ...request, concern: '바뀐 스크립트' })
  queue.answer('q2', 'always')
  expect([await plain, await changed]).toEqual(['approved', 'approved-always'])
  expect(shown.map(parseApprovalPrompt)).toEqual(shown)
  expect(parseApprovalPrompt({ ...shown[1], concern: 1 })).toBeNull()
})
