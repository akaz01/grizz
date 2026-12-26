// 고치면 "묻는 규칙" 자체가 바뀌는 곳: AI의 허락 설정과 hook, npm이 어디에 설치할지, git이 저절로 돌리는 명령.
// 묻지 않고 고치게 두면 다음 일부터는 프로젝트 밖의 일도 앱에 오지 않게 만들 수 있다. 읽는 것은 묻지 않는다.
// (지키는 이름은 맥용 가지의 settingsPlaces.ts와 같다. 한쪽을 바꾸면 다른 쪽도 맞출 것)
import { readFileSync, statSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { ShellKind } from '../../shared/ipc'
import { rememberedAnswer, spendLook, spendNames } from './lookLimit'
import { lookablePath } from './optionSpec'
import { entriesOf, looser, realLocation, withoutTail } from './projectPlace'
import { couldMatch } from './readOnlyCommand'

const SETTINGS = /^(?:\.claude|\.codex|\.gemini|[._]agents?|\.mcp\.json|\.npmrc)$/i
/** 별표에 맞는지 볼 이름들 */
const SETTINGS_NAMES = ['.claude', '.codex', '.gemini', '.agents', '.agent', '_agents', '_agent', '.mcp.json', '.npmrc']
/**
 * .git 안에서 고쳐도 명령이 저절로 돌지 않는 곳 (index.lock 지우기 같은 흔한 일은 묻지 않는다).
 * 나머지는 모두 설정으로 본다: config와 hooks 말고도 commondir(다른 곳의 설정을 읽는다), rebase-merge(적힌 명령을 실행한다) 등이 있다.
 */
const GIT_FOLDER = '.git'
const GIT_PLAIN = /^(?:.*\.lock|index|gc\.pid|(?:COMMIT|TAG)_EDITMSG|(?:MERGE|SQUASH)_MSG|(?:ORIG|FETCH)_HEAD|logs|objects|refs|lfs)$/i
/** 일꾼의 별도 작업 폴더는 설정이 아니다 */
const WORKTREES = 'worktrees'
const WILDCARD = /[*?[]/
/** 설정을 찾으며 훑는 이름의 최대 수. 넘으면 있다고 본다 */
const MAX_ENTRIES = 20_000
/** 이보다 큰 패치는 다 보지 않고 묻는다 */
const MAX_PATCH_BYTES = 1024 * 1024
/** 패치에서 고칠 파일을 적는 줄 */
const PATCH_HEADER = /^(?:diff |index |--- |\+\+\+ |rename |copy |new |old |similarity |Index:|\*\*\* )/
/** 링크 만들기(120000), 숫자로 가린 보통 글자(\056claude), 짧은 이름(CLAUDE~1) */
const PATCH_HIDING = /\b120000\b|\\(?:0[4-7][0-7]|1[0-7][0-7])|~[0-9]/

/** Windows는 이름 끝의 점과 빈칸을 떼고 열고, 쌍점 뒤는 같은 파일의 다른 흐름이다 */
const plainPart = (part: string): string => withoutTail(part.replace(/:.*$/, ''))
const partsOf = (path: string): string[] =>
  path
    .split(/[\\/]+/)
    .filter((part) => part !== '' && part !== '.')
    .map(plainPart)

/** 별표가 든 이름 하나가 그런 설정이 될 수 있는지. isLoose: * 하나로 적은 폴더도 그 폴더로 본다 */
function couldNameSettings(part: string, next: string | undefined, isLoose: boolean): boolean {
  const pattern = looser(part)
  if (/^\*+$/.test(pattern)) {
    if (!isLoose || next === undefined || /^\*+$/.test(looser(next))) return false
    return /^settings/i.test(next) || ['settings.json', 'settings.local.json'].some((name) => couldMatch(looser(next), name))
  }
  // 셸의 별표는 점으로 시작하는 이름에 맞지 않는다. 맞는 셸(PowerShell, cmd)은 실제 이름으로 본다 (globHitsSettings)
  if (!/^[._]/.test(part)) return false
  return SETTINGS_NAMES.some((name) => couldMatch(pattern, name)) || (couldMatch(pattern, GIT_FOLDER) && !(next !== undefined && GIT_PLAIN.test(next)))
}

/** 이 무늬로 고른 이름에 그런 설정이 들 수 있는지 */
export const couldPickSettings = (pattern: string): boolean => SETTINGS_NAMES.some((name) => couldMatch(looser(pattern), name))

/** 프로젝트에서 본 경로의 조각들이 그런 설정을 가리키는지 */
const areSettings = (parts: readonly string[], isLoose = false): boolean =>
  parts.some((part, index) => {
    const next = parts[index + 1]
    if (WILDCARD.test(part)) return couldNameSettings(part, next, isLoose)
    const name = part.toLowerCase()
    if (name === '.claude') return next?.toLowerCase() !== WORKTREES
    if (name === GIT_FOLDER) return next === undefined || !GIT_PLAIN.test(next)
    return SETTINGS.test(name)
  })

const relativeParts = (project: string, path: string): string[] => {
  const relative = win32.relative(project, path)
  // 프로젝트 밖은 따로 묻는다
  return win32.isAbsolute(relative) || relative.split('\\')[0] === '..' ? [] : partsOf(relative)
}

/** folder에서 본 그 이름이 (짧은 이름과 링크를 푼 곳까지) 그런 설정인지 */
export function isSettingsPlace(project: string, folder: string, name: string, shell: ShellKind, isLoose = false): boolean {
  const path = lookablePath(folder, name, shell)
  if (path === null) return false
  return rememberedAnswer(`settings\0${isLoose}\0${path}`, () => {
    if (areSettings(relativeParts(project, path), isLoose)) return true
    const [realProject, real] = [realLocation(project), realLocation(path)]
    return realProject !== null && real !== null && areSettings(relativeParts(realProject, real), isLoose)
  })
}

interface Found {
  /** 설정마다, 훑은 폴더에서 본 경로의 조각들 */
  paths: readonly (readonly string[])[]
  /** 다 훑지 못했다 */
  isCut: boolean
}

/** 폴더 속에 든 설정의 이름들. above: 이 폴더가 그 아래에 있다고 볼 조각들 */
function settingsUnder(folder: string, above: readonly string[], isRecursive: boolean, skipsGit = false): Found {
  return rememberedAnswer(`under\0${isRecursive}\0${skipsGit}\0${above.join('/')}\0${folder}`, () => {
    const paths: string[][] = []
    let left = MAX_ENTRIES
    const pending = [{ path: folder, parts: above }]
    for (let next = pending.pop(); next; next = pending.pop()) {
      const entries = entriesOf(next.path) ?? []
      spendNames(entries.length)
      left -= entries.length
      if (left < 0) return { paths, isCut: true }
      for (const entry of entries) {
        if (skipsGit && entry.name.toLowerCase() === GIT_FOLDER) continue
        const parts = [...next.parts, plainPart(entry.name)]
        const isSettings = areSettings(parts)
        if (isSettings) paths.push(parts.slice(above.length))
        const isInGit = next.parts.some((part) => part.toLowerCase() === GIT_FOLDER)
        if (isRecursive && entry.isDirectory() && entry.name.toLowerCase() !== 'node_modules' && (isSettings || !isInGit)) pending.push({ path: win32.join(next.path, entry.name), parts })
      }
    }
    return { paths, isCut: false }
  })
}

/** agy를 켤 때 훑는 이름의 최대 수와, 자리를 적을 폴더의 최대 수 */
const MAX_LAUNCH_ENTRIES = 200_000
const MAX_PLACES = 100

/**
 * 맨 위가 아닌 폴더의 설정 자리들 (프로젝트에서 본 경로): 이미 있는 것과, 꾸러미가 있는 폴더에 생길 수 있는 것.
 * agy의 쓰기 규칙은 정확한 경로만 알아듣는다: 별표도 정규식도 통하지 않는다 (1.6.4에서 확인, 2026-12-27). 다 찾지 못하거나 너무 많으면 null
 */
export async function findNestedSettings(project: string): Promise<string[] | null> {
  const found = new Set<string>()
  let places = 0
  let left = MAX_LAUNCH_ENTRIES
  for (const pending = ['']; pending.length > 0; ) {
    const inner = pending.pop() as string
    const entries = await readdir(win32.join(project, inner), { withFileTypes: true }).catch(() => null)
    if (!entries) return null
    left -= entries.length
    const own = entries.filter(({ name }) => areSettings([plainPart(name)]))
    const isPackage = entries.some(({ name }) => name.toLowerCase() === 'package.json')
    if (inner !== '' && (own.length > 0 || isPackage)) {
      places++
      for (const name of [...own.map((entry) => entry.name), ...(isPackage ? SETTINGS_NAMES : [])]) found.add(win32.join(inner, name))
    }
    if (left < 0 || places > MAX_PLACES) return null
    for (const entry of entries) if (entry.isDirectory() && entry.name.toLowerCase() !== 'node_modules' && !own.includes(entry)) pending.push(win32.join(inner, entry.name))
  }
  return [...found]
}

/** 폴더를 베끼거나 옮기면 함께 가는 설정이 속에 있는지 (.claude 폴더 자신의 이름은 부르는 쪽이 본다) */
export function holdsSettings(folder: string): boolean {
  const { paths, isCut } = settingsUnder(folder, [], true)
  return isCut || paths.length > 0
}

export interface SettingsSearch {
  /** 이 무늬에 맞는 것만. null이면 모두 */
  patterns: readonly string[] | null
  isRecursive: boolean
  /** 무늬와 견줄 것. name: 설정의 이름, first: 폴더 바로 아래의 이름(폴더째 지울 때), any: 그 사이의 어느 이름이든 */
  match?: 'name' | 'first' | 'any'
  /** .git 속은 보지 않는다: git 명령은 건드리지 않고, 아래 폴더에 받아 둔 저장소를 지우는 것은 흔한 일이다 */
  skipsGit?: boolean
  /** 별표가 점으로 시작하는 이름에도 맞는지 (Git Bash만 아니다) */
  seesDots?: boolean
}

/** 폴더 속에 고르려는 설정이 있는지 */
export function listsSettings(project: string, folder: string, { patterns, isRecursive, match = 'name', skipsGit = false, seesDots = true }: SettingsSearch): boolean {
  const { paths, isCut } = settingsUnder(folder, relativeParts(project, folder), isRecursive, skipsGit)
  const isPicked = (name: string): boolean => (patterns ?? ['*']).some((pattern) => (seesDots || pattern.startsWith('.') || !name.startsWith('.') || patterns === null) && couldMatch(looser(pattern), name))
  return isCut || paths.some((parts) => (match === 'any' ? parts : match === 'first' ? parts.slice(0, 1) : parts.slice(-1)).some(isPicked))
}

/** 점으로 시작하는 이름에도 맞는 별표(PowerShell, cmd)가 지금 있는 설정에 맞는지 */
export function globHitsSettings(project: string, folder: string, word: string): boolean {
  const parts = word.split(/[\\/]+/)
  const first = parts.findIndex((part) => WILDCARD.test(part))
  if (first < 0) return false
  const walk = (base: string, [part, ...after]: readonly string[]): boolean => {
    const entries = entriesOf(base) ?? []
    spendNames(entries.length)
    return entries.some((entry) => {
      if (!couldMatch(looser(part), entry.name)) return false
      const path = win32.join(base, entry.name)
      if (after.length === 0 || after[0] === '') return areSettings(relativeParts(project, path))
      return entry.isDirectory() && walk(path, after)
    })
  }
  return walk(win32.resolve(folder, parts.slice(0, first).join('\\') || '.'), parts.slice(first))
}

/** 패치 글이 그런 설정을 고치거나, 링크를 만들거나, 이름을 가렸는지 */
const patchTouchesSettings = (text: string): boolean => text.split(/\r?\n/).some((line) => PATCH_HEADER.test(line) && (PATCH_HIDING.test(line) || line.split(/[\s"]+/).some((word) => areSettings(partsOf(word)))))

/** 읽을 수 있고, 그런 설정을 고치지 않는 패치 파일인지 */
export const isPlainPatch = (path: string): boolean =>
  rememberedAnswer(`patch\0${path}`, () => {
    spendLook(path)
    try {
      const info = statSync(path)
      return info.isFile() && info.size <= MAX_PATCH_BYTES && !patchTouchesSettings(readFileSync(path, 'utf8'))
    } catch {
      return false
    }
  })
