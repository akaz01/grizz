// 보고 있는 프로젝트의 파일이 바뀌었다는 소식. 파일 목록이나 파일 보기가 떠 있는 동안만 메인에 지켜봐 달라고 한다.
import { useEffect, useEffectEvent } from 'react'

const watchers = new Map<string, number>()

/** 가장 나중에 보기 시작한 프로젝트를 지켜본다. 아무도 안 보면 그만둔다. */
function tellMain(): void {
  window.multiterm.files.watch([...watchers.keys()].at(-1) ?? null)
}

/** onTouched: 바뀐 파일들 (프로젝트 기준 경로). null이면 많이 바뀌어 하나하나 알 수 없다 */
export function useTouched(projectId: string, onTouched: (paths: readonly string[] | null) => void): void {
  const notify = useEffectEvent(onTouched)
  useEffect(() => {
    watchers.set(projectId, (watchers.get(projectId) ?? 0) + 1)
    tellMain()
    // 창으로 돌아올 때 다시 말한다: 그사이 폴더가 옮겨졌거나 끊겼으면 메인이 새로 지켜본다
    window.addEventListener('focus', tellMain)
    const off = window.multiterm.files.onTouched((event) => event.projectId === projectId && notify(event.paths))
    return () => {
      off()
      window.removeEventListener('focus', tellMain)
      const left = (watchers.get(projectId) ?? 1) - 1
      if (left > 0) watchers.set(projectId, left)
      else watchers.delete(projectId)
      tellMain()
    }
  }, [projectId])
}
