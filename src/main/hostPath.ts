// 지금 도는 컴퓨터의 경로 규칙. (Windows에서는 path.win32, 맥에서는 path.posix와 같다)
// 폴더 안인지 가리는 판정에 다른 운영체제의 규칙을 쓰면 안 된다: win32.normalize('/Users/me')는 '\\Users\\me'가 된다.
import { lstatSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { IS_MAC } from '../shared/platform'

export const hostPath = path

/**
 * 견줄 때 쓰는 이름 모양. 맥은 같은 한글 이름을 합친 글자와 풀어 쓴 글자 두 가지로 돌려주는데, 디스크에서는 같은 폴더다.
 * (Windows에서는 서로 다른 폴더이므로 그대로 둔다)
 */
export const nameForm = (value: string, isMac = IS_MAC): string => (isMac ? value.normalize('NFC') : value)

/** 링크를 푼 두 실제 경로가 같은지. (맥에는 대소문자를 구분하는 디스크도 있어 그대로 견준다) */
export function isSameRealPath(a: string, b: string, isExact = IS_MAC): boolean {
  return isExact ? a === b : a.toLowerCase() === b.toLowerCase()
}

/**
 * 지키는 이름(.git 등)과 견줄 때 쓰는 모양. 맥의 디스크는 대소문자뿐 아니라 모양이 다른 글자(긴 s 'ſ', 붙은 글자 'ﬀ')도
 * 같은 이름으로 보고, 옛 디스크(HFS+)는 보이지 않는 글자를 빼고 본다. (실측)
 */
export const foldName = (name: string): string => name.normalize('NFKC').replace(/\p{Cf}/gu, '').toLowerCase()

/** 이름 끝의 점과 빈칸을 뗀다. (정규식 [. ]+$ 는 점이 많고 다른 글자로 끝나면 길이의 제곱으로 느려진다: 점 5만 개에 1초) */
export function withoutTail(name: string): string {
  let end = name.length
  while (end > 0 && (name[end - 1] === '.' || name[end - 1] === ' ')) end -= 1
  return name.slice(0, end)
}

/** 가리키는 곳이 아직 없는 링크: 거기에 쓰면 링크 너머에 새 파일이 생기므로 "없는 파일"과 다르다 */
export const BROKEN_LINK = ''

/** 링크를 따라간 실제 경로. 없으면 null, 맥에서 끊어진 링크면 BROKEN_LINK */
export function realPathOf(target: string): string | null {
  try {
    return realpathSync.native(target)
  } catch {
    return IS_MAC && isLinkOrUnknown(target) ? BROKEN_LINK : null
  }
}

/** 링크이거나, 있는지조차 볼 수 없는 것인지. (이름이 너무 길면 그런 파일은 있을 수 없다) */
function isLinkOrUnknown(target: string): boolean {
  try {
    return lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() ?? false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENAMETOOLONG'
  }
}

/** 링크를 따라간 실제 경로: 아직 없는 것이면 있는 가장 가까운 위 폴더의 실제 경로에 나머지를 붙인다. 어디에도 없거나 끊어진 링크를 거치면 null */
export function nearestRealPath(full: string, realPath: ((path: string) => string | null) | undefined, rules: Pick<typeof path, 'join' | 'dirname' | 'basename'> = hostPath): string | null {
  if (!realPath) return full
  for (let dir = full, rest = ''; ; ) {
    const real = realPath(dir)
    if (real === BROKEN_LINK) return null
    if (real) return rest ? rules.join(real, rest) : real
    const parent = rules.dirname(dir)
    if (parent === dir) return null
    rest = rest ? rules.join(rules.basename(dir), rest) : rules.basename(dir)
    dir = parent
  }
}
