// 지금 도는 컴퓨터의 경로 규칙. (Windows에서는 path.win32, 맥에서는 path.posix와 같다)
// 폴더 안인지 가리는 판정에 다른 운영체제의 규칙을 쓰면 안 된다: win32.normalize('/Users/me')는 '\\Users\\me'가 된다.
import path from 'node:path'
import { IS_MAC } from '../shared/platform'

export const hostPath = path

/** 링크를 푼 두 실제 경로가 같은지. (맥에는 대소문자를 구분하는 디스크도 있어 그대로 견준다) */
export function isSameRealPath(a: string, b: string, isExact = IS_MAC): boolean {
  return isExact ? a === b : a.toLowerCase() === b.toLowerCase()
}
