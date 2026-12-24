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

/** 그 경로를 품은 폴더들 (가까운 것부터) */
function parentsOf(path: string): string[] {
  const parents: string[] = []
  for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) parents.push(path.slice(0, at))
  return parents
}

/** 바뀐 파일이 수만 개여도 줄마다 다시 훑지 않게 미리 나눠 둔 것 */
interface ChangeIndex {
  changed: ChangedFiles
  /** 통째로 새로 생긴 폴더 ("이름/") */
  newFolders: ReadonlySet<string>
  /** 안쪽에 바뀐 것이 있는 폴더 */
  touchedFolders: ReadonlySet<string>
}

function indexChanges(changed: ChangedFiles): ChangeIndex {
  const paths = Object.keys(changed)
  return {
    changed,
    newFolders: new Set(paths.filter((path) => path.endsWith('/')).map((path) => path.slice(0, -1))),
    touchedFolders: new Set(paths.flatMap((path) => parentsOf(path.replace(/\/$/, ''))))
  }
}

/** 통째로 새로 생긴 폴더의 안쪽도 새 파일로 본다. 폴더는 안쪽에 바뀐 것이 있으면 "바뀜" */
function changeOf(path: string, isFolder: boolean, { changed, newFolders, touchedFolders }: ChangeIndex): TreeRow['change'] {
  if (Object.hasOwn(changed, path)) return changed[path]
  if (newFolders.size > 0 && [path, ...parentsOf(path)].some((folder) => newFolders.has(folder))) return 'new'
  return isFolder && touchedFolders.has(path) ? 'changed' : undefined
}

/** 새로 읽은 폴더들로 바꾸되, 읽는 사이에 펼친 폴더(이번에 읽지 않은 것)는 남긴다. */
export function mergeLoaded(current: LoadedFolders | null, loaded: LoadedFolders, open: readonly string[]): LoadedFolders {
  const openedMeanwhile = open.filter((path) => !Object.hasOwn(loaded, path) && current !== null && Object.hasOwn(current, path))
  return { ...Object.fromEntries(openedMeanwhile.map((path) => [path, (current as LoadedFolders)[path]])), ...loaded }
}

/** 펼친 폴더를 따라 보일 줄을 위에서부터 늘어놓는다. */
export function treeRows(folders: LoadedFolders, open: ReadonlySet<string>, changed: ChangedFiles): TreeRow[] {
  const index = indexChanges(changed)
  const visit = (folder: string, depth: number): TreeRow[] => {
    const loaded = folders[folder]
    if (loaded === undefined) return []
    if (typeof loaded === 'string') return [{ kind: 'error', path: folder, name: loaded, depth, isOpen: false }]
    const rows = loaded.entries.flatMap(({ name, isFolder }): TreeRow[] => {
      const path = childPath(folder, name)
      const isOpen = isFolder && open.has(path)
      const row: TreeRow = { kind: isFolder ? 'folder' : 'file', path, name, depth, isOpen, change: changeOf(path, isFolder, index) }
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
