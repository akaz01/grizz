// 왼쪽 [파일] 목록: 보고 있는 프로젝트의 폴더와 파일. 폴더는 펼칠 때 그 폴더만 읽고, 파일을 누르면 가운데에 보기 전용으로 연다.
import { useMemo, type KeyboardEvent } from 'react'
import type { Project } from '../../../shared/workspace'
import { treeRows, useOpenFolders, type TreeRow } from '../state/fileTree'
import { fileIconOf, splitName } from '../state/fileIcon'
import { useFolders } from '../state/useFolders'
import { useUi } from '../state/uiStore'
import { FileIcon, FolderIcon } from './FileIcon'
import { ChevronIcon, SearchIcon } from './icons'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

const INDENT_PX = 13
/** 이보다 깊으면 더 들이지 않는다 (목록 폭이 정해져 있어 이름 자리가 없어진다) */
const MAX_INDENT = 6
/** 이 깊이부터는 "새 파일·수정" 글자 대신 점만 찍는다 */
const SHORT_MARK_DEPTH = 4
const NO_FOLDERS: readonly string[] = []

interface FileTreeProps {
  project: Project
  /** 바뀌면 다시 읽는다 (터미널의 일이 시작되거나 끝났을 때: 계속 도는 타이머 없이 새 파일이 보이게) */
  refreshKey: string
}

export function FileTree({ project, refreshKey }: FileTreeProps) {
  useLanguage()
  const projectId = project.id
  const openList = useOpenFolders((state) => state.open[projectId] ?? NO_FOLDERS)
  const toggle = useOpenFolders((state) => state.toggle)
  const setFinderOpen = useUi((state) => state.setFinderOpen)
  const openFileView = useUi((state) => state.openFileView)
  const viewed = useUi((state) => (state.fileView?.projectId === projectId ? state.fileView.path : null))
  const { folders, changed, load } = useFolders(projectId, refreshKey)
  const rows = useMemo(() => treeRows(folders ?? {}, new Set(openList), changed), [folders, openList, changed])

  function press(row: TreeRow): void {
    if (row.kind === 'file') return openFileView(projectId, row.path, 'preview')
    toggle(projectId, row.path)
    if (!row.isOpen) load(row.path)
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
  const style = { paddingLeft: 8 + Math.min(row.depth, MAX_INDENT) * INDENT_PX }
  if (row.kind === 'more' || row.kind === 'error') {
    return (
      <p className="filetree__note" style={style}>
        {row.kind === 'more' ? t('{0}개 더 있어요 (파일 찾기로 찾아 주세요)', row.hidden ?? 0) : row.name}
      </p>
    )
  }
  const isFolder = row.kind === 'folder'
  const { stem, extension } = isFolder ? { stem: row.name, extension: '' } : splitName(row.name)
  // 폴더는 색으로만 보이므로, 읽어 주는 이름에는 글로 넣는다
  const mark = row.change ? t(row.change === 'new' ? (isFolder ? '새 폴더' : '새 파일') : '수정') : null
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
      {mark && !isFolder && <span className="filetree__mark">{row.depth < SHORT_MARK_DEPTH ? mark : '●'}</span>}
    </button>
  )
}
