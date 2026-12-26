// 폴더째 베끼거나 읽는 명령이 그 안의 링크를 따라 프로젝트 밖까지 가는지, 속에 설정이 들었는지. (맥의 cp -r 은 링크가 가리키는 파일을 베낀다: 2026-12-26 확인)
import { readdirSync, type Dirent } from 'node:fs'
import { join } from 'node:path'
import { IS_MAC } from '../../shared/platform'
import { hostPath, realPathOf } from '../hostPath'
import { isInsideProject, matches, type Budget } from './projectBounds'
import { isSettingsName, isSettingsPath } from './settingsPlaces'

/** 폴더 하나를 훑을 때 이보다 이름이 많으면 다 보지 않고 묻는다 (판정하는 동안 앱이 멈춘다) */
export const MAX_TREE_ENTRIES = 20_000
/** 링크 하나를 풀어 보는 값: 이름 몇 개를 보는 것만큼 느린지. (Windows가 더 느리다: 링크 2천 개에 0.57초, 2026-12-26 자동 검사) */
const LINK_COST = IS_MAC ? 10 : 30

const has = (args: readonly string[], shape: RegExp): boolean => args.some((arg) => shape.test(arg))

/** 폴더 안의 링크까지 따라가는 명령인지 */
export function followsLinks(name: string, args: readonly string[]): boolean {
  switch (name) {
    case 'cp':
      return has(args, /^-[A-Za-z]*[rL]|^--(?:dereference|recursive)/)
    case 'rsync':
      return has(args, /^-[A-Za-z]*[Lk]|^--copy-(?:links|unsafe-links|dirlinks)/)
    case 'tar':
    case 'bsdtar':
    case 'gtar':
      return has(args, /^-[A-Za-z]*[hL]|^--dereference/) || /^[A-Za-z]*h/.test(args[0] ?? '')
    case 'zip':
      return has(args, /^-[A-Za-z]*r|^--recurse/) && !has(args, /^-[A-Za-z]*y|^--symlinks/)
    case 'grep':
    case 'egrep':
    case 'fgrep':
      return has(args, /^-[A-Za-z]*[RS]|^--dereference/)
    case 'rg':
      return has(args, /^-[A-Za-z]*L|^--follow/)
    case 'ag':
      return has(args, /^-[A-Za-z]*f|^--follow/)
    case 'find':
      return has(args, /^-[A-Za-z]*L$|^-follow$/)
    case 'fd':
    case 'du':
    case 'ls':
      return has(args, /^-[A-Za-z]*L|^--(?:follow|dereference)/)
    case 'tree':
      return has(args, /^-[A-Za-z]*l/)
    case 'diff':
      return has(args, /^-[A-Za-z]*r|^--recursive/)
    default:
      return false
  }
}

/** 폴더 속을 다른 곳에 펼쳐 넣는 명령인지: 속에 든 설정(.claude 등)까지 함께 옮겨 간다 */
export const copiesTree = (name: string, args: readonly string[]): boolean => name === 'rsync' || name === 'ditto' || (name === 'cp' && has(args, /^-[A-Za-z]*[rRa]|^--(?:recursive|archive)/))

export interface TreeRules {
  projectPath: string
  /** 명령이 도는 폴더: 빼라고 적은 경로의 기준 */
  folder: string
  /** 링크 너머까지 들어가는지 */
  isFollowing?: boolean
  /** 밖을 가리키는 링크를 찾는지 */
  findsLinks?: boolean
  /** 속에 든 설정을 찾는지 */
  findsSettings?: boolean
  /** 이 무늬에 맞는 이름만 (null이면 모두) */
  names?: readonly string[] | null
  skips?: (name: string, path: string) => boolean
  /** 점으로 시작하는 이름은 보지 않는 명령인지 (rg, fd, ls) */
  isHidingDots?: boolean
  isShallow?: boolean
  /** .git 속의 설정도 고칠 수 있는지 */
  entersGit?: boolean
}

/**
 * 그 폴더 아래에 밖을 가리키는 링크나 설정이 있는지. 다 볼 수 없으면 참.
 * node_modules 속은 보지 않는다: npm 꾸러미에는 링크가 들어가지 않고, 너무 커서 늘 묻게 된다.
 */
export function treeLeaves(top: string, rules: TreeRules, budget: Budget): boolean {
  const { projectPath, folder, isFollowing = false, findsLinks = isFollowing, findsSettings = false, names = null, skips } = rules
  const isNamed = (name: string): boolean => names === null || names.some((pattern) => matches(pattern, name))
  const isTopSettings = findsSettings && isSettingsPath(projectPath, folder, top)
  if (isTopSettings && isNamed(hostPath.basename(top))) return true
  const waiting = [{ dir: top, isSettings: isTopSettings }]
  const visited = new Set<string>()
  for (let at = waiting.pop(); at !== undefined; at = waiting.pop()) {
    const { dir } = at
    if (isFollowing) {
      const real = realPathOf(dir) ?? dir
      if (visited.has(real)) continue
      visited.add(real)
    }
    const entries = entriesIn(dir, budget)
    const isVenv = entries.some(({ name }) => name === 'pyvenv.cfg')
    for (const entry of entries) {
      const { name } = entry
      const path = join(dir, name)
      if ((rules.isHidingDots && name.startsWith('.')) || skips?.(name, hostPath.relative(folder, path).replaceAll('\\', '/'))) continue
      const isSettings = findsSettings && (at.isSettings || isSettingsName(name))
      if (isSettings && isNamed(name)) return true
      if (entry.isSymbolicLink()) {
        budget.left -= LINK_COST
        if (budget.left < 0) return true
        if ((isFollowing || (findsLinks && isNamed(name))) && !isInsideProject(projectPath, path)) return true
        if (isFollowing) waiting.push({ dir: path, isSettings })
        continue
      }
      if (!entry.isDirectory() || rules.isShallow || name === 'node_modules') continue
      if (name === '.git') {
        if (findsSettings && rules.entersGit && (isNamed('config') || isNamed('pre-commit'))) return true
        continue
      }
      // 가상 환경의 python은 원래 밖을 가리키는 링크다
      if (!(isVenv && name === 'bin')) waiting.push({ dir: path, isSettings })
    }
    if (budget.left < 0) return true
  }
  return false
}

function entriesIn(dir: string, budget: Budget): Dirent[] {
  try {
    const entries = readdirSync(dir, { withFileTypes: true })
    budget.left -= entries.length + 1
    return entries
  } catch {
    // 폴더가 아니거나 없다
    return []
  }
}
