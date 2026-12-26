// "모두 자동 수락"에서도 프로젝트 폴더 밖을 건드리는 일은 묻는다. (매번 묻기와 자동 수락은 원래 묻는다)
// 명령은 글에 적힌 것만 볼 수 있다: 명령이 실행하는 프로그램이 스스로 여는 파일은 알 수 없다.
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CLAUDE_SHELL_TOOLS } from '../../shared/controlCommandLine'
import type { ShellKind } from '../../shared/ipc'
import { IS_MAC } from '../../shared/platform'
import { hostPath, nameForm, nearestRealPath, realPathOf } from '../hostPath'

/** 낱말이 이보다 많은 명령은 다 보지 않고 묻는다 */
const MAX_WORDS = 2_000
/** 경로가 든 칸을 아는 파일 도구 */
const PATH_FIELDS: Readonly<Record<string, string>> = { Read: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', Write: 'file_path', NotebookEdit: 'notebook_path', Glob: 'path', Grep: 'path', LS: 'path' }
/** 웹만 여는 도구 */
const WEB_TOOLS: readonly string[] = ['WebSearch', 'WebFetch']
/** 버리는 곳과 표준 입출력 */
const DEVICES = /^\/dev\/(?:null|stdin|stdout|stderr|tty|fd\/\d)$/

/** 경로를 적지 않아도 프로젝트 밖을 바꾸는 명령: 컴퓨터 전체에 설치하거나, 사용자·시스템 설정을 고친다 */
const OUTSIDE_COMMAND = new RegExp(
  [
    String.raw`(?:^|[^\w-])(?:sudo|doas|su|runas|gsudo|brew|port|winget|choco|scoop|apt|apt-get|dnf|yum|pacman|crontab|launchctl|defaults|osascript|systemsetup|dscl|csrutil|setx|reg|regedit|schtasks|sc|msiexec|bcdedit|netsh|ssh|scp|sftp)(?:\.exe)?(?:\s|$)`,
    String.raw`(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s[^;&|]*(?:\s-g|\s--global|--location[ =]global|\bglobal\s|\blink\b)`,
    String.raw`git(?:\.exe)?\s[^;&|]*--(?:global|system)`,
    String.raw`(?:cargo|go|pipx|gem|uv\s+tool|dotnet\s+tool)(?:\.exe)?\s+install`,
    String.raw`(?:pip3?|pip3?\.exe|-m\s+pip)\s+(?:un)?install`,
    String.raw`(?:HKCU|HKLM|HKEY_\w+|Env|Cert|Registry):?[:\\/]`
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
/** 커밋 글을 여러 줄로 적는 흔한 모양: 글을 그대로 넘길 뿐이다 */
const COMMIT_TEXT = /(\bgit\s+commit\s[^;&|$]*-m\s+)"\$\(cat\s+<<\s*'\w+'/g
/** 값을 알 수 있는 변수: 같은 명령에서 정한 것(그 값도 함께 본다)과 셸의 번호·상태 */
const VARIABLE = /\$(?:env:)?\{?([A-Za-z_]\w*)/gi
const KNOWN_VARIABLES: readonly string[] = ['pwd', '_', 'null', 'true', 'false', 'lastexitcode']
/** 인자 없는 cd는 홈 폴더로, cd -는 앞의 폴더로 간다. 변수나 다른 명령의 답으로 옮기면 어디인지 알 수 없다 */
const BLIND_MOVE = /(?:^|[;&|({\n]\s*)(?:cd|chdir|pushd|sl|set-location|push-location)(?:\s+-)?\s*(?:$|[;&|)}\n]|\s["']?[$`])/i

/** 링크를 따라간 곳이 프로젝트 폴더나 그 안인지 */
export function isInsideProject(projectPath: string, path: string): boolean {
  // 네트워크 폴더는 있는지 보기만 해도 그 서버에 접속한다
  if (/^[\\/]{2}/.test(path) && !/^[\\/]{2}/.test(projectPath)) return false
  const [root, real] = [projectPath, path].map((at) => nearestRealPath(at, realPathOf) ?? (IS_MAC ? null : at))
  if (root === null || real === null) return false
  const relative = hostPath.relative(nameForm(root), nameForm(real))
  return !hostPath.isAbsolute(relative) && relative.split(/[\\/]/)[0] !== '..'
}

/** 낱말이 가리킬 수 있는 경로. 경로로 볼 수 없으면 null */
function pathOf(word: string, shell: ShellKind): string | null {
  const text = word.replace(/^file:\/\/(?:localhost)?/i, '').replace(/^(?:@|-[A-Za-z]+(?=[~/\\]|\.\.))/, '')
  if (!text || /^[a-z][\w+.-]+:\/\//i.test(text)) return null
  if (/^~(?:[\\/]|$)/.test(text)) return join(homedir(), text.slice(1))
  // ~다른사람
  if (/^~[A-Za-z]/.test(text)) return hostPath.resolve('/')
  if (shell === 'gitbash' && /^\/[a-z](?:\/|$)/i.test(text)) return text.replace(/^\/([a-z])/i, '$1:/').replace(/:\/$/, ':/')
  // Windows에서 /s 같은 것은 옵션이다
  if (!IS_MAC && shell !== 'gitbash' && /^\/[^\\/]*$/.test(text)) return null
  if (!IS_MAC && shell === 'gitbash' && /^\/(?:tmp|usr|etc|bin|home|mnt|proc|var|opt|dev)(?:\/|$)/.test(text)) return hostPath.resolve('/')
  // 맨 위에 그런 폴더가 없으면 경로가 아니라 글이다 (/api/users)
  if (/^[\\/](?![\\/])/.test(text) && !existsSync(`${hostPath.resolve('/')}${text.split(/[\\/]/)[1]}`)) return null
  return text
}

function hasUnknownVariable(command: string): boolean {
  const isSet = (name: string): boolean => new RegExp(String.raw`(?:^|[\s;&|(])(?:\$(?:env:)?)?${name}\s*=|\b(?:for|foreach)\s*\(?\s*\$?${name}\s+in\b`, 'i').test(command)
  return [...command.matchAll(VARIABLE)].some(([, name]) => !KNOWN_VARIABLES.includes(name.toLowerCase()) && !isSet(name))
}

/** 별표가 든 낱말이 밖으로 나갈 수 있는지: 맨 위 폴더·점으로 시작하는 이름을 가리거나, 그 폴더에 밖을 가리키는 링크가 있다 */
function globLeaves(word: string, folder: string, projectPath: string): boolean {
  const at = word.replaceAll('$?', '').search(/[*?[]/)
  if (at < 0) return false
  if (/(?:^|[\\/])\.[^\\/\w]*[*?[]/.test(word) || /^(?:[A-Za-z]:)?[\\/][^\\/]*[*?[]/.test(word)) return true
  const base = hostPath.resolve(folder, word.slice(0, at).replace(/[^\\/]*$/, '') || '.')
  if (!isInsideProject(projectPath, base)) return true
  const pattern = word.slice(0, at).replace(/^.*[\\/]/, '') + word.slice(at).split(/[\\/]/)[0]
  // [ ] 묶음은 풀지 않고 맞는 것으로 본다
  const matcher = pattern.includes('[') ? /^/ : new RegExp(`^${pattern.replace(/[.+^${}()|\\\]]/g, '\\$&').replace(/\*+/g, '.*').replaceAll('?', '.')}$`, 'i')
  try {
    return readdirSync(base, { withFileTypes: true }).some((entry) => entry.isSymbolicLink() && matcher.test(entry.name) && !isInsideProject(projectPath, join(base, entry.name)))
  } catch {
    // 없는 폴더: 맞는 파일도 없다
    return existsSync(base)
  }
}

/** 적힌 프로젝트 경로를 . 으로 바꾼 명령. 이름이 이어지는 다른 폴더(shop과 shop2)는 바꾸지 않는다 */
function withoutProject(command: string, projectPath: string): string {
  const names = [...new Set([projectPath, projectPath.replaceAll('\\', '/')])]
  return names.reduce((text, name) => text.split(name).reduce((left, right) => `${left}${/^(?:[\\/"'\s;&|)]|$)/.test(right) ? '.' : name}${right}`), command)
}

/** 명령에 적힌 것이 프로젝트 밖을 건드리는지. folders: 셸이 있을 수 있는 폴더들 */
export function commandLeavesProject(command: string, shell: ShellKind, projectPath: string, folders: readonly string[] = [projectPath]): boolean {
  if (folders.some((folder) => !isInsideProject(projectPath, folder))) return true
  if (OUTSIDE_COMMAND.test(command) || VARIABLE_PATH.test(command) || BLIND_MOVE.test(command)) return true
  if (BLIND_COMMAND.test(command.replace(COMMIT_TEXT, '$1')) || hasUnknownVariable(command)) return true
  // 프로젝트의 전체 경로에는 빈칸이 있을 수 있으니, 나누기 전에 지금 폴더로 바꾼다. (그 뒤에 이어지는 .. 은 그대로 본다)
  const plain = withoutProject(command, projectPath).replace(/\$\{?PWD\}?(?=[\\/])/g, folders[0] === projectPath ? '.' : folders[0])
  // 맥에서는 : 로도 경로를 잇는다 (-v /a:/b). 따옴표로 묶은 이름의 빈칸은 나뉘어도 앞부분으로 알아본다
  // 따옴표나 \\ 를 끼워 넣은 이름(.""./a, \\~/a)은 셸이 읽는 대로 붙여서도 본다
  const joined = plain.replace(/["']/g, '')
  const forms = shell === 'powershell' || shell === 'cmd' ? [plain, joined] : [plain, joined, joined.replace(/\\(.)/g, '$1')]
  const separators = IS_MAC ? /[\s"'`;|&(){}=,<>]+|:(?!\/\/)/ : /[\s"'`;|&(){}=,<>]+/
  const words = [...new Set(forms.flatMap((form) => form.split(separators)))].filter(Boolean)
  if (words.length > MAX_WORDS) return true
  return words.some((word) => {
    if (DEVICES.test(word)) return false
    if (/^~[+\-\d]/.test(word) || folders.some((folder) => globLeaves(word, folder, projectPath))) return true
    const path = pathOf(word, shell)
    return path !== null && folders.some((folder) => !isInsideProject(projectPath, hostPath.resolve(folder, path)))
  })
}

/** 모르는 도구(MCP 등)의 입력에서 전체 경로로 보이는 글들 */
function pathsIn(value: unknown): string[] {
  if (typeof value === 'string') return /^(?:~(?:[\\/]|$)|file:\/\/|[A-Za-z]:[\\/]|[\\/]|\.\.(?:[\\/]|$))/.test(value) && !value.includes('\n') ? [value] : []
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(pathsIn) : []
}

/** 도구 요청이 프로젝트 밖을 건드리는지. 알아볼 수 없으면 참 */
export function toolLeavesProject(toolName: string, input: unknown, projectPath: string, shell: ShellKind, folders: readonly string[] = [projectPath]): boolean {
  const fields = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  if (CLAUDE_SHELL_TOOLS.includes(toolName)) return typeof fields.command !== 'string' || fields.dangerouslyDisableSandbox === true || commandLeavesProject(fields.command, shell, projectPath, folders)
  if (WEB_TOOLS.includes(toolName)) return false
  const isOutside = (text: string): boolean => {
    const path = pathOf(text.trim(), shell)
    return path !== null && !isInsideProject(projectPath, hostPath.resolve(projectPath, path))
  }
  if (!Object.hasOwn(PATH_FIELDS, toolName)) return pathsIn(input).some(isOutside)
  const path = fields[PATH_FIELDS[toolName]]
  // 찾는 도구는 경로를 적지 않으면 프로젝트 폴더를 본다
  if (path === undefined) return !['Glob', 'Grep', 'LS'].includes(toolName) || (toolName === 'Glob' && pathsIn(fields.pattern).some(isOutside))
  if (typeof path !== 'string') return true
  const isAbsolute = hostPath.isAbsolute(path.trim())
  return (isAbsolute ? !isInsideProject(projectPath, path.trim()) : isOutside(path)) || (toolName === 'Glob' && (pathsIn(fields.pattern).some(isOutside) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(String(fields.pattern))))
}

/** Gemini(agy)의 규칙은 켤 때 정해져 파일을 볼 수 없다: 글자로만 고른다 (Go 정규식, 앞뒤를 볼 수 없다). 밖일 수 있으면 agy가 묻는다 */
export const OUTSIDE_LINE_BODY = [
  String.raw`(?:^|[\s"'\x60=(,<>@])(?:~|\.["'*?[]|\.\.(?:[\\/\s"']|$)|[\\/](?:[A-Za-z\\/"'*?[\s]|$)|[A-Za-z]:[\\/])`,
  String.raw`:(?:~|[\\/][A-Za-z])`,
  String.raw`[\\/]\.\.(?:[\\/\s"']|$)`,
  String.raw`\$(?:env:)?\{?\w+|%\w+%`,
  String.raw`(?:^|[;&|\s])(?:cd|chdir|pushd|sl|set-location)\s*(?:$|[;&|$\x60-])`,
  OUTSIDE_COMMAND.source,
  BLIND_COMMAND.source
].join('|')
