// 메인이 보낸 확인 질문(일꾼 허용·명령 실행·일꾼 수 늘리기·이어받기)의 모양을 검사한다. 모양이 틀리면 막대를 띄우지 않는다.
// 필요한 칸만 골라 새 객체로 만든다. (모르는 칸은 버린다)
import type { ApprovalPrompt, CommandApprovalPrompt, LimitApprovalPrompt, RelayApprovalPrompt, ShellKind, WorkerApprovalPrompt } from '../../../shared/ipc'
import { AGENT_KINDS } from '../../../shared/settings'

const SHELLS: readonly ShellKind[] = ['powershell', 'cmd', 'gitbash', 'zsh']
/** 일꾼 수 늘리기 확인으로 받을 수 있는 한도 (기본 5명보다 많고 10명까지) */
const LIMIT_RAISE_MIN = 6
const LIMIT_MAX = 10
/** mterm exec 의 최대 실행 시간(초) */
const EXEC_MAX_SECONDS = 600

const isText = (value: unknown): value is string => typeof value === 'string'
const isFilled = (value: unknown): value is string => isText(value) && value.length > 0
const isCount = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= LIMIT_MAX

/** mterm exec 칸: { timeoutSeconds: 1~600 정수 } 만 (없으면 undefined, 틀리면 null) */
function parseExec(value: unknown): { timeoutSeconds: number } | undefined | null {
  if (value === undefined) return undefined
  if (typeof value !== 'object' || value === null) return null
  const seconds = (value as Record<string, unknown>).timeoutSeconds
  const isValid = typeof seconds === 'number' && Number.isInteger(seconds) && seconds >= 1 && seconds <= EXEC_MAX_SECONDS
  return isValid ? { timeoutSeconds: seconds } : null
}

function parseCommand(raw: Record<string, unknown>): CommandApprovalPrompt | null {
  const { requestId, projectName, command, cwd, shell, why, restartOf, concern } = raw
  const exec = parseExec(raw.exec)
  if (exec === null || (exec && restartOf !== undefined)) return null
  if (!isFilled(requestId) || !isText(projectName) || !isFilled(command) || !isFilled(cwd) || !isText(why)) return null
  if (!SHELLS.includes(shell as ShellKind)) return null
  if (restartOf !== undefined && !isFilled(restartOf)) return null
  if (concern !== undefined && !isFilled(concern)) return null
  return {
    kind: 'command',
    requestId,
    projectName,
    command,
    cwd,
    shell: shell as ShellKind,
    why,
    ...(restartOf !== undefined ? { restartOf } : {}),
    ...(exec ? { exec } : {}),
    ...(concern !== undefined ? { concern } : {})
  }
}

function parseLimit(raw: Record<string, unknown>): LimitApprovalPrompt | null {
  const { requestId, projectName, max, current, why } = raw
  if (!isFilled(requestId) || !isText(projectName) || !isText(why)) return null
  if (!isCount(max, LIMIT_RAISE_MIN) || !isCount(current, 1)) return null
  return { kind: 'limit', requestId, projectName, max, current, why }
}

function parseRelay(raw: Record<string, unknown>): RelayApprovalPrompt | null {
  const { requestId, projectName, taskId, taskTitle } = raw
  const from = AGENT_KINDS.find((kind) => kind === raw.from)
  const to = AGENT_KINDS.find((kind) => kind === raw.to)
  if (!isFilled(requestId) || !isText(projectName) || !isFilled(taskId) || !isText(taskTitle) || !from || !to) return null
  return { kind: 'relay', requestId, projectName, taskId, taskTitle, from, to }
}

function parseWorker(raw: Record<string, unknown>): WorkerApprovalPrompt | null {
  const { requestId, projectName, taskId, taskTitle, agent, model, tabTitle, gitRisks } = raw
  if (!isFilled(requestId) || !isText(projectName) || !isText(taskId) || !isText(taskTitle)) return null
  const agentKind = AGENT_KINDS.find((kind) => kind === agent)
  if (!agentKind) return null
  if (model !== undefined && !isFilled(model)) return null
  if (tabTitle !== undefined && !isText(tabTitle)) return null
  if (gitRisks !== undefined && !(Array.isArray(gitRisks) && gitRisks.every(isText))) return null
  return {
    kind: 'worker',
    requestId,
    projectName,
    taskId,
    taskTitle,
    agent: agentKind,
    ...(model !== undefined ? { model } : {}),
    ...(tabTitle !== undefined ? { tabTitle } : {}),
    ...(gitRisks !== undefined ? { gitRisks: [...gitRisks] } : {})
  }
}

export function parseApprovalPrompt(raw: unknown): ApprovalPrompt | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  if (record.kind === 'command') return parseCommand(record)
  if (record.kind === 'worker') return parseWorker(record)
  if (record.kind === 'limit') return parseLimit(record)
  if (record.kind === 'relay') return parseRelay(record)
  return null
}
