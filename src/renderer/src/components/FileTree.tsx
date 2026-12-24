// 왼쪽 [파일] 목록: 보고 있는 프로젝트의 폴더와 파일. 폴더는 펼칠 때 그 폴더만 읽고, 파일을 누르면 가운데에 보기 전용으로 연다.
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import type { ChangedFiles } from '../../../shared/ipc'
import type { Project } from '../../../shared/workspace'
import { treeRows, useOpenFolders, type LoadedFolders, type TreeRow } from '../state/fileTree'
import { fileIconOf, splitName } from '../state/fileIcon'
import { useTouched } from '../state/useTouched'
import { useUi } from '../state/uiStore'
import { FileIcon, FolderIcon } from './FileIcon'
import { ChevronIcon, SearchIcon } from './icons'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

const INDENT_PX = 13
const NO_FOLDERS: readonly string[] = []

interface FileTreeProps {
  project: Project
  /** 바뀌면 다시 읽는다 (터미널의 일이 시작되거나 끝났을 때: 계속 도는 타이머 없이 새 파일이 보이게) */
  refreshKey: string
}

/** 폴더 하나를 읽은 결과 (못 읽었으면 까닭) */
async function readFolder(projectId: string, path: string): Promise<LoadedFolders> {
  const result = await window.multiterm.files.folder(projectId, path).catch(() => null)
  return { [path]: result === null ? t('폴더를 읽지 못했어요.') : result.ok ? result.data : result.error }
}

export function FileTree({ project, refreshKey }: FileTreeProps) {
  useLanguage()
  const projectId = project.id
  const openList = useOpenFolders((state) => state.open[projectId] ?? NO_FOLDERS)
  const toggle = useOpenFolders((state) => state.toggle)
  const setFinderOpen = useUi((state) => state.setFinderOpen)
  const openFileView = useUi((state) => state.openFileView)
  const viewed = useUi((state) => (state.fileView?.projectId === projectId ? state.fileView.path : null))
  const [folders, setFolders] = useState<LoadedFolders | null>(null)
  const [changed, setChanged] = useState<ChangedFiles>({})
  const [touches, setTouches] = useState(0)
  useTouched(projectId, () => setTouches((count) => count + 1))
  const rows = useMemo(() => treeRows(folders ?? {}, new Set(openList), changed), [folders, openList, changed])

  // 처음, 파일이 바뀌었을 때, 터미널의 일이 바뀌었을 때, 창으로 돌아왔을 때: 펼쳐 둔 폴더와 바뀐 파일을 다시 읽는다.
  useEffect(() => {
    let isAlive = true
    const refresh = async (): Promise<void> => {
      const paths = ['', ...(useOpenFolders.getState().open[projectId] ?? [])]
      const [loaded, changes] = await Promise.all([
        Promise.all(paths.map((path) => readFolder(projectId, path))),
        window.multiterm.files.changed(projectId).catch((): ChangedFiles => ({}))
      ])
      if (!isAlive) return
      setFolders(Object.assign({}, ...loaded) as LoadedFolders)
      setChanged(changes)
    }
    const onFocus = (): void => void refresh()
    void refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      isAlive = false
      window.removeEventListener('focus', onFocus)
    }
  }, [projectId, refreshKey, touches])

  function press(row: TreeRow): void {
    if (row.kind === 'file') return openFileView(projectId, row.path, 'preview')
    toggle(projectId, row.path)
    if (!row.isOpen) void readFolder(projectId, row.path).then((loaded) => setFolders((current) => ({ ...current, ...loaded })))
  }

  return (
    <section className="filetree" aria-label={t('{0}의 파일', project.name)}>
      <header className="filetree__head">
        <span className="filetree__title" title={project.path}>
          {project.name}
        </span>
        <button type="button" className="icon-btn" aria-label={t('파일 찾기')} title={t('파일 이름으로 찾기')} onClick={() => setFinderOpen(true)}>
          <SearchIcon size={14} />
        </button>
      </header>
      <div className="filetree__rows">
        {folders === null && <p className="filetree__note">{t('읽는 중…')}</p>}
        {folders !== null && rows.length === 0 && <p className="filetree__note">{t('빈 폴더예요.')}</p>}
        {rows.map((row) => (
          <Row key={`${row.kind}:${row.path}`} row={row} isViewed={row.kind === 'file' && row.path === viewed} onPress={press} />
        ))}
      </div>
    </section>
  )
}

/** ↑↓: 줄 옮기기 · → 펼치기 · ← 접기 */
function handleRowKey(event: KeyboardEvent<HTMLButtonElement>, row: TreeRow, press: () => void): void {
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    const all = [...(event.currentTarget.closest('.filetree')?.querySelectorAll<HTMLButtonElement>('button.filetree__row') ?? [])]
    all[all.indexOf(event.currentTarget) + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
    return
  }
  const wants = event.key === 'ArrowRight' ? !row.isOpen : event.key === 'ArrowLeft' ? row.isOpen : false
  if (row.kind === 'folder' && wants) press()
}

function Row({ row, isViewed, onPress }: { row: TreeRow; isViewed: boolean; onPress(row: TreeRow): void }) {
  useLanguage()
  const style = { paddingLeft: 8 + row.depth * INDENT_PX }
  if (row.kind === 'more' || row.kind === 'error') {
    return (
      <p className="filetree__note" style={style}>
        {row.kind === 'more' ? t('{0}개 더 있어요 (파일 찾기로 찾아 주세요)', row.hidden ?? 0) : row.name}
      </p>
    )
  }
  const isFolder = row.kind === 'folder'
  const { stem, extension } = isFolder ? { stem: row.name, extension: '' } : splitName(row.name)
  const mark = row.change && !isFolder ? t(row.change === 'new' ? '새 파일' : '수정') : null
  return (
    <button
      type="button"
      className={`filetree__row${isViewed ? ' filetree__row--on' : ''}${row.change ? ' filetree__row--changed' : ''}`}
      style={style}
      title={row.path}
      // 보이는 이름은 둘로 나뉘어 있어서, 읽어 주는 이름은 하나로 준다
      aria-label={mark ? `${row.name} ${mark}` : row.name}
      aria-expanded={isFolder ? row.isOpen : undefined}
      aria-current={isViewed ? 'true' : undefined}
      onClick={() => onPress(row)}
      onKeyDown={(event) => handleRowKey(event, row, () => onPress(row))}
    >
      <span className={`filetree__arrow${row.isOpen ? ' filetree__arrow--open' : ''}`}>{isFolder && <ChevronIcon size={12} />}</span>
      {isFolder ? <FolderIcon isOpen={row.isOpen} /> : <FileIcon name={fileIconOf(row.name)} />}
      <span className="filetree__name">
        <span className="filetree__stem">{stem}</span>
        {extension && <span className="filetree__extension">{extension}</span>}
      </span>
      {mark && <span className="filetree__mark">{mark}</span>}
    </button>
  )
}
