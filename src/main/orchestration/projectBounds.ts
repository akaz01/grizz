// 글에 적힌 경로가 프로젝트 폴더 안에 있는지. 링크를 따라가 보고, 알 수 없으면 밖으로 본다.
import { existsSync, readdirSync, type Dirent } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ShellKind } from '../../shared/ipc'
import { IS_MAC } from '../../shared/platform'
import { hostPath, nameForm, nearestRealPath, realPathOf } from '../hostPath'

/** 이보다 긴 글은 경로로 풀어 보지 않고 밖으로 본다 */
const MAX_PATH_TEXT = 1_024
/** 별표에 맞는 이름을 이보다 많이 보아야 하면 밖으로 본다 */
export const MAX_ENTRIES = 3_000
/** 명령 하나가 별표 때문에 더 볼 수 있는 이름의 수 */
export interface Budget {
  left: number
}
/** 버리는 곳과 표준 입출력 */
const DEVICES = /^\/dev\/(?:null|stdin|stdout|stderr|tty|fd\/\d)$/
const PARTS = /[\\/]+/

/** 링크를 따라간 곳이 프로젝트 폴더나 그 안인지 */
export function isInsideProject(projectPath: string, path: string): boolean {
  // 네트워크 폴더는 있는지 보기만 해도 그 서버에 접속한다
  if (/^[\\/]{2}/.test(path) && !/^[\\/]{2}/.test(projectPath)) return false
  const [root, real] = [projectPath, path].map((at) => nearestRealPath(at, realPathOf) ?? (IS_MAC ? null : at))
  if (root === null || real === null) return false
  const relative = hostPath.relative(nameForm(root), nameForm(real))
  return !hostPath.isAbsolute(relative) && relative.split(PARTS)[0] !== '..'
}

/** 링크/.. 은 글자로 지우면 프로젝트 안이지만, 실제로는 링크 너머의 위 폴더다. 앞에서부터 링크를 풀며 간다 */
function walkParts(folder: string, path: string): string {
  const full = hostPath.isAbsolute(path) ? path : `${folder}/${path}`
  const { root } = hostPath.parse(full)
  return full
    .slice(root.length)
    .split(PARTS)
    .reduce((at, part) => (part === '..' ? hostPath.dirname(nearestRealPath(at, realPathOf) ?? at) : !part || part === '.' ? at : join(at, part)), root)
}

/** 그 폴더에서 그 경로를 열면 프로젝트 안인지 */
export function landsInside(projectPath: string, folder: string, path: string): boolean {
  if (path.length > MAX_PATH_TEXT) return false
  if (!isInsideProject(projectPath, hostPath.resolve(folder, path))) return false
  return !path.split(PARTS).includes('..') || isInsideProject(projectPath, walkParts(folder, path))
}

/** 낱말이 가리킬 수 있는 경로. 경로로 볼 수 없으면 null */
export function pathOf(word: string, shell: ShellKind): string | null {
  if (DEVICES.test(word)) return null
  const isFile = /^file:/i.test(word)
  // %65tc 처럼 바꿔 적은 주소
  if (isFile && word.includes('%')) return hostPath.resolve('/')
  // 옵션에 붙여 적은 경로: -I../a, -C/a, -CC:/a (Windows)
  const text = word.replace(/^file:(?:\/\/[^/]*)?/i, '').replace(/^(?:@|-[A-Za-z]+?(?=[~/\\]|\.\.|[A-Za-z]:[\\/]))/, '')
  if (!text || (!isFile && /^[a-z][\w+.-]+:\/\//i.test(text))) return null
  if (/^~(?:[\\/]|$)/.test(text)) return join(homedir(), text.slice(1))
  // ~다른사람, ~+, ~1
  if (/^~[A-Za-z+\-\d]/.test(text)) return hostPath.resolve('/')
  if (shell === 'gitbash' && /^\/[a-z](?:\/|$)/i.test(text)) return text.replace(/^\/([a-z])/i, '$1:/').replace(/:\/\/$/, ':/')
  // Windows에서 /s 같은 것은 옵션이다
  if (!IS_MAC && shell !== 'gitbash' && /^\/[^\\/]*$/.test(text)) return null
  if (!IS_MAC && shell === 'gitbash' && /^\/(?:tmp|usr|etc|bin|home|mnt|proc|var|opt|dev)(?:\/|$)/.test(text)) return hostPath.resolve('/')
  // 맨 위에 그런 폴더가 없으면 경로가 아니라 글이다 (/api/users). 별표가 있으면 무엇에 맞을지 모른다
  const top = /^[\\/](?![\\/])([^\\/]*)/.exec(text)?.[1]
  if (top && !/[*?[{]/.test(top) && !existsSync(`${hostPath.resolve('/')}${top}`)) return null
  if (top && /[*?[{]/.test(top)) return hostPath.resolve('/')
  return text
}

/** * 와 ? 만 있는 무늬. (정규식으로 바꾸면 별표가 많을 때 아주 느려진다) [ ] 묶음은 맞는 것으로 본다 */
export function matches(pattern: string, name: string): boolean {
  if (pattern.includes('[')) return true
  const [wanted, given] = [pattern.toLowerCase(), name.toLowerCase()]
  let [p, n, star, mark] = [0, 0, -1, 0]
  while (n < given.length) {
    if (wanted[p] === '*') [star, mark] = [p++, n]
    else if (p < wanted.length && (wanted[p] === '?' || wanted[p] === given[n])) [p, n] = [p + 1, n + 1]
    else if (star >= 0) [p, n] = [star + 1, ++mark]
    else return false
  }
  return /^\**$/.test(wanted.slice(p))
}

/** 별표가 든 경로에 맞는 것 가운데 프로젝트 밖을 가리키는 링크가 있는지. 다 볼 수 없으면 참 */
export function globLeaves(projectPath: string, folder: string, pattern: string, budget: Budget = { left: MAX_ENTRIES }): boolean {
  if (pattern.length > MAX_PATH_TEXT) return true
  const parts = pattern.split(PARTS)
  const first = parts.findIndex((part) => /[*?[]/.test(part))
  if (first < 0) return !landsInside(projectPath, folder, pattern)
  // .* 와 .? 는 위 폴더(..)에도 맞을 수 있고, 별표 뒤의 .. 은 어디인지 모른다
  if (parts.some((part) => /^\.[^\w]*[*?[]/.test(part)) || parts.slice(first).includes('..')) return true
  const base = parts.slice(0, first).join('/') || (/^[\\/]/.test(pattern) ? '/' : '.')
  if (!landsInside(projectPath, folder, base)) return true
  let at = [hostPath.resolve(folder, base)]
  for (const [index, part] of parts.entries()) {
    if (index < first || !part) continue
    // ** 는 링크로 들어가지 않지만 링크 자체에는 맞는다. 바로 뒤가 마지막 이름일 때만 훑어본다 (***는 링크로도 들어간다)
    if (part.includes('**')) return part !== '**' || index < parts.length - 2 || at.some((dir) => hasLinkOut(projectPath, dir, parts[index + 1] ?? '*', budget))
    const found: string[] = []
    for (const dir of at) {
      if (!/[*?[]/.test(part)) {
        const path = join(dir, part)
        if (!existsSync(path)) continue
        if (!isInsideProject(projectPath, path)) return true
        found.push(path)
        continue
      }
      for (const entry of entriesIn(dir, budget)) {
        if (!matches(part, entry.name)) continue
        const path = join(dir, entry.name)
        // 링크가 아니면 그 폴더와 같은 곳에 있다
        if (entry.isSymbolicLink() && !isInsideProject(projectPath, path)) return true
        found.push(path)
      }
      if (budget.left < 0) return true
    }
    at = found
  }
  return false
}

/** 그 아래 어딘가에 이름이 맞고 밖을 가리키는 링크가 있는지. 다 볼 수 없으면 참 */
function hasLinkOut(projectPath: string, top: string, name: string, budget: Budget): boolean {
  const waiting = [top]
  for (let dir = waiting.pop(); dir !== undefined; dir = waiting.pop()) {
    for (const entry of entriesIn(dir, budget)) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) waiting.push(path)
      else if (entry.isSymbolicLink() && matches(name, entry.name) && !isInsideProject(projectPath, path)) return true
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
    // 폴더가 아니거나 없다: 맞는 것도 없다
    return []
  }
}
