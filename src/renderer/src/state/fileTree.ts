// 왼쪽 [파일] 목록의 계산과, 프로젝트마다 펼쳐 둔 폴더 (앱을 켜 둔 동안만 기억한다)
import { create } from 'zustand'
import type { ChangedFiles, FolderList } from '../../../shared/ipc'

export interface TreeRow {
  kind: 'folder' | 'file' | 'more' | 'error'
  /** 프로젝트 기준 경로 (more·error는 그 폴더) */
  path: string
  name: string
  depth: number
  isOpen: boolean
  change?: 'changed' | 'new'
  /** more: 보여 주지 않은 수 */
  hidden?: number
}

/** 읽은 폴더들 (열쇠는 프로젝트 기준 경로, 빈 글은 프로젝트 폴더). 글이면 읽지 못한 까닭 */
export type LoadedFolders = Record<string, FolderList | string>

export const childPath = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name)

/** 통째로 새로 생긴 폴더("이름/")의 안쪽도 새 파일로 본다. 폴더는 안쪽에 바뀐 것이 있으면 "바뀜" */
function changeOf(path: string, isFolder: boolean, changed: ChangedFiles, paths: readonly string[]): TreeRow['change'] {
  if (Object.hasOwn(changed, path)) return changed[path]
  if (paths.some((key) => key.endsWith('/') && `${path}/`.startsWith(key))) return 'new'
  return isFolder && paths.some((key) => key.startsWith(`${path}/`)) ? 'changed' : undefined
}

/** 펼친 폴더를 따라 보일 줄을 위에서부터 늘어놓는다. */
export function treeRows(folders: LoadedFolders, open: ReadonlySet<string>, changed: ChangedFiles): TreeRow[] {
  const changedPaths = Object.keys(changed)
  const visit = (folder: string, depth: number): TreeRow[] => {
    const loaded = folders[folder]
    if (loaded === undefined) return []
    if (typeof loaded === 'string') return [{ kind: 'error', path: folder, name: loaded, depth, isOpen: false }]
    const rows = loaded.entries.flatMap(({ name, isFolder }): TreeRow[] => {
      const path = childPath(folder, name)
      const isOpen = isFolder && open.has(path)
      const row: TreeRow = { kind: isFolder ? 'folder' : 'file', path, name, depth, isOpen, change: changeOf(path, isFolder, changed, changedPaths) }
      return isOpen ? [row, ...visit(path, depth + 1)] : [row]
    })
    return loaded.hidden > 0 ? [...rows, { kind: 'more', path: folder, name: '', depth, isOpen: false, hidden: loaded.hidden }] : rows
  }
  return visit('', 0)
}

interface OpenFolders {
  open: Record<string, readonly string[]>
  toggle(projectId: string, path: string): void
}

export const useOpenFolders = create<OpenFolders>((set, get) => ({
  open: {},
  toggle(projectId, path) {
    const current = get().open[projectId] ?? []
    const next = current.includes(path) ? current.filter((other) => other !== path) : [...current, path]
    set({ open: { ...get().open, [projectId]: next } })
  }
}))
