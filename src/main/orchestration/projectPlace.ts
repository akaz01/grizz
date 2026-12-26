// 경로가 프로젝트 폴더 안을 가리키는지 본다. 링크(정션·심볼릭 링크)를 따라가고, 어디인지 모르면 안이 아니다.
import { lstatSync, readdirSync, realpathSync, type Dirent } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { dirname, win32 } from 'node:path'
import type { ShellKind } from '../../shared/ipc'
import { couldMatch, isSameOrInside } from './readOnlyCommand'

/** 셸이 있을 수 있는 폴더들. null: 알 수 없다 */
export type Places = readonly string[] | null

export interface Where {
  project: string
  /** 상대 경로의 기준이 될 수 있는 폴더들: 모두에서 안이어야 안이다 */
  places: readonly string[]
  shell: ShellKind
}

/** 별표에 맞는 이름을 훑는 최대 수 */
const MAX_MATCHES = 5000
/** 링크가 있는지 폴더 속을 훑는 최대 수 */
const MAX_ENTRIES = 20_000
/** agy를 켤 때 링크를 찾으며 훑는 최대 수 (기다리지 않고 뒤에서 훑으므로 넉넉히) */
const MAX_LAUNCH_ENTRIES = 200_000
/** 규칙에 적을 수 있는 링크의 수 */
const MAX_LINKS = 100
/** {a,b}를 펼친 이름의 최대 수 */
const MAX_NAMES = 200
const NODE_MODULES = 'node_modules'
/** 없는 파일이라는 오류 (이름으로 쓸 수 없는 글자가 든 것 포함) */
const MISSING: readonly string[] = ['ENOENT', 'ENOTDIR', 'EINVAL', 'ENAMETOOLONG']

const SEPARATORS = /[\\/]+/
const WILDCARD = /[*?]|\[[^\]]*\]/
/** 셸이나 프로그램이 다른 곳으로 바꿔 읽는 앞머리: 홈 폴더(~), %이름%, $HOME, $env:이름, ${이름} */
const EXPANDED_START = /^(?:~|%[^%\\/]+%|\$(?:HOME|env:|\{|PWD|PROFILE))/i
/** 어느 곳에 있든 환경 변수로 읽힐 수 있는 것 */
const VARIABLE = /%[A-Za-z_][\w()]+%|\$(?:HOME|PROFILE|PSHOME|env:)|\$\{/i
/** 글을 코드로 불러오는 주소(data:text/javascript,…)와, JSON이 다른 글자로 푸는 \\u002e */
const HIDDEN_CODE = /(?:^|[^\w])data:[^\s,]*,|\\u[0-9a-f]{4}/i
/** 셸마다 아무 데도 아닌 곳 */
const NOWHERE: Readonly<Record<ShellKind, RegExp>> = { gitbash: /^\/dev\/null$/, powershell: /^nul$/i, cmd: /^nul$/i }

/**
 * 링크를 따라간 실제 위치. 아직 없는 파일이면 있는 폴더까지만 따라간다.
 * 끊어진 링크이거나 볼 수 없는 곳이면 null: 거기에 쓰면 링크가 가리키는 밖에 파일이 생긴다.
 */
export function realLocation(path: string): string | null {
  const missing: string[] = []
  for (let current = path; ; current = dirname(current)) {
    try {
      return win32.join(realpathSync.native(current), ...missing)
    } catch {
      if (exists(current) !== false) return null
      if (dirname(current) === current) return path
      missing.unshift(win32.basename(current))
    }
  }
}

/** 링크 자신이라도 있는지. 알 수 없으면 null */
function exists(path: string): boolean | null {
  try {
    lstatSync(path)
    return true
  } catch (error) {
    return MISSING.includes((error as NodeJS.ErrnoException).code ?? '') ? false : null
  }
}

/** 전체 경로가 프로젝트 안인지 (글자로도, 링크를 따라간 실제 위치로도) */
export function isInsideProject(project: string, full: string): boolean {
  const realProject = realLocation(project)
  if (!realProject || (!isSameOrInside(project, full) && !isSameOrInside(realProject, full))) return false
  const real = realLocation(full)
  return real !== null && isSameOrInside(realProject, real)
}

/** `..` 를 실제 폴더에서 하나씩 따라간 위치: 링크 안의 `..` 는 링크가 가리키는 곳의 위 폴더다 */
function walkedLocation(folder: string, path: string): string | null {
  const root = win32.parse(path).root
  let current = root ? win32.resolve(root) : realLocation(folder)
  for (const part of path.slice(root.length).split(SEPARATORS)) {
    if (current === null) return null
    if (part === '' || part === '.') continue
    current = part === '..' ? win32.dirname(current) : realLocation(win32.join(current, part))
  }
  return current
}

const isNetwork = (path: string): boolean => /^[\\/]{2}/.test(path)

/** 셸이 읽는 경로를 Windows 경로로. 어디인지 정할 수 없으면 null */
function windowsPath(raw: string, { shell, project }: Where): string | null {
  if (raw.includes('\0') || EXPANDED_START.test(raw)) return null
  // Git Bash는 C:/work 를 /c/work 로도 적는다. 그 밖의 / 는 Git이 깔린 폴더다
  const path = shell === 'gitbash' ? raw.replace(/^\/([a-z])(?=\/|$)/i, '$1:/') : raw
  if (shell === 'gitbash' && path.startsWith('/') && !isNetwork(path)) return null
  // 네트워크 폴더(\\서버)는 있는지 보기만 해도 그 서버에 접속한다
  if (isNetwork(path) && !(isNetwork(project) && isSameOrInside(project, win32.resolve(path)))) return null
  // C:a.txt 는 그 드라이브에서 마지막에 있던 폴더가 기준이다
  if (/^[a-z]:(?![\\/])/i.test(path)) return null
  // 빈칸이 붙은 .. 는 프로그램마다 다르게 읽는다 (Go의 ./... 은 이름일 뿐이다)
  return path.split(SEPARATORS).some((part) => /^\.\.[. ]* [. ]*$/.test(part)) ? null : path
}

/** 경로 하나가 프로젝트 안인지. 별표가 있으면 맞는 이름까지 본다 */
export function isPathInside(raw: string, where: Where): boolean {
  if (NOWHERE[where.shell].test(raw)) return true
  // PowerShell은 경로 속의 ` 를 이스케이프로 읽는다
  if (where.shell === 'powershell' && raw.includes('`')) return false
  const path = windowsPath(raw, where)
  if (path === null || where.places.length === 0) return false
  const isUpward = path.split(SEPARATORS).includes('..')
  return where.places.every((folder) => {
    if (!isInsideProject(where.project, win32.resolve(folder, path))) return false
    const walked = isUpward ? walkedLocation(folder, path) : ''
    if (walked === null || (walked && !isInsideProject(where.project, walked))) return false
    return !WILDCARD.test(path) || isGlobInside(path, folder, where.project)
  })
}

/** 별표에 맞는 이름 가운데 밖을 가리키는 링크가 없는지 */
function isGlobInside(path: string, folder: string, project: string): boolean {
  const parts = path.split(SEPARATORS)
  const first = parts.findIndex((part) => WILDCARD.test(part))
  const rest = parts.slice(first)
  if (rest.includes('..') || rest.some((part) => part.startsWith('.') && WILDCARD.test(part) && couldMatch(looser(part), '..'))) return false
  let left = MAX_MATCHES
  const isBare = first === 0
  const walk = (base: string, [part, ...after]: readonly string[]): boolean => {
    if (part === undefined || part === '') return true
    if (!WILDCARD.test(part)) {
      const next = win32.join(base, part)
      return isInsideProject(project, next) && walk(next, after)
    }
    for (const entry of entriesOf(base) ?? []) {
      if (--left < 0) return false
      if (!couldMatch(looser(part), entry.name)) continue
      // 펼친 이름이 - 로 시작하면 프로그램은 옵션으로 읽는다
      if (isBare && entry.name.startsWith('-')) return false
      const next = win32.join(base, entry.name)
      if (entry.isSymbolicLink() && !isInsideProject(project, next)) return false
      if (after.length > 0 && !entry.isFile() && !walk(next, after)) return false
    }
    return true
  }
  // 앞이 비어 있으면(/로 시작) 맨 위 폴더이므로 이미 밖이다
  return walk(win32.resolve(folder, parts.slice(0, first).join('\\') || '.'), rest)
}

/** 글자를 고르는 묶음([ab])은 아무 글자로 본다 */
const looser = (part: string): string => part.replace(/\[[^\]]*\]/g, '*')

/** 폴더 속의 이름들. 폴더가 아니거나 없으면 null */
function entriesOf(folder: string): Dirent[] | null {
  try {
    return readdirSync(folder, { withFileTypes: true })
  } catch {
    return null
  }
}

/**
 * 폴더 속 어디엔가 밖을 가리키는 링크가 있는지. 링크를 따라 들어가는 명령(cp -r, -Recurse, git add)이 밖까지 읽게 된다.
 * 다 훑지 못하면 있다고 본다. node_modules 는 꾸러미 폴더까지만 본다: 속은 아주 많고, 링크는 맨 위에 걸린다.
 */
export function leadsOutside(folder: string, project: string, skipsModules = false): boolean {
  let left = MAX_ENTRIES
  const pending: { path: string; depth: number | null }[] = [{ path: folder, depth: null }]
  for (let next = pending.pop(); next; next = pending.pop()) {
    const { path, depth } = next
    const entries = entriesOf(path)
    if (!entries) {
      if (exists(path) === false || isFile(path)) continue
      return true
    }
    for (const entry of entries) {
      if (--left < 0) return true
      const inner = win32.join(path, entry.name)
      const isModules = entry.name.toLowerCase() === NODE_MODULES
      if (isModules && skipsModules) continue
      if (entry.isSymbolicLink()) {
        if (!isInsideProject(project, inner)) return true
      } else if (entry.isDirectory()) {
        if (isModules) pending.push({ path: inner, depth: 0 })
        else if (depth === null) pending.push({ path: inner, depth: null })
        else if (depth === 0 && entry.name.startsWith('@')) pending.push({ path: inner, depth: 1 })
      }
    }
  }
  return false
}

/** folder를 다루는 git 저장소가 프로젝트보다 위 폴더에서 시작하는지. 알 수 없으면 그렇다고 본다 */
export function isRepositoryAbove(folder: string, project: string): boolean {
  for (let current = realLocation(folder); current !== null; current = win32.dirname(current)) {
    if (exists(win32.join(current, '.git')) !== false) return !isInsideProject(project, current)
    if (win32.dirname(current) === current) return false
  }
  return true
}

/** 프로젝트에서 밖을 가리키는 링크들의 상대 경로. 다 훑지 못하거나 너무 많으면 null */
export async function findOutsideLinks(project: string): Promise<string[] | null> {
  const links: string[] = []
  let left = MAX_LAUNCH_ENTRIES
  for (const pending = ['']; pending.length > 0; ) {
    const inner = pending.pop() as string
    const entries = await readdir(win32.join(project, inner), { withFileTypes: true }).catch(() => null)
    if (!entries) return null
    left -= entries.length
    if (left < 0 || links.length > MAX_LINKS) return null
    for (const entry of entries) {
      const path = win32.join(inner, entry.name)
      if (entry.isSymbolicLink()) {
        if (!isInsideProject(project, win32.join(project, path))) links.push(path)
      } else if (entry.isDirectory() && !(inner === '' && entry.name === '.git')) pending.push(path)
    }
  }
  return links
}

function isFile(path: string): boolean {
  try {
    return lstatSync(path).isFile()
  } catch {
    return false
  }
}

/** 한 낱말에 여러 경로를 붙여 적을 때 쓰는 글자 */
const JOINTS = /[\s=,;@"'()<>|&{}]+/
const WEB_ADDRESS = /^(?:https?|wss?|ssh|git|ftp):\/\/[^\s\\"']*$/i
/** 웹 주소처럼 적어도 파일로 여는 프로그램에는 경로다: 위로 가는 것이 있으면 주소로 보지 않는다 */
const isWebAddress = (text: string): boolean => WEB_ADDRESS.test(text) && !/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(text)
/** PowerShell의 다른 저장소 (레지스트리, 환경 변수 등) */
const PROVIDER = /(?:^|[\s=,;"'@(:\\])(?:HK(?:LM|CU|CR|U|CC)|HKEY_\w+|Registry|FileSystem|Env|Variable|Function|Alias|Cert|WSMan|Temp)::?|(?:^|[\s=,;"'@(:\\])[A-Za-z][\w.]*::/i

/**
 * 낱말 하나에 적힌 모든 경로가 프로젝트 안인지. 경로가 아닌 낱말은 이름이 같은 파일로 보므로 안이 된다.
 * --out=../a, -C../a, @../a, HEAD:../a, "a ../b" 처럼 붙여 적은 것도 풀어 본다.
 */
export function isWordInside(word: string, where: Where): boolean {
  if (VARIABLE.test(word) || HIDDEN_CODE.test(word)) return false
  if (where.shell === 'powershell' && PROVIDER.test(word)) return false
  const names = expandBraces(word)
  return names !== null && names.every((name) => isPartInside(name, where))
}

/** {a,b}를 셸처럼 펼친 이름들. 너무 많으면 null */
export function expandBraces(text: string): string[] | null {
  const found = /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/s.exec(text)
  if (!found) return [text]
  const [, before, inner, after] = found
  const names: string[] = []
  for (const part of inner.split(',')) {
    const expanded = expandBraces(before + part + after)
    if (!expanded || names.length + expanded.length > MAX_NAMES) return null
    names.push(...expanded)
  }
  return names
}

/** 프로젝트 경로에 빈칸이 있으면 조각내기 전에 뗀다. 이름이 비슷한 옆 폴더(shop 2)는 떼지 않는다 */
function withoutProject(text: string, project: string): string {
  const slashed = text.replaceAll('/', '\\').toLowerCase()
  const root = project.replace(/[\\/]+$/, '').toLowerCase()
  if (!slashed.startsWith(root) || !/^(?:\\|$)/.test(slashed.slice(root.length))) return text
  return `.${text.slice(root.length)}`
}

/** 전체를 한 경로로 봐도, 붙임 글자에서 나눈 조각마다 봐도 모두 안인지 */
function isPartInside(text: string, where: Where): boolean {
  if (text === '' || isWebAddress(text)) return true
  const named = /^--?[A-Za-z][\w-]*[=:](.*)$/s.exec(text)
  if (named) return isPartInside(named[1], where)
  const local = withoutProject(text, where.project)
  const pieces = local.split(JOINTS).filter(Boolean)
  if (pieces.length !== 1 || pieces[0] !== local) return (text.startsWith('-') || isPathInside(text, where)) && pieces.every((piece) => isPieceInside(piece, where))
  return isPieceInside(text, where)
}

/** 붙임 글자가 없는 조각 하나 */
function isPieceInside(text: string, where: Where): boolean {
  if (isWebAddress(text)) return true
  if (text.startsWith('-') && text.length > 2) {
    // -C../a, -I/usr: 옵션 글자에 붙은 경로
    const attached = /(?:~|\.\.(?![\w.])|\.[\\/]|[\\/]|[A-Za-z]:[\\/]).*$/s.exec(text)
    if (attached && !isPathInside(attached[0], where)) return false
    return text.startsWith('--') || isPathInside(text.slice(2), where)
  }
  // HEAD:../a, file:./../a 는 쌍점 뒤도 본다. 한 글자 뒤의 쌍점은 드라이브다
  const colon = /^[A-Za-z]:/.test(text) ? -1 : text.indexOf(':')
  if (!isPathInside(text, where)) return false
  return colon < 0 || colon === text.length - 1 || isPieceInside(text.slice(colon + 1), where)
}
