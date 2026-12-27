// 명령 하나가 묻는 규칙이나 저절로 도는 명령을 정하는 설정(guardedSettings.ts)을 고칠 수 있는지 본다. (insideCommand.ts가 쓴다)
// 읽기만 하는 명령을 아는 대로 빼고, 나머지는 경로일 수 있는 낱말이 모두 고쳐질 수 있다고 본다. 찾을 글이나 커밋 글은 경로가 아니라 보지 않는다.
import { statSync } from 'node:fs'
import { win32 } from 'node:path'
import type { ShellKind } from '../../shared/ipc'
import type { ShellCommand, ShellWord } from '../../shared/shellWords'
import { globHitsSettings, holdsSettings, isSettingsPlace, listsSettings, type SettingsSearch } from './guardedSettings'
import { GIT_CHANGES } from './gitRules'
import { lookablePath, readOptions, type ProgramUse } from './optionSpec'
import { beforeWildcard, expandBraces, isAbsentName, splitList } from './projectPlace'
import { cmdletOf } from './windowsRules'

export interface Scene {
  project: string
  shell: ShellKind
  /** 셸이 있을 수 있는 폴더들 (git -C 까지 따라간 곳) */
  places: readonly string[]
}

export interface Program {
  name: string
  args: readonly string[]
}

const setOf = (text: string): ReadonlySet<string> => new Set(text.split(/\s+/))
/** 읽거나 이름만 보는 명령 */
const READERS = setOf(
  `cat head tail ls dir wc stat grep egrep fgrep rg diff cmp cut test [ basename dirname echo printf which type findstr more tree where mterm du realpath readlink md5sum sha1sum sha256sum
   get-content gc get-childitem gci select-string sls get-item gi test-path resolve-path get-filehash measure-object write-output write-host`
)
const GIT_READERS = setOf('status log diff show blame add commit ls-files ls-tree cat-file grep shortlog check-ignore rev-parse rev-list describe merge-base push fetch branch tag')
/** 별표로 적은 곳에 쓰거나 그것을 지우는 명령. 나머지(prettier 등)의 별표는 고를 파일일 뿐이다 */
const WRITERS = setOf(
  `cp mv tee touch sed copy move ren rename cpi mi rni ni sc ac clc set-content add-content clear-content out-file copy-item move-item rename-item new-item export-csv tee-object
   rm del erase rd rmdir ri remove-item`
)
const REMOVERS = setOf('rm del erase rd rmdir ri remove-item')
/** 만들어 낸 것이라 통째로 지우는 일이 흔한 폴더: 아주 커서 속을 다 볼 수 없고, 고칠 설정이 들지 않는다 */
const BUILT_FOLDERS = setOf('node_modules dist build out target coverage bin obj .next .nuxt .turbo .cache .vite .parcel-cache .pytest_cache __pycache__ .venv venv tmp temp test-results playwright-report')
const RENAMERS = setOf('ren rename rni rename-item')
/** 옮기면 원래 자리의 것이 없어진다 */
const MOVERS = setOf('mv move mi move-item')
/** 뒤의 값이 빼놓을 이름인 옵션 */
const LEAVES_OUT = /^--(?:ignore-pattern|ignore-path|ignore|exclude)$/
/** 값을 받는 PowerShell의 목록 옵션 */
const LIST_OPTIONS = /^-(?:exclude|depth|erroraction|ea|destination|newname|encoding)$/i

/** 앞에 붙은 이름=값 과 npx 를 뗀 프로그램 */
export function programOf(words: readonly ShellWord[]): Program {
  const texts = words.map(({ text }) => text)
  const at = texts.findIndex((text) => !/^[A-Za-z_]\w*\+?=/.test(text))
  const [head = '', ...args] = at < 0 ? [] : texts.slice(at)
  const name = win32.basename(head).toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '')
  if (name !== 'npx' && name !== 'bunx') return { name, args }
  const tool = args.findIndex((text) => !text.startsWith('-'))
  return tool < 0 ? { name, args } : { name: args[tool].toLowerCase(), args: args.slice(tool + 1) }
}

/** git의 하위 명령과 그 뒤 */
export function gitParts(args: readonly string[]): { sub: string; rest: readonly string[] } {
  const at = args.findIndex((text, index) => !text.startsWith('-') && args[index - 1] !== '-C')
  return at < 0 ? { sub: '', rest: [] } : { sub: args[at], rest: args.slice(at + 1) }
}

const has = (args: readonly string[], shape: RegExp): boolean => args.some((arg) => shape.test(arg))
/** 옵션이 아닌 이름의 수. - (표준 입력)와 숫자뿐인 이름도 이름이다. valued: 뒤에 값이 오는 옵션 */
const countNames = (args: readonly string[], valued = /(?!)/): number => args.filter((arg, index) => (arg === '-' || !arg.startsWith('-')) && !valued.test(args[index - 1] ?? '')).length

function isReadingGit(args: readonly string[]): boolean {
  const { sub, rest: given } = gitParts(args)
  // -- 뒤는 옵션처럼 보여도 파일 이름이다
  const end = given.indexOf('--')
  const rest = end < 0 ? given : given.slice(0, end)
  if (sub === 'rm') return rest.includes('--cached')
  if (sub === 'restore') return has(rest, /^(?:--staged|-S)$/) && !has(rest, /^(?:--worktree|-[A-Za-z]*W)/)
  return GIT_READERS.has(sub) && !has(rest, /^--output/)
}

/** 설정을 적어도 바꾸지 않는 명령인지 */
export function isReader({ name, args }: Program): boolean {
  switch (name) {
    case 'git':
      return isReadingGit(args)
    case 'find':
      return !args.includes('-delete')
    case 'sed':
      return !has(args, /^-[nErsu]*i|^--in-place/)
    case 'sort':
      return !has(args, /^-[A-Za-z]*o|^--output/)
    // 둘째 이름은 쓰는 파일이다
    case 'uniq':
      return countNames(args, /^-[fsw]$/) <= 1
    case 'python':
    case 'python3':
    case 'py':
      return args[0] === '-m' && args[1] === 'json.tool' && countNames(args.slice(2)) <= 1
    case 'prettier':
      return !has(args, /^(?:--write|-[a-z]*w)/)
    default:
      return READERS.has(name)
  }
}

function isFolder(path: string | null): boolean {
  try {
    return path !== null && statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** 낱말 하나에 붙여 적은 이름들까지 */
function namesSettings(word: string, { project, shell, places }: Scene, isLoose: boolean): boolean {
  return (expandBraces(word) ?? [word]).some((name) =>
    [...new Set([name, ...name.split(/[\s=,;:"'@]+/)])].some((piece) => piece !== '' && places.some((folder) => !isAbsentName(folder, piece) && isSettingsPlace(project, folder, piece, shell, isLoose)))
  )
}

/** 고쳐질 수 있는 낱말들 */
function changedWords({ name, args }: Program, use: ProgramUse, { places, shell }: Scene): string[] {
  if (use.copies) {
    const { sources, target } = use.copies
    // 폴더에 넣으면 그 안에 같은 이름이 생긴다
    const isInto = /(?:^|[\\/])\.{0,2}[\\/]?$/.test(target) || places.some((folder) => isFolder(lookablePath(folder, target, shell)))
    const made = isInto ? sources.map((source) => win32.basename(source)).filter((base) => !/^\.{0,2}$/.test(base)) : []
    return [target, ...made.map((base) => `${target}/${base}`), ...(MOVERS.has(name) ? sources : [])]
  }
  // 같은 이름을 다른 옵션에도 적을 수 있다(--outputFile x --exclude x): 적은 만큼만 하나씩 뺀다
  const leftOut = [...(use.script === undefined ? [] : [use.script]), ...args.filter((_arg, index) => LEAVES_OUT.test(args[index - 1] ?? ''))]
  const words = [...use.words]
  for (const word of leftOut) if (words.includes(word)) words.splice(words.indexOf(word), 1)
  // 새 이름은 원래 파일이 있는 폴더에 생긴다
  return RENAMERS.has(name) ? [...words, ...words.flatMap((from) => words.map((to) => win32.join(win32.dirname(from), to)))] : words
}

interface Listing {
  folder: string
  /** 이 무늬에 맞는 이름만. null이면 모두 */
  patterns: readonly string[] | null
  isRecursive: boolean
}

/** Get-ChildItem, Get-Item, Remove-Item, del 의 인자가 고르는 파일들 */
function listingsOf(args: readonly string[], shell: ShellKind): Listing[] {
  const paths: string[] = []
  const filters: string[] = []
  let isRecursive = false
  for (let at = 0; at < args.length; at++) {
    const text = args[at]
    if (shell === 'cmd' && text.startsWith('/')) isRecursive ||= /\/s/i.test(text)
    else if (/^-(?:filter|include)$/i.test(text)) filters.push(...(args[++at] ?? '*').split(','))
    else if (LIST_OPTIONS.test(text)) at++
    else if (/^-(?:r|s$|depth)/i.test(text)) isRecursive = true
    else if (!text.startsWith('-')) paths.push(...(splitList(text, shell) ?? ['.']))
  }
  const given = filters.length > 0 ? filters : null
  return (paths.length > 0 ? paths : ['.']).flatMap((path): Listing[] => {
    const last = path.split(/[\\/]+/).pop() ?? ''
    const folder = beforeWildcard(path)
    // 가운데의 별표는 어느 폴더든 될 수 있다
    if (folder !== path) return [{ folder, patterns: [...filters, last], isRecursive: isRecursive || win32.join(folder, last) !== win32.normalize(path) }]
    const whole: Listing = { folder: path, patterns: given, isRecursive }
    // -Recurse 나 /s 와 함께 적은 이름은 그 아래 모든 폴더에서 찾는다
    return isRecursive && !/^\.{0,2}$/.test(last) ? [whole, { folder: win32.dirname(path), patterns: [last], isRecursive }] : [whole]
  })
}

/** `find … -delete` 가 지울 수 있는 이름의 무늬. 모르면 null (무엇이든) */
function deletedNames(args: readonly string[]): string[] | null {
  const parts: string[][] = [[]]
  for (const [index, arg] of args.entries()) {
    if (arg === '-o' || arg === '-or') parts.push([])
    // 묶음을 뒤집으면 적지 않은 모든 이름이다
    else if (/^(?:!|-not)$/.test(arg) && args[index + 1] === '(') return null
    else if (/^-i?name$/.test(arg) && !/^(?:!|-not)$/.test(args[index - 1] ?? '')) parts[parts.length - 1].push(args[index + 1] ?? '*')
  }
  // 이름을 적지 않은 갈래가 하나라도 있으면 무엇이든 지운다
  return parts.every((names) => names.length > 0) ? parts.flat() : null
}

/** 이름을 적지 않고 고른 파일들(find -delete, 앞의 목록, del /s) 가운데 설정이 있는지 */
function picksSettings({ name, args }: Program, piped: readonly (readonly ShellWord[])[], { project, shell, places }: Scene): boolean {
  const lists = (listings: readonly Listing[], match: SettingsSearch['match'] = 'name'): boolean =>
    listings.some(({ folder, patterns, isRecursive }) =>
      places.some((place) => {
        const path = lookablePath(place, folder, shell)
        return path !== null && listsSettings(project, path, { patterns, isRecursive: isRecursive || match !== 'name', match })
      })
    )
  if (name === 'find' && shell === 'gitbash') {
    const end = args.findIndex((arg) => /^[-!(]/.test(arg))
    const folders = args.slice(0, end < 0 ? args.length : end)
    const patterns = deletedNames(args.slice(folders.length))
    return lists((folders.length > 0 ? folders : ['.']).map((folder) => ({ folder, patterns, isRecursive: true })))
  }
  if (shell === 'gitbash') return false
  const isPiped = piped.length > 0 && shell === 'powershell' && cmdletOf(name) !== undefined && ['get-childitem', 'get-item'].includes(cmdletOf(piped[0][0]?.text ?? '') ?? '')
  if (isPiped) {
    const listings = listingsOf(piped[0].slice(1).map(({ text }) => text), shell)
    // 고른 폴더를 통째로 지우거나 옮긴다
    const isWhole = listings.some(({ isRecursive }) => isRecursive) ? 'any' : 'first'
    if (MOVERS.has(name) || args.some((arg) => /^-r/i.test(arg)) ? lists(listings, isWhole) : false) return true
    // 폴더가 아니라 설정 파일 하나를 바로 고를 수도 있다
    if (lists(listings) || listings.some(({ folder }) => places.some((place) => isSettingsPlace(project, place, folder, shell)))) return true
  }
  if (shell === 'cmd') return ['del', 'erase'].includes(name) && lists(listingsOf(args, shell).filter(({ isRecursive }) => isRecursive))
  // 적은 폴더를 통째로 지우는 것(Remove-Item dist -Recurse)은 이름으로 이미 보았다
  return cmdletOf(name) === 'remove-item' && lists(listingsOf(args, shell).filter(({ patterns, isRecursive }) => isRecursive && patterns !== null), 'any')
}

/** 폴더째 지우면 함께 지워지는 설정이 속에 있는지 */
function removesSettings(words: readonly string[], { project, shell, places }: Scene): boolean {
  return words.some((word) =>
    (splitList(word, shell) ?? ['.']).some((path) => {
      const last = path.split(/[\\/]+/).filter(Boolean).pop() ?? ''
      if (last.startsWith('-') || BUILT_FOLDERS.has(last.toLowerCase())) return false
      const folder = beforeWildcard(path)
      const isWild = folder !== path
      return places.some((place) => {
        const full = lookablePath(place, folder, shell)
        // 별표가 가운데에 있으면(docs/*/x) 어느 폴더든 될 수 있다
        const isLast = win32.join(folder, last) === win32.normalize(path.replace(/[\\/]+$/, ''))
        return full !== null && listsSettings(project, full, { patterns: isWild ? [last] : null, isRecursive: true, match: isWild && isLast ? 'first' : 'any', skipsGit: true, seesDots: shell !== 'gitbash' })
      })
    })
  )
}

/** 저장소에 담지 않은 파일을 모두 치우는 git 명령(clean, stash -u)이 설정까지 치우는지 */
function sweepsSettings(args: readonly string[], { project, places }: Scene): boolean {
  const { sub, rest } = gitParts(args)
  if (sub !== 'clean' && sub !== 'stash') return false
  // 값(-e n)이나 -- 뒤의 이름을 옵션으로 잘못 읽지 않게, 규칙과 똑같이 읽는다
  const read = readOptions(rest.map((text) => ({ text, isQuoted: false, isExpanded: false })), GIT_CHANGES[sub])
  if (!read) return true
  const has = (...names: readonly string[]): boolean => names.some((name) => read.given.has(name))
  const isStash = sub === 'stash'
  if (isStash ? !has('-u', '-a', '--include-untracked', '--all') || !['push', 'save', undefined].includes(read.names[0]) : has('-n', '--dry-run')) return false
  const specs = (isStash ? read.names.slice(1) : read.names).map((word) => ({ name: plainPathspec(word), isFromTop: word.startsWith(':') })).filter(({ name }) => name !== '')
  // 적지 않았거나 뺄 것만 적었으면 전체다. stash는 어디서 하든 저장소 전체를 본다
  const folders = specs.length > 0 ? specs.flatMap(({ name, isFromTop }) => (isFromTop ? [project] : places).map((place) => win32.resolve(place, beforeWildcard(name)))) : isStash ? [project] : places
  return folders.some((folder) => listsSettings(project, folder, { patterns: null, isRecursive: true, skipsGit: true }))
}

/** git이 경로 앞의 표기(:/, :(top), :!)를 뗀 이름. 빼라는 표기면 빈 글 */
function plainPathspec(word: string): string {
  const mark = /^:(?:\(([^)]*)\)|([!^/]+))/.exec(word)
  if (!mark) return word
  return /exclude|[!^]/.test(mark[1] ?? mark[2]) ? '' : word.slice(mark[0].length)
}

/** git의 별표는 점으로 시작하는 폴더 속에도 맞고, git rm과 git mv는 폴더 속을 모두 지우거나 옮긴다 */
function pathspecHitsSettings({ args }: Program, words: readonly string[], { project, shell, places }: Scene): boolean {
  const { sub } = gitParts(args)
  const given = words.map((word) => ({ name: plainPathspec(word), isFromTop: word.startsWith(':') })).filter(({ name }) => name !== '')
  // 뺄 것만 적으면 나머지 전부다
  const specs = given.length === 0 && words.length > 0 ? [{ name: '.', isFromTop: true }] : given
  // git mv 의 맨 뒤는 받는 곳이다
  const isWhole = (index: number): boolean => sub === 'rm' || (sub === 'mv' && index < specs.length - 1)
  return specs.some(({ name, isFromTop }, index) =>
    (isFromTop ? [...places, project] : places).some((place) => {
      const isWild = /[*?[]/.test(name)
      const path = lookablePath(place, beforeWildcard(name), shell)
      if (path === null || (!isWild && isSettingsPlace(project, place, name, shell))) return true
      return (isWild || isWhole(index)) && listsSettings(project, path, { patterns: isWild ? [name.split('/').pop() ?? '*'] : null, isRecursive: true, match: 'any', skipsGit: true })
    })
  )
}

/** 설정을 고칠 수 있으면 참. use: 경로로 확인할 것들 (파일로 잇기만 하면 null) */
export function touchesSettings(command: ShellCommand, use: ProgramUse | null, piped: readonly (readonly ShellWord[])[], outer: Scene): boolean {
  if (command.files.some((file) => namesSettings(file, outer, true))) return true
  const program = programOf(command.words)
  if (!use || isReader(program)) return false
  const { project, shell } = outer
  const scene = use.folder === undefined ? outer : { ...outer, places: outer.places.map((folder) => win32.resolve(folder, use.folder ?? '.')) }
  if (scene.places.some((folder) => isSettingsPlace(project, folder, '.', shell))) return true
  const isWriter = WRITERS.has(program.name)
  // 이름 바꾸기는 둘만 받는다. 더 많으면 무엇을 하는지 모른다
  if (RENAMERS.has(program.name) && use.words.length > 2) return true
  const words = changedWords(program, use, scene)
  if (words.some((word) => namesSettings(word, scene, isWriter))) return true
  if (program.name === 'git' && (pathspecHitsSettings(program, use.words, scene) || sweepsSettings(program.args, scene))) return true
  if (REMOVERS.has(program.name) && removesSettings(use.words, scene)) return true
  if (program.name === 'git' && words.some((word) => /[*?[]/.test(word) && /settings|claude|codex|gemini|agent|mcp|npmrc/i.test(word))) return true
  if (shell !== 'gitbash' && isWriter && use.words.some((word) => (splitList(word, shell) ?? []).some((path) => scene.places.some((folder) => globHitsSettings(project, folder, path))))) return true
  // 폴더째 옮기거나 베끼면 속의 설정도 함께 간다
  const sources = use.deep && isWriter ? (use.copies?.sources ?? (RENAMERS.has(program.name) ? use.deep : [])) : []
  if (sources.some((source) => (splitList(source, shell) ?? ['.']).some((path) => scene.places.some((folder) => holdsSettings(win32.resolve(folder, beforeWildcard(path))))))) return true
  return picksSettings(program, piped, scene)
}
