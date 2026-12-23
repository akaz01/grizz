// 컴퓨터가 얼마나 바쁜지 몸으로 보여 주는 곰돌이. 미리 그려 둔 그림 한 장에서 보일 칸만 바꾼다.
import { memo, useEffect, useRef } from 'react'
import { BEAR_SCENES, moodLabel, scenePosition, type BearBelly, type BearMood } from '../state/pcBear'
import { useLanguage } from '../state/language'

interface PcBearProps {
  mood: BearMood
  belly: BearBelly
}

/** (숫자는 2초마다 바뀌지만, 곰돌이는 기분이나 배가 바뀔 때만 다시 그린다) */
export const PcBear = memo(function PcBear({ mood, belly }: PcBearProps) {
  useLanguage()
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const scenes = BEAR_SCENES[mood]
    let timer: ReturnType<typeof setTimeout> | undefined

    function play(index: number): void {
      if (ref.current) ref.current.style.backgroundPosition = scenePosition(scenes[index].frame, belly)
      // 자는 곰, 가려진 창, 움직임을 줄인 설정에서는 다음 장면을 예약하지 않는다.
      if (scenes.length < 2 || document.hidden || reduced.matches) return
      timer = setTimeout(() => play((index + 1) % scenes.length), scenes[index].ms)
    }
    function restart(): void {
      clearTimeout(timer)
      play(0)
    }
    restart()
    document.addEventListener('visibilitychange', restart)
    reduced.addEventListener('change', restart)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', restart)
      reduced.removeEventListener('change', restart)
    }
  }, [mood, belly])

  return <span ref={ref} className="pc-bear" role="img" aria-label={moodLabel(mood)} />
})
