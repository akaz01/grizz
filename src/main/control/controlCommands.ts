// `mterm` 명령 각각이 하는 일. 읽기 전용 명령은 여기서 바로 답하고,
// 지휘 명령(일꾼 띄우기·보고 등)은 지휘 담당(Orchestrator)에게 넘긴다.
import {
  COMMANDS_BY_ROLE,
  HOOK_CHECK_COMMAND,
  type ControlArgs,
  type ControlCommand,
  type ControlResponse
} from '../../shared/control'
import type { WorkspaceState } from '../../shared/workspace'
import type { ControlGrant } from './controlTokens'

/** 지휘 명령을 처리하는 쪽 (src/main/orchestration/orchestrator.ts) */
export interface OrchestrationApi {
  /** caller: 부른 쪽이 끊기면 알려 주는 신호 (알 수 없는 통로면 없다) */
  handle(command: ControlCommand, args: ControlArgs, grant: ControlGrant, caller?: AbortSignal): Promise<ControlResponse>
  /** 지휘자·일꾼 탭이면 status에 붙일 지휘 상황 */
  describe(grant: ControlGrant): object | null
  /** 역할에 맞는 사용법 (보통 탭이면 null) */
  guide(grant: ControlGrant): string | null
}

export interface ControlContext {
  workspace: WorkspaceState
  /** 셸이 돌고 있는 탭 번호들 */
  runningTabIds: ReadonlySet<string>
  appVersion: string
  orchestration: OrchestrationApi | null
  /** 터미널로 보는 Claude 지휘자의 hook이 묻는 것: 묻지 않고 실행해도 되는지 (scriptApproval.ts) */
  checkHook?(grant: ControlGrant, args: ControlArgs, caller?: AbortSignal): Promise<ControlResponse>
}

export const CONTROL_GUIDE = [
  'Grizz control (mterm) - read-only commands for normal tabs.',
  'You are running inside a Grizz tab. Commands print one line of ASCII JSON: {"ok":true,"data":...} or {"ok":false,"error":"..."}.',
  'Non-ASCII text is escaped as \\uXXXX; decode it before showing it to the user.',
  '',
  '  mterm ping     check the connection; returns app version and your tab id',
  '  mterm status   your project (name, path) and its tabs (id, title, kind, isRunning, isMe)',
  '  mterm guide    this text',
  '',
  'Exit codes: 0 ok, 1 refused by Grizz, 2 not inside a Grizz tab or Grizz not reachable.'
].join('\n')

function statusOf(grant: ControlGrant, context: ControlContext): ControlResponse {
  const { workspace, runningTabIds } = context
  const me = workspace.tabs.find((tab) => tab.id === grant.tabId)
  const project = me && workspace.projects.find((candidate) => candidate.id === me.projectId)
  if (!me || !project) return { ok: false, error: 'your tab no longer exists' }
  const tabs = workspace.tabs
    .filter((tab) => tab.projectId === project.id)
    .map((tab) => ({
      id: tab.id,
      title: tab.title,
      kind: tab.kind,
      ...(tab.role ? { role: tab.role } : {}),
      isRunning: runningTabIds.has(tab.id),
      isMe: tab.id === me.id
    }))
  const run = context.orchestration?.describe(grant) ?? null
  return {
    ok: true,
    data: { project: { name: project.name, path: project.path }, me: me.id, role: grant.role, tabs, ...(run ? { run } : {}) }
  }
}

export async function runControlCommand(
  command: ControlCommand,
  args: ControlArgs,
  grant: ControlGrant,
  context: ControlContext,
  caller?: AbortSignal
): Promise<ControlResponse> {
  if (!COMMANDS_BY_ROLE[grant.role].includes(command)) {
    return { ok: false, error: `"${command}" is not allowed in a ${grant.role} tab` }
  }
  switch (command) {
    case 'ping':
      return { ok: true, data: { app: 'grizz', version: context.appVersion, tabId: grant.tabId, role: grant.role } }
    case 'status':
      return statusOf(grant, context)
    case 'guide':
      return { ok: true, data: { text: context.orchestration?.guide(grant) ?? CONTROL_GUIDE } }
    case HOOK_CHECK_COMMAND:
      return context.checkHook?.(grant, args, caller) ?? { ok: false, error: 'hook check is not available' }
    default:
      if (!context.orchestration) return { ok: false, error: 'orchestration is not available' }
      return context.orchestration.handle(command, args, grant, caller)
  }
}
