// 파일 이름으로 가운데 화면에서 어떻게 보여 줄지 정한다.

export type PreviewKind =
  | 'text'
  | 'markdown'
  | 'html'
  | 'image'
  | 'pdf'
  | 'video'
  | 'audio'
  | 'hwp'
  | 'docx'
  | 'slides'
  | 'sheet'
  | 'csv'
  /** 화면으로 보여 줄 내용이 없는 파일 (파일 정보만 보인다) */
  | 'none'

const EXTENSIONS: Partial<Record<PreviewKind, readonly string[]>> = {
  markdown: ['md', 'markdown', 'mdx'],
  html: ['html', 'htm'],
  image: ['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg'],
  pdf: ['pdf'],
  video: ['mp4', 'm4v', 'webm', 'ogv', 'mov'],
  audio: ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus'],
  hwp: ['hwp', 'hwpx'],
  docx: ['docx', 'docm'],
  slides: ['pptx', 'pptm', 'ppsx'],
  sheet: ['xlsx', 'xlsm'],
  csv: ['csv', 'tsv'],
  none: [
    ...['exe', 'dll', 'msi', 'sys', 'com', 'scr', 'lnk', 'iso', 'bin', 'dat', 'so', 'dylib', 'node', 'wasm', 'class', 'jar', 'pyc', 'o', 'obj', 'lib', 'a'],
    ...['zip', '7z', 'rar', 'gz', 'tgz', 'tar', 'bz2', 'xz', 'zst', 'cab', 'asar', 'apk', 'aab', 'ipa', 'dmg'],
    ...['doc', 'xls', 'ppt', 'xlsb', 'psd', 'ai', 'indd', 'sketch', 'fig', 'dwg', 'dxf', 'blend', 'fbx', 'heic', 'heif', 'tif', 'tiff', 'raw'],
    ...['ttf', 'otf', 'woff', 'woff2', 'eot', 'sqlite', 'sqlite3', 'db', 'mdb', 'accdb', 'avi', 'mkv', 'wmv', 'flv', 'wma', 'mid']
  ]
}
const KIND_OF = new Map(Object.entries(EXTENSIONS).flatMap(([kind, names]) => (names ?? []).map((name) => [name, kind as PreviewKind] as const)))

export const extensionOf = (path: string): string => /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase() ?? ''

export const previewKindOf = (path: string): PreviewKind => KIND_OF.get(extensionOf(path)) ?? 'text'

/**
 * 원래 프로그램으로 열어도 되는 종류: 문서·그림·영상·소리와 보통 글.
 * 허용 목록이다: 여는 순간 프로그램이 도는 것(exe·bat·js·py·lnk 등)과 매크로가 든 문서(docm·xlsm·pptm)는 넣지 않는다.
 * 옛 형식(doc·xls·ppt)은 매크로가 들었는지 이름으로 알 수 없지만 흔히 쓰여 넣는다: 매크로는 Office가 묻고 나서 돌린다.
 */
const OPENABLE = new Set([
  ...['hwp', 'hwpx', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'pdf', 'csv', 'tsv', 'txt', 'md', 'markdown', 'log', 'json', 'html', 'htm'],
  ...['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'heic', 'tif', 'tiff', 'psd', 'ai'],
  ...['mp4', 'm4v', 'webm', 'mov', 'avi', 'mkv', 'wmv', 'mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus']
])
export const canOpenOutside = (path: string): boolean => OPENABLE.has(extensionOf(path))

/** 글자로도 볼 수 있는 종류 ([보기 | 원본]을 함께 보인다) */
export const hasSource = (kind: PreviewKind, path: string): boolean =>
  kind === 'markdown' || kind === 'html' || kind === 'csv' || extensionOf(path) === 'svg'

/** 가운데 화면이 파일을 읽어 갈 주소와 파일 정보 */
export interface PreviewInfo {
  url: string
  size: number
  /** 마지막으로 바뀐 때 (ms) */
  modifiedAt: number
}

/** 프로젝트의 파일 하나(와 웹 페이지가 쓰는 옆 파일)만 읽어 주는 주소의 앞부분 */
export const FILE_SCHEME = 'grizz-file'
/** 앱에 함께 든 문서 보기 부품(한글 엔진, pdf 글꼴)을 읽어 주는 주소의 앞부분 */
export const ENGINE_SCHEME = 'grizz-engine'
