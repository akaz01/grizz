// 왼쪽 [파일] 목록: 파일 이름으로 아이콘을 고르고, 이름을 줄일 부분과 늘 보일 확장자로 나눈다.
import { extensionOf, previewKindOf, type PreviewKind } from '../../../shared/previewKind'

export type FileIconName =
  | 'hwp'
  | 'sheet'
  | 'word'
  | 'slides'
  | 'pdf'
  | 'markdown'
  | 'html'
  | 'image'
  | 'video'
  | 'audio'
  | 'code'
  | 'archive'
  | 'text'
  | 'other'

const BY_KIND: Record<PreviewKind, FileIconName> = {
  hwp: 'hwp',
  sheet: 'sheet',
  csv: 'sheet',
  docx: 'word',
  slides: 'slides',
  pdf: 'pdf',
  markdown: 'markdown',
  html: 'html',
  image: 'image',
  video: 'video',
  audio: 'audio',
  text: 'text',
  none: 'other'
}

/** 보는 방식만으로는 알 수 없는 것: 가운데에서 못 보는 옛 문서·사진·영상, 압축 파일, 글 가운데 코드 */
const BY_EXTENSION = new Map<string, FileIconName>(
  (
    [
      ['sheet', ['xls', 'xlsb']],
      ['word', ['doc']],
      ['slides', ['ppt']],
      ['image', ['heic', 'heif', 'tif', 'tiff', 'raw', 'psd', 'ai']],
      ['video', ['avi', 'mkv', 'wmv', 'flv']],
      ['audio', ['wma', 'mid']],
      ['archive', ['zip', '7z', 'rar', 'gz', 'tgz', 'tar', 'bz2', 'xz', 'zst', 'cab']],
      ['code', ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'json', 'jsonc', 'css', 'scss', 'less', 'vue', 'svelte', 'py', 'ipynb', 'go', 'rs']],
      ['code', ['java', 'kt', 'kts', 'swift', 'dart', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'rb', 'php', 'lua', 'r', 'sql', 'sh', 'bash', 'ps1', 'psm1', 'bat', 'cmd']],
      ['code', ['xml', 'yml', 'yaml', 'toml', 'ini', 'gradle', 'graphql', 'proto']]
    ] as const
  ).flatMap(([icon, extensions]) => extensions.map((extension) => [extension, icon] as const))
)

export const fileIconOf = (name: string): FileIconName => BY_EXTENSION.get(extensionOf(name)) ?? BY_KIND[previewKindOf(name)]

/** 확장자로 볼 만한 끝부분 (맨 앞의 점은 숨김 파일 이름이다) */
const EXTENSION = /^(.+)(\.[a-z0-9]{1,10})$/i

export function splitName(name: string): { stem: string; extension: string } {
  const found = EXTENSION.exec(name)
  return found ? { stem: found[1], extension: found[2] } : { stem: name, extension: '' }
}
