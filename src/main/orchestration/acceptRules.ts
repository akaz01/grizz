// Orchestrator 탭의 자동 수락(tab.autoAccept)에 따라, 앱에 온 요청을 묻지 않고 수락할지 정한다. (명령 규칙: shared/autoAccept.ts)
// 일꾼이 스스로 묻는 것은 여기로 오지 않는다. (일꾼 탭의 AI가 그 탭에서 직접 묻는다)
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { GUARDED_NAME, isGuardedEdit, isPlainCommand, npxToolsOf, type AutoAcceptMode } from '../../shared/autoAccept'
import type { ShellKind } from '../../shared/ipc'
import { IS_MAC } from '../../shared/platform'
import { foldName, hostPath, nameForm, nearestRealPath, realPathOf, withoutTail } from '../hostPath'
import { commandLeavesProject, isInsideProject, toolLeavesProject } from './outsideProject'
import { areMacPlacesPlain } from './macPlaces'
import { PLAIN_GLOB } from '../../shared/plainCommand'
import { CLAUDE_SHELL_FIELDS, CLAUDE_SHELL_TOOLS } from '../../shared/controlCommandLine'
import type { ApprovalRequest } from './approvalQueue'
import { t } from '../../shared/i18n'
import { AGENT_LABEL } from '../../shared/settings'

interface FileTool {
  /** 파일이나 폴더의 경로가 든 칸 */
  path: string
  /** 그 밖에 있어도 되는 칸. 모르는 칸이 있으면 무엇을 건드릴지 알 수 없으니 묻는다 */
  others: readonly string[]
}
/** 프로젝트를 읽는 도구. 경로를 적지 않으면 프로젝트 폴더를 본다 (Read만 꼭 적어야 한다) */
const READ_TOOLS: Record<string, FileTool> = {
  Read: { path: 'file_path', others: ['offset', 'limit', 'pages', 'allow_large'] },
  Glob: { path: 'path', others: ['pattern'] },
  Grep: { path: 'path', others: ['pattern', 'glob', 'type', 'output_mode', '-A', '-B', '-C', '-n', '-i', '-o', 'context', 'head_limit', 'offset', 'multiline'] },
  LS: { path: 'path', others: ['ignore'] }
}
/** 검색어만 보내는 도구. (WebFetch는 주소에 읽은 내용을 실어 보낼 수 있어 묻는다) */
const SEARCH_TOOLS: readonly string[] = ['WebSearch']
/** 파일을 고치는 도구 */
const EDIT_TOOLS: Record<string, FileTool> = {
  Edit: { path: 'file_path', others: ['old_string', 'new_string', 'replace_all'] },
  MultiEdit: { path: 'file_path', others: ['edits'] },
  Write: { path: 'file_path', others: ['content'] },
  NotebookEdit: { path: 'notebook_path', others: ['new_source', 'cell_id', 'cell_type', 'edit_mode'] }
}
/** 사용자의 답이나 결정이 있어야 하는 도구: 모두 자동 수락에서도 묻는다 */
const USER_TOOLS: readonly string[] = ['AskUserQuestion', 'ExitPlanMode']
/** 앱의 지휘 폴더: 지시문을 쓰는 runs만 (우편함 등은 묻는다) */
const APP_FOLDER = '.multiterm'
const APP_RUNS = 'runs'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** 링크를 따라간 실제 위치. 아직 없는 파일이면 있는 폴더까지만 따라간다. 맥에서 끊어진 링크를 거치면 null */
const realLocation = (path: string): string | null => nearestRealPath(path, realPathOf) ?? (IS_MAC ? null : path)

/** 맥: 셸과 다른 도구가 옵션이나 다른 이름으로 읽을 수 있는 파일 이름 (-로 시작하거나 제어 글자가 든 것) */
const isTrickyName = (name: string): boolean => IS_MAC && /^-|\p{Cc}/u.test(name)

/** Claude의 Bash 도구가 쓰는 셸 */
const BASH_TOOL_SHELL: ShellKind = IS_MAC ? 'zsh' : 'gitbash'
/** 셸이 파일 이름을 어떻게 읽는지 확인하지 않은 조합(맥의 PowerShell)은 자동으로 수락하지 않는다 */
const isKnownShell = (shell: ShellKind): boolean => !IS_MAC || shell === 'zsh'
/** 따옴표 없는 별표가 든 옵션 */
const GLOB_OPTION = /\s--?[^\s"'*?]*[*?][^\s"']*/g
/** npx가 부르는 파일: npm은 Windows에 .cmd도 함께 만든다 */
const toolFiles = (name: string): string[] => (IS_MAC ? [name] : [name, `${name}.cmd`])

/** 프로젝트 폴더 안이고, 지키는 곳이 아닌 파일인지. (읽을 때는 프로젝트 폴더 자신도 된다) */
export function isPlainProjectFile(projectPath: string, file: unknown, isReading = false): boolean {
  if (typeof file !== 'string' || !file) return false
  // 네트워크 폴더(\\서버)는 있는지 보기만 해도 그 서버에 접속한다
  if (/^[\\/]{2}/.test(file) && !/^[\\/]{2}/.test(projectPath)) return false
  const [root, real] = [realLocation(projectPath), realLocation(resolve(projectPath, file))]
  if (root === null || real === null) return false
  const relative = hostPath.relative(root, real)
  if (!relative) return isReading
  if (hostPath.isAbsolute(relative)) return false
  // Windows는 이름 끝의 점과 빈칸을 무시하고, 콜론 뒤는 같은 파일의 다른 흐름이다.
  const parts = relative.split(/[\\/]/).map((part) => withoutTail((IS_MAC ? foldName(part) : part).replace(/:.*$/, '')))
  if (relative.split(/[\\/]/)[0] === '..' || parts.some((part) => GUARDED_NAME.test(part))) return false
  if (!isReading && (isGuardedEdit(parts) || relative.split('/').some(isTrickyName))) return false
  return parts[0].toLowerCase() !== APP_FOLDER || parts[1]?.toLowerCase() === APP_RUNS
}

/**
 * 이름을 찾는 무늬(Glob의 pattern)가 프로젝트 안의 보통 파일만 가리키는지.
 * 전체 경로·위 폴더·지키는 이름·점으로 시작하는 무늬(.e*)와, 글자를 고르는 묶음([.]env)은 묻는다.
 */
export function isPlainGlob(pattern: unknown): boolean {
  if (typeof pattern !== 'string' || /[:~[\]]|^[\\/]/.test(pattern)) return false
  const names = pattern.split(/[\\/{},]+/).filter(Boolean)
  return names.every((name) => name !== '..' && !GUARDED_NAME.test(name) && !/^\..*[*?]/.test(name) && !/(env|pem|key)$/i.test(name))
}

/** 아직 없는 경로가 글자로는 프로젝트 안인데 링크를 거쳐 밖으로 나가지 않는지. (글자부터 밖이면 찾을 글이다: 경로로는 규칙이 이미 받지 않는다) */
function staysInside(projectPath: string, path: string): boolean {
  const isWithin = (root: string, target: string): boolean => hostPath.relative(nameForm(root), nameForm(target)).split('/')[0] !== '..'
  const [root, real] = [realLocation(projectPath), realLocation(path)]
  if (root === null) return false
  if (![projectPath, root].some((folder) => isWithin(folder, path))) return true
  return real !== null && isWithin(root, real)
}

/** npx가 도구를 찾는 폴더: 맥에서는 npm처럼, 위로 올라가며 처음으로 package.json이나 node_modules가 있는 곳 (프로젝트 폴더까지만) */
function npxHome(folder: string, projectPath: string): string {
  if (!IS_MAC) return folder
  for (let at = folder; at !== projectPath; at = dirname(at)) if (at === dirname(at) || ['package.json', 'node_modules'].some((name) => existsSync(join(at, name)))) return at
  return projectPath
}

/** 묻지 않고 실행해도 되는 명령인지. folders는 셸이 있을 수 있는 폴더들. npx로 부르는 도구는 명령이 도는 폴더에 설치된 것만 (없으면 npx가 묻지 않고 내려받아 실행한다) */
export function acceptsCommand(command: unknown, projectPath: string, shell: ShellKind, folders: readonly string[] = [projectPath]): boolean {
  if (!isKnownShell(shell) || !isPlainCommand(command, projectPath, shell)) return false
  // 맞는 이름이 없는 별표 옵션(--include=*.ts)은 사라질 수 있다(nullglob): 없어도 되는 명령이어야 한다
  if (IS_MAC && !isPlainCommand((command as string).replace(GLOB_OPTION, ''), projectPath, shell)) return false
  if (IS_MAC && !areMacPlacesPlain(command as string, folders, { isPlace: (path) => isPlainProjectFile(projectPath, path, true), isInside: (path) => staysInside(projectPath, path) })) return false
  const homes = folders.map((folder) => join(npxHome(folder, projectPath), 'node_modules', '.bin'))
  return npxToolsOf(command as string)?.every((name) => homes.every((tools) => toolFiles(name).every((file) => existsSync(join(tools, file))))) ?? false
}

/**
 * AI 도구가 적힌 글자와 다른 파일을 열 수 있는 경로인지: ~ 는 홈 폴더로 펼치고, 앞뒤 빈칸은 떼고 연다. (Claude Code에서 확인)
 * 우리는 글자 그대로 프로젝트 안의 파일로 읽으므로, 이런 경로는 묻는다.
 */
const isRewrittenPath = (path: unknown): boolean => typeof path === 'string' && (path.startsWith('~') || path !== path.trim() || /\p{Cc}/u.test(path))

/** 그 도구의 칸만 있고 경로가 프로젝트의 보통 파일인지 */
function acceptsFileTool(tool: FileTool, fields: Record<string, unknown>, projectPath: string, isReading: boolean): boolean {
  if (!Object.keys(fields).every((key) => key === tool.path || tool.others.includes(key))) return false
  return !isRewrittenPath(fields[tool.path]) && isPlainProjectFile(projectPath, fields[tool.path], isReading)
}

/** 셸 도구의 요청이면 그 명령과 셸 (아니면 null) */
export function shellCommandOf(toolName: string, input: unknown): { command: string; shell: ShellKind } | null {
  const command = isRecord(input) ? input.command : undefined
  if (!CLAUDE_SHELL_TOOLS.includes(toolName) || typeof command !== 'string') return null
  return { command, shell: toolName === 'PowerShell' ? 'powershell' : BASH_TOOL_SHELL }
}

/** 대화창 Orchestrator의 도구 요청을 묻지 않고 수락할지 (모르는 도구는 묻는다). folders: 셸이 있을 수 있는 폴더를 알면 */
export function acceptsTool(mode: AutoAcceptMode, toolName: string, input: unknown, projectPath: string, folders?: readonly string[]): boolean {
  if (mode === 'ask' || USER_TOOLS.includes(toolName)) return false
  const shell = toolName === 'PowerShell' ? 'powershell' : BASH_TOOL_SHELL
  if (mode === 'all') return !toolLeavesProject(toolName, input, projectPath, shell, folders)
  const fields = isRecord(input) ? input : {}
  if (CLAUDE_SHELL_TOOLS.includes(toolName)) {
    return Object.keys(fields).every((key) => CLAUDE_SHELL_FIELDS.includes(key)) && acceptsCommand(fields.command, projectPath, shell, folders)
  }
  if (SEARCH_TOOLS.includes(toolName)) return true
  if (Object.hasOwn(READ_TOOLS, toolName)) {
    if (toolName === 'Glob' && !isPlainGlob(fields.pattern)) return false
    // Grep의 glob은 무시 목록에 든 비밀 파일도 불러내므로 확장자를 적은 것만
    if (toolName === 'Grep' && fields.glob !== undefined && !(typeof fields.glob === 'string' && PLAIN_GLOB.test(fields.glob))) return false
    const isWhole = toolName !== 'Read' && fields[READ_TOOLS[toolName].path] === undefined
    return acceptsFileTool(READ_TOOLS[toolName], isWhole ? { ...fields, [READ_TOOLS[toolName].path]: projectPath } : fields, projectPath, true)
  }
  return Object.hasOwn(EDIT_TOOLS, toolName) && acceptsFileTool(EDIT_TOOLS[toolName], fields, projectPath, false)
}

/**
 * 확인 막대에 띄울 질문을 묻지 않고 수락할지. 자동 수락(auto)에서도 묻는 것:
 * 되돌리기 어려운 명령, 사용자가 열어 둔 탭 맡기기(지난 대화를 읽는다), 일꾼 수 늘리기(사용량이 는다), git에 명령을 실행하는 설정이 있는 프로젝트
 */
export function acceptsPrompt(mode: AutoAcceptMode, request: ApprovalRequest, projectPath: string): boolean {
  if (mode === 'ask') return false
  if (request.kind === 'command' && !isInsideProject(projectPath, request.cwd)) return false
  if (mode === 'all') return request.kind !== 'command' || !commandLeavesProject(request.command, request.shell, projectPath, [request.cwd])
  switch (request.kind) {
    case 'command':
      return acceptsCommand(request.command, projectPath, request.shell, IS_MAC ? [request.cwd] : undefined)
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
