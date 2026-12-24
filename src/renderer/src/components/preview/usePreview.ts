import { useEffect, useState } from 'react'
import type { PreviewInfo } from '../../../../shared/previewKind'
import { t } from '../../../../shared/i18n'

/** 화면에서 바로 읽어 들이는 문서의 최대 크기 */
const MAX_DOCUMENT_BYTES = 100 * 1024 * 1024

export type Loading<T> = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; data: T }

/**
 * 파일 내용을 읽어 문서로 바꾼다. (부르는 쪽은 파일마다 key로 새로 만든다)
 * 다른 파일로 옮기면 signal로 알린다: 읽는 쪽은 그때 띄운 일꾼을 끝내야 한다.
 */
export function useDocument<T>(info: PreviewInfo, read: (bytes: Uint8Array, signal: AbortSignal) => T | Promise<T>, maxBytes = MAX_DOCUMENT_BYTES): Loading<T> {
  const [loaded, setLoaded] = useState<Loading<T>>({ state: 'loading' })
  useEffect(() => {
    const controller = new AbortController()
    const load = async (): Promise<void> => {
      if (info.size > maxBytes) return setLoaded({ state: 'error', message: t('파일이 너무 커서 여기서는 보여 주지 않아요. [폴더에서 보기]로 열어 보세요.') })
      try {
        const response = await fetch(info.url, { signal: controller.signal })
        if (!response.ok) throw new Error(String(response.status))
        const data = await read(new Uint8Array(await response.arrayBuffer()), controller.signal)
        if (!controller.signal.aborted) setLoaded({ state: 'ready', data })
      } catch {
        if (!controller.signal.aborted) setLoaded({ state: 'error', message: t('이 문서를 읽지 못했어요. 암호가 걸렸거나 망가진 파일일 수 있어요.') })
      }
    }
    void load()
    return () => controller.abort()
    // oxlint-disable-next-line react/exhaustive-deps -- 읽는 방법은 파일 종류마다 정해져 있어 바뀌지 않는다
  }, [info])
  return loaded
}
