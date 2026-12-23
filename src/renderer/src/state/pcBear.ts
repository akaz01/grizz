// 컴퓨터 상태를 보여 주는 곰돌이의 규칙 (화면과 무관한 계산)
import type { SystemStats } from '../../../shared/stats'
import { t, type TextKey } from '../../../shared/i18n'

/** 자는 중 · 보통 · 바쁨 · 아주 바쁨 */
export type BearMood = 0 | 1 | 2 | 3
/** 메모리가 찰수록 커지는 배 (그림의 세로 칸) */
export type BearBelly = 0 | 1 | 2

const MOOD_FROM_CPU: readonly [BearMood, number][] = [
  [3, 80],
  [2, 50],
  [1, 20]
]
const BELLY_FROM_MEMORY: readonly [BearBelly, number][] = [
  [2, 85],
  [1, 60]
]
/** 이만큼 더 내려가야 한 단계 차분해진다. (경계에서 자꾸 바뀌지 않게) */
const CALM_MARGIN = 8
/** 새로 잰 CPU를 이만큼만 섞는다. (잠깐 튄 것에 놀라지 않게) */
const NEW_SAMPLE_WEIGHT = 0.4

export interface BearState {
  cpu: number
  mood: BearMood
  belly: BearBelly
}

const MOOD_LABEL: Record<BearMood, TextKey> = { 0: '컴퓨터 한가함', 1: '컴퓨터 보통', 2: '컴퓨터 바쁨', 3: '컴퓨터 아주 바쁨' }
export const moodLabel = (mood: BearMood): string => t(MOOD_LABEL[mood])

/** 곰돌이 옆의 한마디 */
const MOOD_WORD: Record<BearMood, TextKey> = { 0: '여유 있어요', 1: '일하고 있어요', 2: '바빠요', 3: '많이 힘들어요' }
export const moodWord = (mood: BearMood): string => t(MOOD_WORD[mood])

export const memoryPercent = ({ usedMemBytes, totalMemBytes }: SystemStats): number => Math.round((usedMemBytes / totalMemBytes) * 100)

function stepOf<T extends number>(steps: readonly [T, number][], value: number, before: T | null): T | 0 {
  const step = steps.find(([level, from]) => value >= (before !== null && before >= level ? from - CALM_MARGIN : from))
  return step ? step[0] : 0
}

/** 새로 잰 값으로 곰돌이의 다음 상태를 정한다. */
export function nextBear(before: BearState | null, stats: SystemStats): BearState {
  const cpu = before ? before.cpu + (stats.cpuPercent - before.cpu) * NEW_SAMPLE_WEIGHT : stats.cpuPercent
  return {
    cpu,
    mood: stepOf(MOOD_FROM_CPU, cpu, before?.mood ?? null),
    belly: stepOf(BELLY_FROM_MEMORY, memoryPercent(stats), before?.belly ?? null)
  }
}

export interface BearScene {
  /** 그림의 가로 칸 (docs/brand/bear/sheet.py의 순서) */
  frame: number
  /** 이 장면을 보여 주는 시간. 다음 장면이 없으면 멈춰 있다 */
  ms: number
}

/** 기분마다 되풀이하는 장면. 자는 곰은 장면이 하나라 아무 일도 하지 않는다. */
export const BEAR_SCENES: Record<BearMood, readonly BearScene[]> = {
  0: [{ frame: 0, ms: 0 }],
  1: [
    { frame: 1, ms: 3600 },
    { frame: 2, ms: 180 }
  ],
  2: [3, 4, 5, 4, 3, 7, 6, 7].map((frame) => ({ frame, ms: frame === 5 || frame === 6 ? 280 : 170 })),
  3: [
    { frame: 8, ms: 240 },
    { frame: 9, ms: 240 }
  ]
}

const FRAMES = 10
const BELLIES = 3

/** 그림 한 장(가로 10칸 × 세로 3칸)에서 그 장면이 보이게 하는 배경 자리 */
export const scenePosition = (frame: number, belly: BearBelly): string => `${(frame / (FRAMES - 1)) * 100}% ${(belly / (BELLIES - 1)) * 100}%`
