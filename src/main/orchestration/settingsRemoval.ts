// 폴더째(또는 git의 무늬로) 지우거나 옮기는 것 속에 묻는 규칙을 정하는 설정이 들었는지 볼 자리들.
import { hostPath } from '../hostPath'
import { copyParts, first, gitParts, isOption, skipsOf, splitExcluded, textsOf, type EffectWord } from './commandWords'
import { REMOVERS } from './outsideNames'
import { matches } from './projectBounds'
import { gitFolder } from './treeChanges'

export interface Removal {
  /** 살펴볼 폴더나 파일 (전체 경로) */
  top: string
  /** 이 경로만 (전체 경로를 받는다). 없으면 모두 */
  picks?: (path: string) => boolean
  /** 지우지 않는 것 */
  skips?: (name: string, path: string) => boolean
  /** 저장소(.git)가 들어 있어도 묻는지 */
  entersGit?: boolean
}

/** git의 무늬는 * 가 / 에도, 점으로 시작하는 이름에도 맞는다 */
function gitRemoval(spec: string, folder: string, projectPath: string): Removal {
  // :(top) 이나 :/ 같은 것은 저장소의 맨 위부터 본다
  if (spec.startsWith(':')) return { top: projectPath }
  if (!/[*?[\\]/.test(spec)) return { top: hostPath.resolve(folder, spec) }
  const base = hostPath.resolve(folder, spec.replace(/[*?[\\][\s\S]*$/, '').replace(/[^/]*$/, '') || '.')
  const plain = spec.replace(/^(?:\.\/)+/, '')
  // git은 .. 과 // 와 전체 경로를 정리한 뒤에 견준다: 그런 무늬는 고르지 않고 모두 맞는 것으로 본다
  if (/[[\\]|\/\/|(?:^|\/)\.{1,2}(?:\/|$)|^\/|^[A-Za-z]:/.test(plain)) return { top: base }
  return { top: base, picks: (path) => matches(plain, hostPath.relative(folder, path).replaceAll('\\', '/')) }
}

/** -- 앞의 옵션과, 경로로 적은 것들 (-- 뒤의 것은 -n 이라도 경로다) */
function splitPaths(rest: readonly string[]): { options: readonly string[]; paths: readonly string[] } {
  const end = rest.indexOf('--')
  return end < 0 ? { options: rest, paths: [] } : { options: rest.slice(0, end), paths: rest.slice(end + 1) }
}

/** git이 모르는 파일을 지우는 곳들. 보여 주기만 하면(-n) 빈 목록. -e 뒤의 글자는 빼라는 이름이다: -en 은 n 을 빼고 지운다 */
function cleanedPlaces(rest: readonly string[]): string[] {
  const specs: string[] = []
  let isShowing = false
  for (let at = 0; at < rest.length; at += 1) {
    const arg = rest[at]
    if (arg === '--') {
      specs.push(...rest.slice(at + 1))
      break
    }
    if (!arg.startsWith('-')) specs.push(arg)
    // 값을 띄어 적은 -e 와 --exclude: 다음 것은 무엇이든 값이다
    else if (/^(?:-[A-Za-df-z]*e|--e[a-z]*)$/.test(arg)) at += 1
    if (/^(?:-[A-Za-df-z]*n|--dry-run$)/.test(arg)) isShowing = true
    if (arg.startsWith('--no-d')) isShowing = false
  }
  if (isShowing) return []
  return specs.length > 0 ? specs : ['.']
}

/** git stash -u 가 치우는 곳들. 경로를 적지 않으면 저장소 전체('') */
function stashedPlaces(rest: readonly string[]): string[] {
  if (/^(?:apply|pop|list|show|drop|clear|branch|create|store)$/.test(rest[0] ?? '') || !rest.some((arg) => /^-[kpqSu]*[ua]|^--(?:inc|al)[a-z-]*$/.test(arg))) return []
  const end = rest.indexOf('--')
  return end < 0 || end === rest.length - 1 ? [''] : rest.slice(end + 1)
}

/** rsync --delete 는 받는 폴더에만 있는 것을 모두 지운다 (맨 위 폴더에 하면 .git까지 사라진다: 2026-12-27 확인) */
function clearedPlaces(words: readonly EffectWord[], folder: string): Removal[] {
  const args = textsOf(words)
  if (!args.some((arg) => arg.startsWith('--del'))) return []
  const { kept, excluded } = splitExcluded('rsync', words)
  const { target } = copyParts(kept)
  const skips = args.includes('--delete-excluded') ? undefined : skipsOf(excluded)
  return textsOf(target ? [target] : []).map((path) => ({ top: hostPath.resolve(folder, path), skips, entersGit: true }))
}

/** 그 명령이 지우거나 옮기는 것들. 그런 명령이 아니면 빈 목록, 무엇인지 알 수 없으면 null */
export function removalsOf(name: string, words: readonly EffectWord[], folder: string, projectPath: string, expand: (pattern: string) => readonly string[] | null): Removal[] | null {
  const args = textsOf(words)
  if (name === 'git') {
    const { sub, rest } = gitParts(args)
    if (sub === 'clean') return cleanedPlaces(rest).map((spec) => gitRemoval(spec, gitFolder(args, folder), projectPath))
    // git에 넣지 않은 설정까지 치운다. 되돌리지 못하면 사라진다
    if (sub === 'stash') return stashedPlaces(rest).map((spec) => (spec === '' ? { top: projectPath } : gitRemoval(spec, gitFolder(args, folder), projectPath)))
    const { options, paths } = splitPaths(rest)
    if (sub !== 'mv' && (sub !== 'rm' || (options.includes('--cached') && !options.some((arg) => arg.startsWith('--no-c'))))) return []
    if (rest.some((arg) => arg.startsWith('--pathspec-from-file'))) return null
    const specs = [...options.filter((arg) => !arg.startsWith('-')), ...paths]
    const from = gitFolder(args, folder)
    return (sub === 'mv' ? specs.slice(0, -1) : specs).map((spec) => gitRemoval(spec, from, projectPath))
  }
  if (name === 'rsync') return clearedPlaces(words, folder)
  if (name !== 'mv' && !REMOVERS.has(name) && !(name === 'rm' && args.some((arg) => /^-[A-Za-z]*[rR]|^--recursive$/.test(arg)))) return []
  const given = name === 'mv' ? copyParts(words).sources : words.filter((word) => !isOption(word))
  const paths = given.map((word) => (word.isGlob ? expand(first(word)) : word.alts))
  if (paths.includes(null)) return null
  return [...new Set(paths.flatMap((found) => found ?? []))].filter((path) => hostPath.basename(path) !== 'node_modules').map((path) => ({ top: hostPath.resolve(folder, path) }))
}
