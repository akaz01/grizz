// 고치면 "묻는 규칙" 자체가 바뀌는 곳: AI의 허락 설정과 hook, npm이 어디에 설치할지, git이 저절로 돌리는 명령.
// 여기를 묻지 않고 고치게 두면 다음 일부터는 프로젝트 밖의 일도 묻지 않게 만들 수 있다. 읽는 것은 묻지 않는다.
import { readFileSync, statSync } from 'node:fs'
import { foldName, hostPath, nearestRealPath, realPathOf, withoutTail } from '../hostPath'
import { gitParts } from './commandWords'

const SETTINGS = /^(?:\.claude|\.codex|\.gemini|[._]agents?|\.mcp\.json|\.npmrc)$/
/**
 * .git 안에서 고쳐도 명령이 돌지 않는 것. 나머지는 모두 설정으로 본다: commondir는 다른 폴더의 config를 읽게 하고,
 * git-rebase-todo와 sequencer는 적힌 명령을 돌린다 (Windows에서 확인). 끝이 .lock인 것은 git이 읽지 않는다
 */
const GIT_PLAIN = /^(?:.*\.lock|commit_editmsg|merge_msg|squash_msg|orig_head|fetch_head|description|gc\.log)$/
export const isPlainGitName = (name: string): boolean => GIT_PLAIN.test(name.toLowerCase())
/** 이보다 큰 패치는 다 보지 않고 묻는다 */
const MAX_PATCH_BYTES = 1024 * 1024
/** 패치에서 고칠 파일을 적는 줄 */
const PATCH_HEADER = /^(?:diff |index |--- |\+\+\+ |rename |copy |new |old |similarity |Index:|\*\*\* )/
/** 링크 만들기(120000)와, 보통 글자를 숫자로 가린 이름(\056claude) */
const PATCH_HIDING = /\b120000\b|\\(?:0[4-7][0-7]|1[0-7][0-7])/

const partsOf = (path: string): string[] => path.split(/[\\/]+/).map((part) => withoutTail(foldName(part).toLowerCase()))

const areSettings = (parts: readonly string[]): boolean =>
  parts.some((part, index) => {
    const next = parts[index + 1]
    // 일꾼의 별도 작업 폴더는 설정이 아니다
    if (part === '.claude') return next !== 'worktrees'
    if (part === '.git') return !isPlainGitName(parts.at(-1) ?? '') || next === undefined
    return SETTINGS.test(part)
  })

export const isSettingsName = (name: string): boolean => SETTINGS.test(partsOf(name)[0])

/** 프로젝트 안의 그 경로가 (링크를 따라간 곳까지) 그런 설정인지 */
export function isSettingsPath(projectPath: string, folder: string, path: string): boolean {
  const full = hostPath.resolve(folder, path)
  const real = nearestRealPath(full, realPathOf)
  const root = realPathOf(projectPath) ?? projectPath
  return [hostPath.relative(projectPath, full), ...(real === null ? [] : [hostPath.relative(root, real)])].some((relative) => areSettings(partsOf(relative)))
}

/** 링크를 따라가 보지 않고 글자로만 볼 때, 프로젝트에서 그 경로가 설정인지 */
export const namesSettings = (path: string): boolean => areSettings(partsOf(hostPath.normalize(path)))

/** .git 안인지. 괜찮은 이름이라도 링크를 만들어 넣으면 그 너머의 설정에 쓸 수 있다 */
export function isInGit(projectPath: string, path: string): boolean {
  const real = nearestRealPath(path, realPathOf)
  const root = realPathOf(projectPath) ?? projectPath
  return [hostPath.relative(projectPath, path), ...(real === null ? [] : [hostPath.relative(root, real)])].some((relative) => partsOf(relative).includes('.git'))
}

/** 패치 글이 그런 설정을 고치거나, 링크를 만들거나, 이름을 가렸는지 */
export const patchTouchesSettings = (text: string): boolean =>
  text.split(/\r?\n/).some((line) => PATCH_HEADER.test(line) && (PATCH_HIDING.test(line) || line.split(/[\s"]+/).some((word) => areSettings(partsOf(word)))))

/** 패치 파일의 글. 없거나 너무 커서 볼 수 없으면 null */
export function readPatch(path: string): string | null {
  try {
    const info = statSync(path)
    return info.isFile() && info.size <= MAX_PATCH_BYTES ? readFileSync(path, 'utf8') : null
  } catch {
    return null
  }
}

/** 명령을 돌리게 하는 git 설정 */
export const RUNNING_CONFIG = /^(?:.*\.hookspath|core\.(?:fsmonitor|sshcommand|askpass|pager|editor|gitproxy|worktree|attributesfile)|(?:include|includeif|filter|credential|pager|browser)\..*|diff\.external|protocol\.(?:ext\.)?allow|(?:merge|diff)tool\..*\.path|init\.templatedir|sequence\.editor|interactive\.difffilter|.*(?:command|hook)|.*\.(?:cmd|program|helper|textconv|driver|process|smudge|clean|receivepack|uploadpack|defaultkeycommand))$/i

/** 값이 ! 로 시작하면 셸 명령인 설정 */
const SHELL_VALUE = /^(?:alias|submodule)\./i
/** 뒤에 값이 오는 git config의 옵션 */
const CONFIG_VALUES: readonly string[] = ['--comment', '--file', '--blob', '--default', '--type', '--value', '--url']
/** git은 줄여 쓴 이름(--comm)도 듣는다 */
const takesValue = (arg: string): boolean => arg === '-f' || (arg.length > 3 && CONFIG_VALUES.some((name) => name.startsWith(arg)))

/** git config 가 저절로 도는 명령을 정하는지 */
function setsRunningConfig(given: readonly string[]): boolean {
  const args = given.filter((_arg, index) => !takesValue(given[index - 1] ?? ''))
  // 묶음의 이름을 바꾸면 평범한 이름으로 적은 값이 core.hooksPath 가 된다
  if (args.some((arg) => /^(?:rename-section|--ren[a-z-]*)$/.test(arg))) return true
  // 이름 뒤에 적은 list 나 --get 은 값이다
  const key = args.findIndex((arg) => !arg.startsWith('-'))
  if (/^(?:get|list|unset)$/.test(args[key] ?? '') || args.slice(0, key < 0 ? args.length : key).some((arg) => /^(?:--(?:get.*|list|unset.*|show-.*)|-l)$/.test(arg))) return false
  // 편집기로 설정을 연다
  if (args.some((arg) => /^(?:-e|--ed(?:it?)?|edit)$/.test(arg))) return true
  const plain = args.filter((arg) => !arg.startsWith('-') && arg !== 'set')
  return plain.some((arg, index) => index < plain.length - 1 && (RUNNING_CONFIG.test(arg) || (SHELL_VALUE.test(arg) && plain[index + 1].trim().startsWith('!'))))
}

/** 경로를 적지 않아도 그런 설정을 고칠 수 있는 git 명령인지. (메일로 된 패치는 글자를 바꿔 이름을 숨길 수 있다) */
export function gitTouchesSettings(args: readonly string[]): boolean {
  const { sub, rest } = gitParts(args)
  return sub === 'am' || (sub === 'config' && setsRunningConfig(rest)) || (/^(?:init|clone)$/.test(sub) && rest.some((arg) => arg.startsWith('--template')))
}

/** 뒤의 값이 패치 파일이 아닌 옵션 */
const PATCH_OPTIONS: Readonly<Record<string, RegExp>> = { git: /^(?:--(?:exclude|include|directory|whitespace)|-[pC])$/, patch: /^(?:-[dorBDzYFpV]|--(?:directory|output|reject-file|prefix|ifdef|suffix|fuzz|strip))$/ }

/** 패치 파일로 적은 이름들. 비었으면 표준 입력으로 받는다 */
export function patchNames(name: string, args: readonly string[]): string[] {
  const own = name === 'git' ? gitParts(args).rest : args
  const found = own.flatMap((arg, index) => {
    if (arg.startsWith('--input=')) return [arg.slice('--input='.length)]
    return arg.startsWith('-') || PATCH_OPTIONS[name]?.test(own[index - 1] ?? '') ? [] : [arg]
  })
  // patch 는 고칠 파일을 먼저 적고 패치 파일을 뒤에 적는다
  const isGiven = args.some((arg) => /^(?:-i|--input)/.test(arg))
  return name === 'patch' && !isGiven ? found.slice(1) : found
}

/** 패치를 적용하는 명령인지 */
export const appliesPatch = (name: string, args: readonly string[]): boolean => name === 'patch' || (name === 'git' && gitParts(args).sub === 'apply')
