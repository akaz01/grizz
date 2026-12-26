// 자동 수락으로 넘기려던 명령이 바뀐 스크립트를 실행하면 확인 막대로 묻는다. 터미널로 보는 Claude 지휘자의 hook에도 여기서 답한다.
// 두 곳에서 쓴다: `mterm exec`·보조 터미널(Codex 지휘자의 명령은 모두 여기로 온다), 터미널로 보는 Claude 지휘자의 hook.
import { randomUUID } from 'node:crypto'
import { win32 } from 'node:path'
import { toAsciiJson, type ControlArgs, type ControlResponse } from '../../shared/control'
import type { TerminalTab, WorkspaceState } from '../../shared/workspace'
import type { ControlGrant } from '../control/controlTokens'
import { acceptsTool, shellCommandOf } from './acceptRules'
import type { ApprovalOutcome, ApprovalRequest } from './approvalQueue'
import { ASK_REASON, AUTO_REASON, OUTSIDE_REASON, SECRET_REASON } from './orchestratorHook'
import type { ScriptGuard } from './scriptGuard'
import { showsSecrets } from './secretView'
import type { ApprovalPrompter } from './tabBridge'

type CommandRequest = Extract<ApprovalRequest, { kind: 'command' }>

export interface ScriptApprovalDeps {
  scripts: Pick<ScriptGuard, 'check' | 'allow'>
  prompter: ApprovalPrompter
  workspace(): WorkspaceState
}

const DENIED = 'The user denied this command in Grizz.'

/** hook이 그대로 내보낼 글. hook은 ASCII만 쓰므로 한글은 \uXXXX로 바꿔 둔다 */
const hookAnswer = (decision: 'allow' | 'ask' | 'deny', reason: string): ControlResponse => ({
  ok: true,
  data: toAsciiJson({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } })
})

/** hook이 Claude에게서 받은 글 그대로 (JSON) */
function parseHookInput(text: unknown): { tool: string; input: unknown; cwd: string } | null {
  try {
    const raw = JSON.parse(String(text)) as Record<string, unknown> | null
    if (typeof raw?.tool_name !== 'string' || typeof raw.cwd !== 'string') return null
    return { tool: raw.tool_name, input: raw.tool_input, cwd: raw.cwd }
  } catch {
    return null
  }
}

export class ScriptApproval {
  constructor(private readonly deps: ScriptApprovalDeps) {}

  /** 바뀐 스크립트를 실행하지 않으면 null, 실행하면 사용자의 답 */
  async confirm(runId: string, request: CommandRequest, projectPath: string, group: string = runId): Promise<{ outcome: ApprovalOutcome; reason: string } | null> {
    const { scripts, prompter } = this.deps
    const concern = await scripts.check(runId, { command: request.command, shell: request.shell, projectPath, folder: request.cwd })
    if (!concern) return null
    const answer = await prompter.ask({ ...request, concern: concern.reason }, group)
    if (answer !== 'approved-always') return { outcome: answer, reason: concern.reason }
    await scripts.allow(runId, concern.keys)
    return { outcome: 'approved', reason: concern.reason }
  }

  /**
   * hook의 물음에 답한다. args.mode: 그 Claude를 켤 때의 값. 모두 자동 수락이면 프로젝트 밖의 일만 Claude의 허락 창이 묻는다.
   * 자동 수락이면 아는 명령이 아닐 때 Claude의 허락 창이 묻고, 바뀐 스크립트를 실행하면 앱의 막대가 묻는다. 막대에서 답하지 않았으면(시간이 지났거나 창이 없으면) Claude의 허락 창이 까닭과 함께 다시 묻는다.
   * 답은 "그 명령을 실행해도 되는지"뿐이고 여기서 실행하지 않으므로, 다른 프로그램이 흉내 내 물어도 달라지는 것이 없다.
   */
  async answerHook(grant: ControlGrant, args: ControlArgs, caller?: AbortSignal): Promise<ControlResponse> {
    const { tab, project } = this.find(grant)
    const hook = parseHookInput(args.input)
    if (!tab?.runId || !project || !hook || !win32.isAbsolute(hook.cwd)) return { ok: false, error: 'malformed hook check' }
    const { tool, input, cwd } = hook
    if (args.mode === 'all') return acceptsTool('all', tool, input, project.path, cwd) ? hookAnswer('allow', AUTO_REASON) : hookAnswer('ask', OUTSIDE_REASON)
    const shell = shellCommandOf(tool, input)
    // 셸이 프로젝트 밖에 있으면 acceptsTool이 무엇이든 묻게 한다
    if (!shell || !acceptsTool('auto', tool, input, project.path, cwd)) return hookAnswer('ask', ASK_REASON)
    if (await showsSecrets(shell.command, shell.shell, [cwd], project.path)) return hookAnswer('ask', SECRET_REASON)
    // Claude가 물음을 거두면(멈추기 등) 막대도 거둔다
    const group = `hook-${randomUUID()}`
    const withdraw = (): void => this.deps.prompter.cancelGroup(group)
    caller?.addEventListener('abort', withdraw, { once: true })
    try {
      const request: CommandRequest = { kind: 'command', projectName: project.name, ...shell, cwd, why: '' }
      const answered = await this.confirm(tab.runId, request, project.path, group)
      if (!answered || answered.outcome === 'approved') return hookAnswer('allow', AUTO_REASON)
      return answered.outcome === 'declined' ? hookAnswer('deny', DENIED) : hookAnswer('ask', `Grizz: ${answered.reason}`)
    } finally {
      caller?.removeEventListener('abort', withdraw)
    }
  }

  private find(grant: ControlGrant): { tab?: TerminalTab; project?: WorkspaceState['projects'][number] } {
    const { tabs, projects } = this.deps.workspace()
    const tab = tabs.find((candidate) => candidate.id === grant.tabId && candidate.role === 'orchestrator')
    return { tab, project: projects.find((candidate) => candidate.id === tab?.projectId) }
  }
}
