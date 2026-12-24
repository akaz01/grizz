// 왼쪽 [파일] 목록이 읽은 폴더와 바뀐 파일. 처음, 파일이 바뀌었을 때, 터미널의 일이 바뀌었을 때, 창으로 돌아왔을 때 다시 읽는다.
import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../../../shared/i18n'
import type { ChangedFiles } from '../../../shared/ipc'
import { mergeLoaded, useOpenFolders, type LoadedFolders } from './fileTree'
import { useTouched } from './useTouched'

/** 폴더 하나를 읽은 결과 (못 읽었으면 까닭) */
async function readFolder(projectId: string, path: string): Promise<LoadedFolders> {
  const result = await window.multiterm.files.folder(projectId, path).catch(() => null)
  return { [path]: result === null ? t('폴더를 읽지 못했어요.') : result.ok ? result.data : result.error }
}

const openFoldersOf = (projectId: string): readonly string[] => useOpenFolders.getState().open[projectId] ?? []

interface Folders {
  /** null이면 아직 읽는 중 */
  folders: LoadedFolders | null
  changed: ChangedFiles
  /** 방금 펼친 폴더 하나를 읽는다 */
  load(path: string): void
}

export function useFolders(projectId: string, refreshKey: string): Folders {
  const [folders, setFolders] = useState<LoadedFolders | null>(null)
  const [changed, setChanged] = useState<ChangedFiles>({})
  /** 읽는 중이면 끝난 뒤 한 번만 더 읽는다 (느린 저장소에서 git이 겹겹이 돌지 않게) */
  const reading = useRef({ isBusy: false, isAgain: false, hasRead: false, isAlive: true })

  const refresh = useCallback(async (): Promise<void> => {
    const state = reading.current
    // 가려진 창은 다시 보일 때 읽는다
    if (document.hidden && state.hasRead) return
    if (state.isBusy) {
      state.isAgain = true
      return
    }
    state.isBusy = true
    state.hasRead = true
    // 폴더는 바로 보이고, 늦게 오는 git 표시는 온 뒤에 붙는다
    const readFolders = async (): Promise<void> => {
      const loaded = await Promise.all(['', ...openFoldersOf(projectId)].map((path) => readFolder(projectId, path)))
      const all = Object.assign({}, ...loaded) as LoadedFolders
      if (state.isAlive) setFolders((current) => mergeLoaded(current, all, openFoldersOf(projectId)))
    }
    const readChanges = async (): Promise<void> => {
      const next = await window.multiterm.files.changed(projectId).catch(() => null) // 못 읽으면 다음에 다시 읽는다
      if (next && state.isAlive) setChanged(next)
    }
    do {
      state.isAgain = false
      await Promise.all([readFolders(), readChanges()])
    } while (state.isAgain && state.isAlive)
    state.isBusy = false
  }, [projectId])

  useTouched(projectId, () => void refresh())
  useEffect(() => void refresh(), [refresh, refreshKey])
  useEffect(() => {
    const state = reading.current
    state.isAlive = true
    const again = (): void => void refresh()
    window.addEventListener('focus', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      state.isAlive = false
      window.removeEventListener('focus', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [refresh])

  const load = (path: string): void => {
    void readFolder(projectId, path).then((loaded) => reading.current.isAlive && setFolders((current) => ({ ...current, ...loaded })))
  }
  return { folders, changed, load }
}
