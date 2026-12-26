// Orchestrator 탭의 자동 수락(tab.autoAccept)에 따라, 앱에 온 요청을 묻지 않고 수락할지 정한다. (명령 규칙: shared/autoAccept.ts)
// 프로젝트 밖의 일은 어떤 자동 수락에서도 사용자에게 묻는다: 명령은 insideCommand.ts, 경로는 projectPlace.ts가 본다.
// 일꾼이 스스로 묻는 것은 여기로 오지 않는다. (일꾼 탭의 AI가 그 탭에서 직접 묻는다)
import { existsSync } from 'node:fs'
import { join, win32 } from 'node:path'
import { GUARDED_EDIT_NAME, GUARDED_NAME, isPlainCommand, npxToolsOf, type AutoAcceptMode } from '../../shared/autoAccept'
import type { ShellKind } from '../../shared/ipc'
import { PLAIN_GLOB } from '../../shared/plainCommand'
import { CLAUDE_SHELL_FIELDS, CLAUDE_SHELL_TOOLS } from '../../shared/controlCommandLine'
import type { ApprovalRequest } from './approvalQueue'
import { isSettingsPlace, listsSettings } from './guardedSettings'
import { readCommandPlace } from './insideCommand'
import { withinLimits } from './lookLimit'
import { lookablePath } from './optionSpec'
import { beforeWildcard, expandBraces, isAbsentName, isInsideProject, isPathInside, isWordInside, realLocation, withoutTail, type Places } from './projectPlace'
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
/** 글을 받는 도구와 받을 칸: 적힌 경로는 이야기일 뿐이다. 맡은 AI가 쓰는 도구는 저마다 따로 묻는다 (허락 방식이나 폴더를 바꾸는 칸은 없다) */
const AGENT_FIELDS: readonly string[] = ['description', 'prompt', 'subagent_type', 'model', 'run_in_background', 'name']
const TEXT_TOOLS: Readonly<Record<string, readonly string[]>> = { TodoWrite: ['todos'], Task: AGENT_FIELDS, Agent: AGENT_FIELDS, WebSearch: ['query', 'allowed_domains', 'blocked_domains', 'mode'] }
const FETCH_TOOL = 'WebFetch'
/** 이런 이름의 칸에 적힌 글은 명령이다 */
const COMMAND_FIELD = /^(?:\w*(?:command|cmd)s?(?:_?lines?)?|scripts?|code|shell|expression|function)$/i
/** 앞의 명령에 이어지는 인자의 칸 */
const ARGUMENT_FIELD = /^(?:args|argv|arguments|params|parameters)$/i
/** 이름에 이런 말이 든 MCP 도구는 무엇이든 실행할 수 있다 */
const RUNS_COMMANDS = /shell|bash|terminal|powershell|exec|command|process|spawn|(?:^|_)(?:run|cmd|eval)(?:_|$)/i
/** 이름에 이런 말이 든 모르는 도구는 적은 폴더를 통째로 지우거나 옮기거나 베낄 수 있다 */
const HANDLES_FOLDERS = /delet|remov|clear|clean|empty|wipe|purge|trash|eras|mov|renam|cop(?:y|ie)|sync|mirror|replace|extract|unzip|unlink|destroy|nuke|prune|(?:^|_)(?:rm|cp|mv|rmdir)(?:_|$)/i
/** 받는 곳에 있던 것까지 치울 수 있는 도구 (rsync --delete 처럼) */
const REPLACES_TARGET = /sync|mirror|replace/i
/** 저장소를 통째로 베끼거나 옮기면 그 .git의 설정과 hook도 함께 간다 */
const CARRIES_FOLDERS = /mov|renam|cop(?:y|ie)|sync|mirror|(?:^|_)(?:cp|mv)(?:_|$)/i
const SOURCE_FIELD = /^(?:src|source|from|old)/i
const TARGET_FIELD = /^(?:dst|dest|destination|to$|target|new|into|output)/i
/** 경로로 볼 글의 최대 길이. 더 길거나 여러 줄이면 이야기다 */
const MAX_PATH_TEXT = 260
/** 글이 명령이나 코드인 도구 가운데 셸 도구가 아닌 것 */
const WATCH_TOOL = 'Monitor'
const CODE_TOOL = 'REPL'
/** 앱의 지휘 폴더: 지시문을 쓰는 runs만 (우편함 등은 묻는다) */
const APP_FOLDER = '.multiterm'
const APP_RUNS = 'runs'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * 글자 그대로 파일을 가리키는 경로인지. 도구는 ~ 를 홈 폴더로 바꾸고 앞뒤의 빈칸을 뗀 뒤에 여므로,
 * 그런 경로는 프로젝트 안의 이름처럼 보여도 어디인지 모르는 것이다.
 */
function isLiteralPath(file: unknown): file is string {
  return typeof file === 'string' && file !== '' && file.trim() === file && !/[\x00-\x1F]/.test(file) && !/^(?:~|%[^%\\/]+%|\$(?:HOME|env:|\{))|:\$\w/i.test(file)
}

/** 프로젝트 폴더 안이고, 지키는 곳이 아닌 파일인지. (읽을 때는 프로젝트 폴더 자신도 된다) */
export function isPlainProjectFile(projectPath: string, file: unknown, isReading = false): boolean {
  if (!isLiteralPath(file)) return false
  // 네트워크 폴더(\\서버)는 있는지 보기만 해도 그 서버에 접속한다
  if (/^[\\/]{2}/.test(file) && !/^[\\/]{2}/.test(projectPath)) return false
  // 다른 드라이브는 밖이고, 네트워크에 연결된 것일 수 있어 보지 않는다
  if (win32.parse(win32.resolve(projectPath, file)).root.toLowerCase() !== win32.parse(win32.resolve(projectPath)).root.toLowerCase()) return false
  const [realProject, realFile] = [realLocation(projectPath), realLocation(win32.resolve(projectPath, file))]
  if (realProject === null || realFile === null) return false
  const relative = win32.relative(realProject, realFile)
  if (!relative) return isReading
  if (win32.isAbsolute(relative)) return false
  // Windows는 이름 끝의 점과 빈칸을 무시하고, 콜론 뒤는 같은 파일의 다른 흐름이다.
  const parts = relative.split(/[\\/]/).map((part) => withoutTail(part.replace(/:.*$/, '')))
  if (relative.split(/[\\/]/)[0] === '..' || parts.some((part) => GUARDED_NAME.test(part))) return false
  if (!isReading && parts.some((part) => GUARDED_EDIT_NAME.test(part))) return false
  return parts[0].toLowerCase() !== APP_FOLDER || parts[1]?.toLowerCase() === APP_RUNS
}

/**
 * 이름을 찾는 무늬(Glob의 pattern)가 프로젝트 안의 보통 파일만 가리키는지.
 * 전체 경로·위 폴더·지키는 이름·점으로 시작하는 무늬(.e*)와, 글자를 고르는 묶음([.]env)은 묻는다.
 */
export function isPlainGlob(pattern: unknown): boolean {
  if (typeof pattern !== 'string' || pattern.trim() !== pattern || /[:~[\]]|^[\\/]/.test(pattern)) return false
  // 묶음을 펼치면 위 폴더가 될 수 있다: .{./*,x}
  if (expandBraces(pattern)?.every((name) => !name.split(/[\\/]/).includes('..')) !== true) return false
  const names = pattern.split(/[\\/{},]+/).filter(Boolean)
  return names.every((name) => name !== '..' && !GUARDED_NAME.test(name) && !/^\..*[*?]/.test(name) && !/(env|pem|key)$/i.test(name))
}

/** 묻지 않고 실행해도 되는 명령인지. npx로 부르는 도구는 명령이 도는 폴더에 설치된 것만 (없으면 npx가 묻지 않고 내려받아 실행한다) */
export function acceptsCommand(command: unknown, projectPath: string, shell: ShellKind, folder: string = projectPath): boolean {
  if (!isPlainCommand(command, projectPath, shell)) return false
  const tools = join(folder, 'node_modules', '.bin')
  return npxToolsOf(command as string)?.every((name) => [name, `${name}.cmd`].every((file) => existsSync(join(tools, file)))) ?? false
}

/** 셸이 있을 수 있는 폴더마다 그 파일의 전체 경로. 어디인지 모르면 null */
function fullPaths(file: string, places: Places): string[] | null {
  if (win32.isAbsolute(file) && /^(?:[a-z]:|[\\/]{2})/i.test(file)) return [file]
  return places && places.length > 0 ? places.map((folder) => win32.resolve(folder, file)) : null
}

/** 그 도구의 칸만 있는지 */
const hasOnlyFields = (tool: FileTool, fields: Record<string, unknown>): boolean => Object.keys(fields).every((key) => key === tool.path || tool.others.includes(key))

/** 그 도구의 칸만 있고 경로가 프로젝트의 보통 파일인지 */
function acceptsFileTool(tool: FileTool, fields: Record<string, unknown>, projectPath: string, isReading: boolean, places: Places): boolean {
  const file = fields[tool.path]
  if (!hasOnlyFields(tool, fields) || !isLiteralPath(file)) return false
  return fullPaths(file, places)?.every((path) => isPlainProjectFile(projectPath, path, isReading)) ?? false
}

/** 셸 도구의 요청이면 그 명령과 셸 (아니면 null) */
export function shellCommandOf(toolName: string, input: unknown): { command: string; shell: ShellKind } | null {
  const command = isRecord(input) ? input.command : undefined
  if (!CLAUDE_SHELL_TOOLS.includes(toolName) || typeof command !== 'string') return null
  return { command, shell: toolName === 'PowerShell' ? 'powershell' : 'gitbash' }
}

/** 셸이 있을 수 있는 곳. 폴더 하나, 여럿, 모르면 null */
export type ShellFolder = string | Places

const placesOf = (folder: ShellFolder): Places => (typeof folder === 'string' ? [folder] : folder)

/** 셸 명령이 프로젝트 안의 일인지 */
const isInsideCommand = (command: string, shell: ShellKind, places: Places, projectPath: string): boolean => readCommandPlace(command, shell, places, projectPath).isInside

/**
 * 대화창 Orchestrator의 도구 요청을 묻지 않고 수락할지 (모르는 도구는 묻는다).
 * folder: 셸이 있는 폴더. 대화창처럼 확실하지 않으면 있을 수 있는 폴더들, 모르면 null
 */
export const acceptsTool = (mode: AutoAcceptMode, toolName: string, input: unknown, projectPath: string, folder: ShellFolder = projectPath): boolean =>
  withinLimits(() => judgeTool(mode, toolName, input, projectPath, folder), false)

function judgeTool(mode: AutoAcceptMode, toolName: string, input: unknown, projectPath: string, folder: ShellFolder): boolean {
  if (mode === 'ask' || USER_TOOLS.includes(toolName)) return false
  // 적지 않은 칸을 null로 보내는 일이 있다
  const fields = isRecord(input) ? Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null)) : {}
  const places = placesOf(folder)
  // 셸이 이미 밖에 있거나 어디 있는지 모르면 무엇이든 묻는다
  if (!places || places.length === 0 || !places.every((place) => isInsideProject(projectPath, place))) return false
  if (CLAUDE_SHELL_TOOLS.includes(toolName)) return acceptsShell(mode, toolName === 'PowerShell' ? 'powershell' : 'gitbash', fields, projectPath, places)
  return mode === 'all' ? staysInside(toolName, fields, projectPath, places) : acceptsPlainTool(toolName, fields, projectPath, places)
}

function acceptsShell(mode: 'auto' | 'all', shell: ShellKind, fields: Record<string, unknown>, projectPath: string, places: Places): boolean {
  const { command } = fields
  // 켜지 않은 옵션(dangerouslyDisableSandbox: false)은 없는 것과 같다
  if (!Object.keys(fields).every((key) => CLAUDE_SHELL_FIELDS.includes(key) || fields[key] === false) || typeof command !== 'string') return false
  if (mode === 'auto' && !(places ?? []).every((folder) => acceptsCommand(command, projectPath, shell, folder))) return false
  return isInsideCommand(command, shell, places, projectPath)
}

/** 자동 수락: 읽기, 웹 검색, 프로젝트의 보통 파일 고치기 */
function acceptsPlainTool(toolName: string, fields: Record<string, unknown>, projectPath: string, places: Places): boolean {
  if (SEARCH_TOOLS.includes(toolName)) return true
  if (Object.hasOwn(READ_TOOLS, toolName)) {
    const tool = READ_TOOLS[toolName]
    if (toolName === 'Glob' && !isPlainGlob(fields.pattern)) return false
    // Grep의 glob은 무시 목록에 든 비밀 파일도 불러내므로 확장자를 적은 것만
    if (toolName === 'Grep' && fields.glob !== undefined && !(typeof fields.glob === 'string' && PLAIN_GLOB.test(fields.glob))) return false
    return acceptsFileTool(tool, withFolder(toolName, tool, fields), projectPath, true, places)
  }
  return Object.hasOwn(EDIT_TOOLS, toolName) && acceptsFileTool(EDIT_TOOLS[toolName], fields, projectPath, false, places)
}

/** 찾는 도구는 폴더를 적지 않으면 셸이 있는 폴더를 본다 */
const withFolder = (toolName: string, tool: FileTool, fields: Record<string, unknown>): Record<string, unknown> =>
  Object.hasOwn(READ_TOOLS, toolName) && toolName !== 'Read' && fields[tool.path] === undefined ? { ...fields, [tool.path]: '.' } : fields

/** 모두 자동 수락: 파일 도구의 경로와, 그 밖의 도구에 적힌 경로가 모두 프로젝트 안인지 */
function staysInside(toolName: string, fields: Record<string, unknown>, projectPath: string, places: Places): boolean {
  if (toolName === CODE_TOOL) return false
  // 감시 도구가 어느 셸을 쓰는지는 컴퓨터마다 다르다: 둘 다 안이어야 한다
  const isInsideBoth = (command: string): boolean => (['gitbash', 'powershell'] as const).every((shell) => isInsideCommand(command, shell, places, projectPath))
  if (toolName === WATCH_TOOL) return typeof fields.command === 'string' && isInsideBoth(fields.command)
  if (Object.hasOwn(TEXT_TOOLS, toolName)) return Object.keys(fields).every((key) => TEXT_TOOLS[toolName].includes(key))
  if (toolName === FETCH_TOOL) return typeof fields.url === 'string' && /^https?:\/\//i.test(fields.url)
  const tool = Object.hasOwn(READ_TOOLS, toolName) ? READ_TOOLS[toolName] : Object.hasOwn(EDIT_TOOLS, toolName) ? EDIT_TOOLS[toolName] : null
  if (!tool) {
    const where = { project: projectPath, places: places ?? [], shell: 'gitbash' } as const
    // 서버가 어떤 셸을 쓰는지 모르므로 $이름 이 있으면 묻는다
    const commands = commandsIn(fields)
    if (commands.length === 0 && RUNS_COMMANDS.test(toolName)) return false
    return commands.every(isInsideBoth) && textsIn(fields).every((text) => !/\$[A-Za-z_]/.test(text) && isWordInside(text, where) && !namesSettings(text, projectPath, where.places)) && !(HANDLES_FOLDERS.test(toolName) && handledTexts(fields, REPLACES_TARGET.test(toolName)).some((text) => holdsSettingsInside(text, projectPath, where.places, !CARRIES_FOLDERS.test(toolName))))
  }
  const given = withFolder(toolName, tool, fields)
  const file = given[tool.path]
  if (!hasOnlyFields(tool, given) || !isLiteralPath(file)) return false
  const paths = fullPaths(file, places)
  if (!paths?.every((path) => isInsideProject(projectPath, path) && isPathInside(path, { project: projectPath, places: [projectPath], shell: 'powershell' }))) return false
  // 묻는 규칙이나 저절로 도는 명령을 정하는 설정은 프로젝트 안에 있어도 묻고 고친다
  if (Object.hasOwn(EDIT_TOOLS, toolName) && paths.some((path) => isSettingsPlace(projectPath, projectPath, path, 'powershell'))) return false
  return toolName !== 'Glob' || isInsideGlob(fields.pattern, paths, projectPath)
}

/** 모르는 도구가 받은 글이 그런 설정의 경로인지: 읽는 도구인지 고치는 도구인지 이름으로는 알 수 없다 */
function namesSettings(text: string, projectPath: string, places: readonly string[]): boolean {
  const plain = text.trim()
  if (plain === '' || plain.includes('\n') || win32.normalize(plain).length > MAX_PATH_TEXT) return false
  return [plain, plain.replace(/^[^=\\/]*=/, '')].some((path) => path !== '' && places.some((folder) => isSettingsPlace(projectPath, folder, path, 'gitbash')))
}

/** 통째로 다룰 수 있는 곳들. 베끼거나 옮길 때 받는 곳은 뺀다. 경로를 칸의 이름으로 적기도 한다({docs: true}) */
function handledTexts(value: unknown, hasTarget: boolean): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap((item) => handledTexts(item, hasTarget))
  if (!isRecord(value)) return []
  const keys = Object.keys(value)
  const hasSource = keys.some((key) => SOURCE_FIELD.test(key))
  return keys.filter((key) => hasTarget || !(hasSource && TARGET_FIELD.test(key))).flatMap((key) => [...(typeof value[key] === 'string' || Array.isArray(value[key]) ? [] : [key]), ...handledTexts(value[key], hasTarget)])
}

/** 적은 폴더(별표와 묶음 포함) 속에 묻는 규칙을 정하는 설정이 있는지 */
function holdsSettingsInside(text: string, projectPath: string, places: readonly string[], skipsGit: boolean): boolean {
  const given = text.trim()
  if (given === '' || given.includes('\n')) return false
  const names = expandBraces(given)
  if (!names) return true
  return names.map((name) => win32.normalize(name || '.')).some((path) => {
    if (path.length > MAX_PATH_TEXT) return false
    const folder = beforeWildcard(path)
    const patterns = folder === path ? null : [path.split(/[\\/]+/).pop() ?? '*']
    return places.some((place) => {
      const full = lookablePath(place, folder, 'gitbash')
      return full !== null && !isAbsentName(place, path) && listsSettings(projectPath, full, { patterns, isRecursive: true, match: 'any', skipsGit })
    })
  })
}

/** 이름을 찾는 무늬가 그 폴더들 안에 머무는지 */
function isInsideGlob(pattern: unknown, folders: readonly string[], projectPath: string): boolean {
  return typeof pattern === 'string' && pattern.trim() === pattern && !/^[\\/]/.test(pattern) && isWordInside(pattern, { project: projectPath, places: folders, shell: 'powershell' })
}

/** 명령으로 보이는 칸의 글들 */
function commandsIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(commandsIn)
  if (!isRecord(value)) return []
  const rest = Object.entries(value).flatMap(([key, inner]) => (ARGUMENT_FIELD.test(key) ? textsIn(inner) : []))
  return Object.entries(value).flatMap(([key, inner]) => (COMMAND_FIELD.test(key) ? textsIn(inner).map((text) => [text, ...rest].join(' ')) : commandsIn(inner)))
}

/** 입력 속의 모든 글 (이름과 값) */
function textsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(textsIn)
  return isRecord(value) ? Object.entries(value).flatMap(([key, inner]) => [key, ...textsIn(inner)]) : []
}

/**
 * 확인 막대에 띄울 질문을 묻지 않고 수락할지. 자동 수락(auto)에서도 묻는 것:
 * 되돌리기 어려운 명령, 사용자가 열어 둔 탭 맡기기(지난 대화를 읽는다), 일꾼 수 늘리기(사용량이 는다), git에 명령을 실행하는 설정이 있는 프로젝트
 * 모두 자동 수락(all)에서도 묻는 것: 프로젝트 밖의 일이거나 어디로 가는지 모르는 명령
 */
export function acceptsPrompt(mode: AutoAcceptMode, request: ApprovalRequest, projectPath: string): boolean {
  if (mode === 'ask') return false
  if (request.kind === 'command') {
    const { command, shell, cwd } = request
    return (mode === 'all' || acceptsCommand(command, projectPath, shell)) && isInsideCommand(command, shell, [cwd], projectPath)
  }
  if (mode === 'all') return true
  switch (request.kind) {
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
