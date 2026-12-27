// "모두 자동 수락"에서도 프로젝트 폴더 밖을 건드리는 일은 묻는다. (매번 묻기와 자동 수락은 원래 묻는다)
// 명령은 글에 적힌 것만 볼 수 있다: 명령이 실행하는 프로그램이 스스로 여는 파일은 알 수 없다.
import { existsSync } from 'node:fs'
import { CLAUDE_COMMAND_TOOLS, CLAUDE_SHELL_TOOLS } from '../../shared/controlCommandLine'
import type { ShellKind } from '../../shared/ipc'
import { IS_MAC } from '../../shared/platform'
import { hostPath, realPathOf } from '../hostPath'
import { OUTSIDE_NAMES } from './outsideNames'
import { CommandWalk, MAX_COMMAND, type Reach } from './outsideCommand'
import { FolderNames } from './folderNames'
import { MAX_TREE_ENTRIES, treeLeaves } from './linkReach'
import { isSettingsPath, namesSettings } from './settingsPlaces'
import { globLeaves, isInsideProject, landsInside, matches, pathOf } from './projectBounds'

export { isInsideProject } from './projectBounds'

/** cd가 든 명령에서 셸이 있을 수 있는 폴더가 이보다 많으면 묻는다 */
const MAX_PLACES = 40
/** 모르는 도구의 입력을 이보다 깊이 보지 않는다 */
const MAX_INPUT_DEPTH = 40
/** 낱말이 이보다 많은 명령은 다 보지 않고 묻는다 */
const MAX_WORDS = 2_000
/** 경로가 든 칸을 아는 파일 도구 */
const PATH_FIELDS: Readonly<Record<string, string>> = { Read: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', Write: 'file_path', NotebookEdit: 'notebook_path', Glob: 'path', Grep: 'path', LS: 'path' }
const EDIT_TOOLS: readonly string[] = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']
/** 경로를 적지 않아도 프로젝트 밖을 바꾸는 명령: 컴퓨터 전체에 설치하거나, 사용자·시스템 설정을 고친다 */
const OUTSIDE_COMMAND = new RegExp(
  [
    String.raw`(?:^|[^\w-])(?:sudo|doas|su|runas|gsudo|brew|port|winget|choco|scoop|apt|apt-get|dnf|yum|pacman|crontab|launchctl|defaults|osascript|systemsetup|dscl|csrutil|setx|reg|regedit|schtasks|sc|msiexec|bcdedit|netsh|ssh|scp|sftp)(?:\.exe)?(?:\s|$)`,
    String.raw`(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s[^;&|]*(?:\s-g|\s--global|--location[ =]global|\bglobal\s|\blink\b)`,
    String.raw`git(?:\.exe)?\s[^;&|]*--(?:global|system)`,
    String.raw`(?:cargo|go|pipx|gem|uv\s+tool|dotnet\s+tool)(?:\.exe)?\s+install`,
    String.raw`(?:pip3?|pip3?\.exe|-m\s+pip)\s+(?:un)?install`,
    String.raw`(?:HKCU|HKLM|HKEY_\w+|\bEnv|\bCert|\bRegistry):`
  ].join('|'),
  'i'
)
/** 홈·임시·시스템 폴더를 담은 변수와, 변수로 시작하는 경로. 무엇이 들었는지 알 수 없다 ($PWD는 지금 폴더) */
const VARIABLE_PATH = /\$(?:env:)?\{?(?:HOME|USERPROFILE|HOMEPATH|HOMEDRIVE|APPDATA|LOCALAPPDATA|TEMP|TMP|TMPDIR|PROGRAMDATA|PROGRAMFILES|SYSTEMROOT|WINDIR|SYSTEMDRIVE|PUBLIC|OLDPWD|ZDOTDIR|XDG_\w+)\b|%\w+%[\\/]|%(?:USERPROFILE|HOMEPATH|APPDATA|LOCALAPPDATA|TEMP|TMP)%|\$(?!\{?PWD\b)(?:env:)?\{?\w+\}?[\\/]/i
/** 글만 보고는 무엇을 할지 알 수 없는 명령: 만들어 낸 글을 실행하거나, 다른 명령의 답을 끼워 넣거나, 홈 폴더를 코드로 찾는다 */
const BLIND_COMMAND = new RegExp(
  [
    String.raw`(?:^|[;&|(\s])(?:eval|iex|invoke-expression)(?:\s|$)`,
    String.raw`\|\s*(?:\S*[\\/])?(?:ba|z|da|k|fi)?sh(?:\s|$)|\|\s*(?:cmd|powershell|pwsh)\b`,
    String.raw`\s-e(?:nc|ncodedcommand)\s`,
    String.raw`\$\(|\x60|[<>]\(`,
    String.raw`homedir|expanduser|Path\.home|os\.environ|getenv|process\.env`
  ].join('|'),
  'i'
)
/** 값을 알 수 있는 변수: 같은 명령에서 정한 것(그 값도 함께 본다)과 셸의 번호·상태 */
const VARIABLE = /\$(?:env:)?\{?([A-Za-z_]\w*)/gi
const KNOWN_VARIABLES: readonly string[] = ['pwd', '_', 'null', 'true', 'false', 'lastexitcode']
/** 인자 없는 cd는 홈 폴더로, cd -는 앞의 폴더로 간다. 변수나 다른 명령의 답으로 옮기면 어디인지 알 수 없다 */
const BLIND_MOVE = /(?:^|[;&|({\n]\s*)(?:cd|chdir|pushd|sl|set-location|push-location)(?:\s+-)?\s*(?:$|[;&|)}\n]|\s["']?[$`])/i

function hasUnknownVariable(command: string): boolean {
  const isSet = (name: string): boolean => new RegExp(String.raw`(?:^|[\s;&|(])(?:\$(?:env:)?)?${name}\s*=|\b(?:for|foreach)\s*\(?\s*\$?${name}\s+in\b`, 'i').test(command)
  return [...command.matchAll(VARIABLE)].some(([, name]) => !KNOWN_VARIABLES.includes(name.toLowerCase()) && !isSet(name))
}

/** 적힌 프로젝트 경로를 . 으로 바꾼 명령. 이름이 이어지는 다른 폴더(shop과 shop2)는 바꾸지 않는다 */
function withoutProject(command: string, projectPath: string): string {
  const names = [...new Set([projectPath, projectPath.replaceAll('\\', '/')])]
  return names.reduce((text, name) => text.split(name).reduce((left, right) => `${left}${/^(?:[\\/"'\s;&|)]|$)/.test(right) ? '.' : name}${right}`), command)
}

/** PowerShell과 cmd: 낱말로 다 읽지 못하므로 모양으로 본다. 헷갈리면 묻는다 */
function windowsLineLeaves(command: string, shell: ShellKind, projectPath: string, folders: readonly string[]): boolean {
  if (IS_MAC || command.length > MAX_COMMAND) return true
  if (folders.some((folder) => !isInsideProject(projectPath, folder))) return true
  const plain = withoutProject(command, projectPath).replace(/\$\{?PWD\}?(?=[\\/])/g, folders[0] === projectPath ? '.' : folders[0])
  // 따옴표나 ^ 를 끼워 넣은 이름은 셸이 읽는 대로 붙여서도 본다
  const forms = [plain, plain.replace(/["'^]/g, '')]
  if (forms.some((form) => [OUTSIDE_COMMAND, VARIABLE_PATH, BLIND_MOVE, BLIND_COMMAND].some((rule) => rule.test(form)) || hasUnknownVariable(form))) return true
  const words = [...new Set(forms.flatMap((form) => form.split(/[\s"'`;|&(){}=,<>]+/)))].filter(Boolean)
  if (words.length > MAX_WORDS) return true
  const mayMove = /(?:^|[^\w-])(?:cd|chdir|pushd|sl|set-location|push-location)(?:$|[^\w-])/i.test(command)
  const places = mayMove ? [...folders, ...words.flatMap((word) => folders.map((folder) => hostPath.resolve(folder, word))).filter((path) => isInsideProject(projectPath, path) && existsSync(path))] : folders
  if (places.length > MAX_PLACES) return true
  return words.some((word) => {
    // C:이름 은 그 드라이브의 지금 폴더이고, D: 는 드라이브를 옮긴다
    if (/^[A-Za-z]:(?![\\/])/.test(word)) return true
    const path = pathOf(word, shell)
    return path !== null && places.some((folder) => (/[*?[]/.test(path) ? globLeaves(projectPath, folder, path) : !landsInside(projectPath, folder, path)))
  })
}

/** 명령이 프로젝트 밖을 건드리는지와, 끝난 뒤 셸이 있을 수 있는 폴더들. folders: 지금 셸이 있을 수 있는 폴더들 */
export function commandReach(command: string, shell: ShellKind, projectPath: string, folders: readonly string[] = [projectPath]): Reach {
  try {
    if (shell === 'zsh' || shell === 'gitbash') return new CommandWalk({ projectPath, shell }).run(command, folders)
    return { isOutside: windowsLineLeaves(command, shell, projectPath, folders), folders }
  } catch {
    // 판정하지 못하면 묻는다
    return { isOutside: true, folders }
  }
}

export const commandLeavesProject = (command: string, shell: ShellKind, projectPath: string, folders?: readonly string[]): boolean =>
  commandReach(command, shell, projectPath, folders).isOutside

/** shell_command, commandLine, commands 처럼 명령이 든 칸의 이름 */
const isCommandField = (key: string): boolean => /^code$/i.test(key) || key.split(/[_\-\s]+|(?<=[a-z])(?=[A-Z])/).some((part) => /^(?:commands?|cmds?|scripts?|cmdline|commandline)$/i.test(part))
/** 이름부터 명령을 돌리는 도구 (mcp__shell__run) */
const RUNS_COMMANDS = /(?:^|_)(?:run|exec|execute|shell|bash|terminal)(?:_|$)/i

/** 경로가 드는 칸의 이름: 빈칸이 있어도 글이 아니라 경로로 본다 */
const isPathField = (key: string): boolean => /path|file|dir|folder|dest|target|source|^(?:to|from|src|dst|uri|cwd|root|out|output)$/i.test(key)
/** 폴더째 옮기거나 베끼거나 지우는 도구 (mcp__fs__move_directory) */
const REMOVES = /move|rename|copy|delete|remove|rmdir|trash|unlink|clear|empty|clean/i
/** 짧거나 다른 낱말에도 들어 있어, 낱말 전체가 같을 때만 보는 이름 (async 와 dropbox 는 아니다) */
const REMOVING_WORDS = /^(?:destroy|purge|wipe|erase|rimraf|rmtree|deltree|rm|del|prune|drop|replace|overwrite|extract|unzip|untar|unpack|decompress|cp|mv)$/i
/** 받는 폴더에만 있는 것을 지워 똑같이 맞추는 도구 */
const MIRRORING_WORDS = /^(?:sync|dirsync|synchronize|mirror|rsync|robocopy)$/i
/** 보여 주기만 하는 도구: 첫 낱말이 이것이거나 status 로 끝난다 (list_directory, sync_status) */
const SHOWS_ONLY = /^(?:list|get|read|info|show|search|find|view|check|describe|stat|status)$/i
/** 이름이 다른, 지울 것이 드는 칸 */
const NAMED_FIELD = /^(?:args|items?|names?|entry|entries|location|locations|local|remote|)$/i
/** 무늬가 고를 수 있는 숨은 이름들 */
const HIDDEN_NAMES: readonly string[] = ['.git', '.claude', '.codex', '.gemini', '.agents', '.mcp.json', '.npmrc']
/** 이름을 고르는 무늬: 별표, 갈래 {a,b}, 글자 묶음 [ab], !(a), (a|b). 이름에 흔한 (1) 은 아니다 */
const PICKS_NAMES = /[*?[{]|[@!+]\(|\([^()|]*\|/
/** 받는 곳을 적는 칸 */
const TARGET_FIELD = /^(?:dest|destination|target|to|dst|output)[_-]?(?:path|dir|directory|folder|root)?$/i
/** 이보다 긴 글은 경로가 아니다 */
const MAX_PATH_TEXT = 1_024
/** 모르는 도구의 입력에서 보는 글의 수와, 디스크에서 따라가 보는 경로 조각의 수. 넘으면 묻는다 (Windows는 디스크가 더 느리다) */
const [MAX_INPUT_TEXTS, MAX_INPUT_PARTS] = [30_000, IS_MAC ? 8_000 : 2_500]

/** 점으로 시작하는 무늬(.*, .{git,x}, [.]git)가 저장소나 설정을 고를 수 있는지 */
function picksHidden(path: string): boolean {
  const pieces = [...path.split(/[\\/]+/), ...path.split(/[\\/{},|()]+/)].filter((piece) => /^[.[]/.test(piece) && PICKS_NAMES.test(piece))
  return pieces.map((piece) => piece.replace(/\{[^{}]*\}|[@!+]\([^()]*\)/g, '*').replace(/\[[^\]]*\]/g, '?')).some((pattern) => HIDDEN_NAMES.some((name) => matches(pattern, name)))
}

/** 모르는 도구(MCP 등)의 입력에 프로젝트 밖의 경로나, 밖을 건드리는 명령이 있는지 */
class ToolInput {
  private readonly names = new FolderNames()
  private readonly seen = new Map<string, boolean>()
  private readonly trees = { left: MAX_TREE_ENTRIES }
  private texts = MAX_INPUT_TEXTS
  private parts = MAX_INPUT_PARTS
  private readonly isMirroring: boolean
  private readonly isRemoving: boolean

  constructor(
    private readonly toolName: string,
    private readonly projectPath: string,
    private readonly shell: ShellKind
  ) {
    const wordsOf = (text: string): string[] => text.split(/[^A-Za-z]+|(?<=[a-z])(?=[A-Z])/).filter(Boolean)
    // 서버의 이름은 보여 주는 도구인지 정하지 않는다: mcp__sync__list_directory 는 보여 준다
    const own = wordsOf(toolName.replace(/^mcp__.*?__/, ''))
    const isShowing = SHOWS_ONLY.test(own[0] ?? '') || /^status$/i.test(own.at(-1) ?? '')
    const words = wordsOf(toolName)
    this.isMirroring = !isShowing && words.some((word) => MIRRORING_WORDS.test(word))
    this.isRemoving = this.isMirroring || REMOVES.test(toolName) || (!isShowing && words.some((word) => REMOVING_WORDS.test(word)))
  }

  leaves(value: unknown, key = '', depth = 0): boolean {
    if (depth > MAX_INPUT_DEPTH) return true
    if (typeof value === 'string') return this.textLeaves(value, key)
    if (typeof value !== 'object' || value === null) return false
    if (Array.isArray(value)) return value.some((item) => this.leaves(item, key, depth + 1))
    // 칸의 이름이 경로인 도구도 있다: { files: { 'src/a.ts': '…' } }
    return Object.entries(value).some(([name, item]) => (this.isNamedPath(name) && this.textLeaves(name, 'path')) || this.leaves(item, name, depth + 1))
  }

  /** 지우는 도구는 { docs: true } 처럼 있는 폴더의 이름만으로도 고른다 */
  private isNamedPath(name: string): boolean {
    return /[\\/.~]/.test(name) || (this.isRemoving && (PICKS_NAMES.test(name) || !this.names.lacks(this.projectPath, name)))
  }

  private textLeaves(value: string, key: string): boolean {
    this.texts -= 1
    if (this.texts < 0) return true
    if (isCommandField(key) || (RUNS_COMMANDS.test(this.toolName) && /^input$/i.test(key))) return commandLeavesProject(value, this.shell, this.projectPath)
    // 받는 곳을 비워 두면 맨 위 폴더다
    const text = value.trim() || (this.isRemoving && TARGET_FIELD.test(key) ? '.' : '')
    if (/^[$%]\w/.test(text)) return true
    // 여러 낱말로 된 글은 경로가 드는 칸이거나 경로로 시작할 때만 본다. 여러 줄이면 파일의 내용일 수 있다
    const isPath = isPathField(key) && (!text.includes('\n') || (/path|file|dir|folder/i.test(key) && text.length <= MAX_PATH_TEXT))
    if (/\s/.test(text) && !isPath && !/^(?:[~/\\]|\.\.|file:|[A-Za-z]:[\\/])/.test(text)) return false
    const isPlace = isPathField(key) || NAMED_FIELD.test(key)
    return [text, text.replace(/^[^=/\\]*=/, '')].some((part) => {
      const path = pathOf(part, this.shell)
      return path !== null && (this.picksLeave(path, isPlace) || this.pathLeaves(path, isPlace))
    })
  }

  /** 별표나 {a,b} 로 고르면 그 앞의 폴더에서 무엇이 맞을지 모른다. 고칠 글에 든 괄호는 무늬가 아니다 */
  private picksLeave(path: string, isPlace: boolean): boolean {
    if (!this.removesAt(isPlace)) return false
    const at = path.search(isPlace ? PICKS_NAMES : /[*?]/)
    if (at < 0) return false
    const folder = path.slice(0, Math.max(path.lastIndexOf('/', at), path.lastIndexOf('\\', at)) + 1) || '.'
    return this.pathLeaves(folder, isPlace, true) || (isPlace && (path.split(/[\\/{},|()]+/).some((name) => namesSettings(name)) || picksHidden(path)))
  }

  /** 그 칸에 적힌 폴더를 통째로 바꾸는지. 이름만으로 알아본 도구(replace)는 경로가 드는 칸만 본다 */
  private removesAt(isPlace: boolean): boolean {
    return this.isRemoving && (isPlace || REMOVES.test(this.toolName))
  }

  /** 같은 경로는 한 번만 본다 */
  private pathLeaves(path: string, isPlace: boolean, isPicking = false): boolean {
    const key = `${isPlace}${isPicking}\0${path}`
    const known = this.seen.get(key)
    if (known !== undefined) return known
    const parts = path.split(/[\\/]+/)
    // 맨 위에 없는 이름으로 시작하면 링크를 거칠 수 없으니 글자만 본다
    const isNew = path.length <= MAX_PATH_TEXT && parts[0] !== '' && !parts.includes('..') && this.names.lacks(this.projectPath, parts[0])
    if (!isNew) this.parts -= parts.length
    const isLeaving = this.parts < 0 || (isNew ? namesSettings(path) : this.placeLeaves(path, isPlace, isPicking))
    this.seen.set(key, isLeaving)
    return isLeaving
  }

  private placeLeaves(path: string, isPlace: boolean, isPicking: boolean): boolean {
    const { projectPath } = this
    if (!landsInside(projectPath, projectPath, path) || isSettingsPath(projectPath, projectPath, path)) return true
    if (!this.removesAt(isPlace)) return false
    const full = hostPath.resolve(projectPath, path)
    // 맨 위 폴더를 통째로 바꾸면 저장소(.git)까지 바뀐다
    if (isPlace && !isPicking && !hostPath.relative(realPathOf(projectPath) ?? projectPath, realPathOf(full) ?? full)) return true
    return treeLeaves(full, { projectPath, folder: projectPath, findsSettings: true, entersGit: this.isMirroring }, this.trees)
  }
}

/** 이름을 찾는 무늬가 프로젝트 밖으로 나가는지 */
function patternLeaves(pattern: unknown, folder: string, projectPath: string): boolean {
  if (typeof pattern !== 'string') return true
  // {a,b} 는 갈래마다 볼 것 없이, 밖으로 나갈 수 있는 조각이 있으면 묻는다
  if (pattern.split(/[\\/{},]+/).includes('..') || /[{,](?:[~/\\]|[A-Za-z]:)|^~/.test(pattern)) return true
  if (/^[\\/][^\\/]*[*?[{]/.test(pattern)) return true
  return globLeaves(projectPath, folder, pattern.replace(/\{[^{}]*\}/g, '*'))
}

function requestLeaves(toolName: string, input: unknown, projectPath: string, shell: ShellKind, folders: readonly string[]): boolean {
  const fields = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  // Monitor도 셸 명령을 돌린다. REPL은 아무 코드나 돌린다
  if (CLAUDE_SHELL_TOOLS.includes(toolName) || toolName === 'Monitor') {
    return typeof fields.command !== 'string' || fields.dangerouslyDisableSandbox === true || commandLeavesProject(fields.command, shell, projectPath, folders)
  }
  if (CLAUDE_COMMAND_TOOLS.includes(toolName)) return true
  if (toolName === 'WebSearch') return false
  if (toolName === 'WebFetch') return !/^https?:\/\//i.test(String(fields.url))
  if (!Object.hasOwn(PATH_FIELDS, toolName)) return new ToolInput(toolName, projectPath, shell).leaves(input)
  const isSearch = ['Glob', 'Grep', 'LS'].includes(toolName)
  const given = fields[PATH_FIELDS[toolName]]
  // 찾는 도구는 경로를 적지 않으면 프로젝트 폴더를 본다
  if (given === undefined ? !isSearch : typeof given !== 'string') return true
  const path = pathOf(String(given ?? '.').trim(), shell)
  if (path === null || !landsInside(projectPath, projectPath, path)) return true
  // 묻는 규칙을 정하는 설정은 프로젝트 안에 있어도 묻고 고친다
  if (EDIT_TOOLS.includes(toolName) && isSettingsPath(projectPath, projectPath, path)) return true
  return toolName === 'Glob' && patternLeaves(fields.pattern, hostPath.resolve(projectPath, path), projectPath)
}

/** 도구 요청이 프로젝트 밖을 건드리는지. 알아볼 수 없으면 참 */
export function toolLeavesProject(toolName: string, input: unknown, projectPath: string, shell: ShellKind, folders: readonly string[] = [projectPath]): boolean {
  try {
    return requestLeaves(toolName, input, projectPath, shell, folders)
  } catch {
    return true
  }
}

/** Gemini(agy)의 규칙은 켤 때 정해져 파일을 볼 수 없다: 글자로만 고른다 (Go 정규식, 앞뒤를 볼 수 없다). 밖일 수 있으면 agy가 묻는다 */
export const OUTSIDE_LINE_BODY = [
  String.raw`(?:^|[\s"'\x60=(,<>@;|&{]|\s-[A-Za-z]+)(?:~|\.["'*?[]|\.\.(?:[\\/\s"';&|)]|$)|[\\/](?:[A-Za-z\\/"'*?[\s]|$)|[A-Za-z]:[\\/])`,
  String.raw`:(?:~|[\\/][A-Za-z])`,
  String.raw`[\\/]\.\.(?:[\\/\s"']|$)`,
  String.raw`\$(?:env:)?\{?\w+|%\w+%`,
  String.raw`(?:^|[;&|\s])(?:cd|chdir|pushd|sl|set-location)\s*(?:$|[;&|$\x60-])`,
  // 이름만으로 묻는 명령 (따옴표로 묶은 것까지). at·batch는 글에 흔해 뺀다
  String.raw`(?:^|[;&|(\s"'])(?:${[...OUTSIDE_NAMES].filter((name) => !['at', 'batch'].includes(name)).join('|')})(?:["'\s]|$)`,
  String.raw`(?:npm|pnpm|yarn|bun)\S*\s(?:.*\s)?(?:config|set|login|logout|adduser|setup|unlink)(?:\s|$)|npm_config_|["']-g|--(?:glob|sys)`,
  String.raw`pip[\d.]*\s.*(?:install|config)|["'](?:cd|pushd)["']|cd\s+["']{2}`,
  // 셸이 펼친 뒤에야 경로가 되는 글
  String.raw`\$['{=~^+]|\.[\\{][.\n,]|\s=[A-Za-z]|[A-Za-z]\\[A-Za-z]+\s`,
  String.raw`\|\s*(?:xargs|env|node|python[\d.]*|perl|ruby)(?:\s|$)|file:`,
  // {.../} 같은 글자 범위
  String.raw`\{[^\s{},]*\.\.[^\s{},\d]`,
  String.raw`install-extension|gh\s+(?:auth|config|extension|alias)|git\s(?:.*\s)?(?:credential|maintenance)|=\(|rsync\s.*\s[A-Za-z0-9_.@-]+:`,
  OUTSIDE_COMMAND.source,
  BLIND_COMMAND.source
].join('|')
