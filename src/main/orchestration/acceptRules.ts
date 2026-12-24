// Orchestrator 탭의 자동 수락(tab.autoAccept)에 따라, 앱에 온 요청을 묻지 않고 수락할지 정한다. (명령 규칙: shared/autoAccept.ts)
// 일꾼이 스스로 묻는 것은 여기로 오지 않는다. (일꾼 탭의 AI가 그 탭에서 직접 묻는다)
import { realpathSync } from 'node:fs'
import { dirname, resolve, win32 } from 'node:path'
import { GUARDED_NAME, isPlainCommand, type AutoAcceptMode } from '../../shared/autoAccept'
import { CLAUDE_SHELL_FIELDS, CLAUDE_SHELL_TOOLS } from '../../shared/controlCommandLine'
import type { ApprovalRequest } from './approvalQueue'
import { t } from '../../shared/i18n'
import { AGENT_LABEL } from '../../shared/settings'

/** 프로젝트를 읽는 도구. 경로를 적지 않으면 프로젝트 폴더를 본다 */
const READ_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep', 'LS']
/** 검색어만 보내는 도구. (WebFetch는 주소에 읽은 내용을 실어 보낼 수 있어 묻는다) */
const SEARCH_TOOLS: readonly string[] = ['WebSearch']
/** 파일을 고치는 도구와, 그 파일 경로가 든 칸 */
const EDIT_TOOLS: readonly string[] = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']
/** 사용자의 답이나 결정이 있어야 하는 도구: 모두 자동 수락에서도 묻는다 */
const USER_TOOLS: readonly string[] = ['AskUserQuestion', 'ExitPlanMode']
/** 앱의 지휘 폴더: 지시문을 쓰는 runs만 (우편함 등은 묻는다) */
const APP_FOLDER = '.multiterm'
const APP_RUNS = 'runs'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** 링크를 따라간 실제 위치. 아직 없는 파일이면 있는 폴더까지만 따라간다. */
function realLocation(path: string): string {
  const missing: string[] = []
  for (let current = path; ; current = dirname(current)) {
    try {
      return win32.join(realpathSync.native(current), ...missing)
    } catch {
      if (dirname(current) === current) return path
      missing.unshift(win32.basename(current))
    }
  }
}

/** 프로젝트 폴더 안이고, 지키는 곳이 아닌 파일인지. (읽을 때는 프로젝트 폴더 자신도 된다) */
export function isPlainProjectFile(projectPath: string, file: unknown, isReading = false): boolean {
  if (typeof file !== 'string' || !file) return false
  const relative = win32.relative(realLocation(projectPath), realLocation(resolve(projectPath, file)))
  if (!relative) return isReading
  if (win32.isAbsolute(relative)) return false
  // Windows는 이름 끝의 점과 빈칸을 무시하고, 콜론 뒤는 같은 파일의 다른 흐름이다.
  const parts = relative.split(/[\\/]/).map((part) => part.replace(/:.*$/, '').replace(/[. ]+$/, ''))
  if (relative.split(/[\\/]/)[0] === '..' || parts.some((part) => GUARDED_NAME.test(part))) return false
  return parts[0].toLowerCase() !== APP_FOLDER || parts[1]?.toLowerCase() === APP_RUNS
}

/** 대화창 Orchestrator의 도구 요청을 묻지 않고 수락할지 (모르는 도구는 묻는다) */
export function acceptsTool(mode: AutoAcceptMode, toolName: string, input: unknown, projectPath: string): boolean {
  if (mode === 'ask' || USER_TOOLS.includes(toolName)) return false
  if (mode === 'all') return true
  const fields = isRecord(input) ? input : {}
  if (CLAUDE_SHELL_TOOLS.includes(toolName)) {
    return Object.keys(fields).every((key) => CLAUDE_SHELL_FIELDS.includes(key)) && isPlainCommand(fields.command, projectPath)
  }
  if (SEARCH_TOOLS.includes(toolName)) return true
  if (READ_TOOLS.includes(toolName)) {
    const target = fields.file_path ?? fields.path
    return (target === undefined && toolName !== 'Read') || isPlainProjectFile(projectPath, target, true)
  }
  return EDIT_TOOLS.includes(toolName) && isPlainProjectFile(projectPath, fields.file_path ?? fields.notebook_path)
}

/**
 * 확인 막대에 띄울 질문을 묻지 않고 수락할지. 자동 수락(auto)에서도 묻는 것:
 * 되돌리기 어려운 명령, 사용자가 열어 둔 탭 맡기기(지난 대화를 읽는다), 일꾼 수 늘리기(사용량이 는다), git에 명령을 실행하는 설정이 있는 프로젝트
 */
export function acceptsPrompt(mode: AutoAcceptMode, request: ApprovalRequest, projectPath: string): boolean {
  if (mode === 'ask') return false
  if (mode === 'all') return true
  switch (request.kind) {
    case 'command':
      return isPlainCommand(request.command, projectPath)
    case 'worker':
      return !request.tabTitle && !request.gitRisks?.length
    case 'relay':
      return true
    case 'limit':
      return false
  }
}

/** 묻지 않고 수락한 질문을 대화에 남길 한 줄 */
export function acceptedSummary(request: ApprovalRequest): string {
  switch (request.kind) {
    case 'command':
      return request.command
    case 'worker':
      return request.tabTitle ? t('탭 맡기기: {0} {1}', request.taskId, request.taskTitle) : t('일꾼 띄우기: {0} {1}', request.taskId, request.taskTitle)
    case 'relay':
      return t('{0} 이어받기: {1} → {2}', request.taskId, AGENT_LABEL[request.from], AGENT_LABEL[request.to])
    case 'limit':
      return t('일꾼 수 늘리기: {0}명', request.max)
  }
}
