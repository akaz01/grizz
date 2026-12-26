// 판정 하나에 디스크를 보는 횟수를 정해 둔다. 판정은 앱의 주 프로세스에서 돌므로, 일부러 길게 적은 명령이 앱을 멈추게 하면 안 된다.
// 걸린 시간으로 끊지 않는다: 앱을 켠 뒤 첫 판정은 디스크를 두 번만 봐도 0.4초가 넘을 때가 있어, 평범한 명령을 까닭 없이 묻게 된다.
// 대신 긴 경로일수록 여러 번 본 것으로 센다 (수천 자의 경로는 한 번 보는 데 몇 배가 걸린다).
// 한도를 넘거나 오류가 나면 정해 둔 답(묻기)으로 끝낸다. 한 판정 안에서는 같은 곳을 두 번 보지 않는다.
import type { Dirent } from 'node:fs'

const MAX_LOOKS = 4000
/** 경로가 이만큼 길어질 때마다 한 번 더 본 것으로 센다 (보통 경로는 이보다 짧다) */
const LONG_PATH = 260
/** 폴더에서 읽은 이름을 이만큼 훑을 때마다 한 번 더 본 것으로 센다 */
const NAMES_PER_LOOK = 40

interface Looking {
  left: number
  /** 링크를 따라간 실제 위치 */
  places: Map<string, string | null>
  /** 폴더 속의 이름들 */
  folders: Map<string, Dirent[] | null>
  /** 이미 낸 답: 같은 폴더를 수백 번 적어도 한 번만 훑는다 */
  answers: Map<string, unknown>
}

let looking: Looking | null = null

/** 판정 하나를 한도 안에서 돌린다. 안에서 또 부르면 바깥의 한도를 함께 쓴다 */
export function withinLimits<T>(judge: () => T, otherwise: T): T {
  if (looking) return judge()
  looking = { left: MAX_LOOKS, places: new Map(), folders: new Map(), answers: new Map() }
  try {
    return judge()
  } catch {
    return otherwise
  } finally {
    looking = null
  }
}

/** 한 번 볼 때마다 부른다. 한도를 넘으면 던진다 (판정 밖에서는 세지 않는다) */
export function spendLook(path: string): void {
  if (looking && (looking.left -= 1 + Math.floor(path.length / LONG_PATH)) < 0) throw new Error('too many places to look at')
}

/** 폴더의 이름들을 훑기 전에 부른다 */
export function spendNames(count: number): void {
  if (looking && (looking.left -= count / NAMES_PER_LOOK) < 0) throw new Error('too many names to look at')
}

function remembered<T>(kind: 'places' | 'folders' | 'answers', key: string, look: () => T): T {
  const known = looking?.[kind] as Map<string, T> | undefined
  if (known?.has(key)) return known.get(key) as T
  const found = look()
  known?.set(key, found)
  return found
}
export const rememberedPlace = (path: string, look: () => string | null): string | null => remembered('places', path, look)
export const rememberedFolder = (path: string, look: () => Dirent[] | null): Dirent[] | null => remembered('folders', path, look)
export const rememberedAnswer = <T>(question: string, look: () => T): T => remembered('answers', question, look)
