// 왼쪽 [파일] 목록의 작은 아이콘: 색 네모 안의 글자나 그림(파일 종류), 폴더. 색은 layout.css에 있다.
import type { ReactNode } from 'react'
import type { FileIconName } from '../state/fileIcon'

const letter = (text: string): ReactNode => (
  <text className="file-icon__letter" x="8" y="11.7" textAnchor="middle" fontSize={text === '한' ? 10 : 10.5}>
    {text}
  </text>
)

const GLYPHS: Record<FileIconName, ReactNode> = {
  hwp: letter('한'),
  sheet: letter('X'),
  word: letter('W'),
  slides: letter('P'),
  markdown: letter('M'),
  pdf: <path d="M4.6 11.4c1.9-.9 3.2-3.5 3.3-6.1 0-.9-.9-.9-.9 0 .1 2.5 2 4.4 4.3 4.6.9.1.9-.8 0-.8-2.3 0-4.9.8-6.5 2.1" />,
  html: <path d="M6 5.7 3.7 8 6 10.3M10 5.7 12.3 8 10 10.3" />,
  image: (
    <>
      <path d="m3.7 11 2.8-3.3 1.9 2 1.5-1.5 2.4 2.8" />
      <circle cx="10.6" cy="5.6" r=".9" />
    </>
  ),
  video: <path className="file-icon__solid" d="M6.4 5.2v5.6L11 8z" />,
  audio: (
    <>
      <path d="M6.6 10.7V5.3l4-.9v5.3" />
      <circle className="file-icon__solid" cx="5.7" cy="10.7" r="1.2" />
      <circle className="file-icon__solid" cx="9.7" cy="9.8" r="1.2" />
    </>
  ),
  code: (
    <path d="M6.3 5C5.3 5 5 5.4 5 6.2V7c0 .6-.3 1-.9 1 .6 0 .9.4.9 1v.8c0 .8.3 1.2 1.3 1.2M9.7 5c1 0 1.3.4 1.3 1.2V7c0 .6.3 1 .9 1-.6 0-.9.4-.9 1v.8c0 .8-.3 1.2-1.3 1.2" />
  ),
  archive: (
    <>
      <path d="M8 3.5v1.2M8 6v1.2M8 8.5v1" />
      <rect x="6.9" y="10" width="2.2" height="2" rx=".5" />
    </>
  ),
  text: <path d="M4.7 5.7h6.6M4.7 8h6.6M4.7 10.3h4" />,
  other: (
    <>
      <circle className="file-icon__solid" cx="5" cy="8" r=".8" />
      <circle className="file-icon__solid" cx="8" cy="8" r=".8" />
      <circle className="file-icon__solid" cx="11" cy="8" r=".8" />
    </>
  )
}

export const FileIcon = ({ name }: { name: FileIconName }) => (
  <svg className={`file-icon file-icon--${name}`} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <rect className="file-icon__tile" x="1" y="1" width="14" height="14" rx="3" />
    {GLYPHS[name]}
  </svg>
)

export const FolderIcon = ({ isOpen }: { isOpen: boolean }) => (
  <svg className={`file-icon file-icon--folder${isOpen ? ' file-icon--open' : ''}`} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    {isOpen ? (
      <>
        <path d="M1.5 12V4a1 1 0 0 1 1-1h3.4l1.6 1.7h5a1 1 0 0 1 1 1V7" />
        <path d="M1.7 13 3.6 7.6A.9.9 0 0 1 4.5 7h9.7a.8.8 0 0 1 .75 1.1l-1.65 4.3a.9.9 0 0 1-.85.6z" />
      </>
    ) : (
      <path d="M1.5 4a1 1 0 0 1 1-1h3.4l1.6 1.7h6a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" />
    )}
  </svg>
)
