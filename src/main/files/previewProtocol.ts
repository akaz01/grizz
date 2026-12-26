// 가운데 파일 보기가 파일을 읽어 가는 통로. 화면에 파일 경로를 열어 주는 대신, 볼 때마다 추측할 수 없는 주소를 하나 내준다.
// - 보통 파일: 그 파일 하나만 읽힌다.
// - 웹 페이지·마크다운: 같은 프로젝트의 옆 파일 가운데 웹 페이지에 쓰는 종류(그림·모양·스크립트 등)만 읽힌다. 비밀·설정 파일은 뺀다.
// 웹 페이지는 앱과 다른 출처로 가둔다(sandbox). 처음에는 스크립트와 인터넷이 막혀 있고, 사용자가 [켜기]를 누른 주소만 풀린다.
import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { protocol } from 'electron'
import { GUARDED_NAME } from '../../shared/autoAccept'
import type { Result } from '../../shared/ipc'
import { ENGINE_SCHEME, extensionOf, FILE_SCHEME, type PreviewInfo } from '../../shared/previewKind'
import { locateInside, safeRelative } from './projectFiles'
import { t } from '../../shared/i18n'
import { hostPath, nameForm } from '../hostPath'

export type PreviewScope = 'file' | 'page' | 'live-page'

interface Grant {
  root: string
  path: string
  scope: PreviewScope
}

/** 내준 주소를 기억하는 수 (오래된 것부터 버린다: 보고 있는 파일은 하나뿐이다) */
const MAX_GRANTS = 30
const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json', wasm: 'application/wasm', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', pdf: 'application/pdf'
}
/** 스크립트가 읽으면 뜻이 있는 것: 켜 둔 웹 페이지에는 그 페이지의 폴더 아래 것만 내준다 */
const READABLE_BY_SCRIPTS = new Set(['js', 'mjs', 'json', 'html', 'htm', 'wasm'])
/** Windows가 다른 이름으로 같은 파일을 여는 표기: 짧은 이름(CLAUDE~1), 다른 흐름(:$DATA). 이름 검사를 비켜 가므로 받지 않는다 */
const ALIAS = /:|~\d/
const APP_FOLDER = '.multiterm'
const LOCKED_PAGE = `sandbox; default-src 'none'; img-src ${FILE_SCHEME}: data:; style-src ${FILE_SCHEME}: 'unsafe-inline'; font-src ${FILE_SCHEME}: data:; media-src ${FILE_SCHEME}: data:`
const LIVE_PAGE = `sandbox allow-scripts allow-forms; default-src * ${FILE_SCHEME}: data: blob: 'unsafe-inline' 'unsafe-eval'; frame-src 'none'`

/** 앱이 켜지기 전에 한 번 불러야 한다. */
export function registerPreviewSchemes(): void {
  const privileges = { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
  protocol.registerSchemesAsPrivileged([FILE_SCHEME, ENGINE_SCHEME].map((scheme) => ({ scheme, privileges })))
}

const refuse = (status: number): Response => new Response(null, { status })

/** 'bytes=0-99' → [0, 99]. 없거나 읽을 수 없는 모양이면 null, 범위 밖이면 'outside' */
export function parseRange(header: string | null, size: number): [number, number] | 'outside' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '')
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  return start > end || start >= size ? 'outside' : [start, end]
}

/** 파일을 답으로. 영상·소리는 필요한 부분만 읽어 간다(Range). */
async function sendFile(request: Request, file: string, headers: Record<string, string>): Promise<Response> {
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return refuse(404)
  const range = parseRange(request.headers.get('range'), info.size)
  if (range === 'outside') return new Response(null, { status: 416, headers: { 'content-range': `bytes */${info.size}` } })
  const [start, end] = range ?? [0, info.size - 1]
  const all = {
    ...headers,
    'content-type': TYPES[extensionOf(file)] ?? 'application/octet-stream',
    'content-length': String(Math.max(0, end - start + 1)),
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(range ? { 'content-range': `bytes ${start}-${end}/${info.size}` } : {})
  }
  const body = request.method === 'HEAD' || info.size === 0 ? null : (Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream)
  return new Response(body, { status: range ? 206 : 200, headers: all })
}

export class PreviewFiles {
  private readonly grants = new Map<string, Grant>()

  /** 볼 파일의 주소를 내준다. 경로는 프로젝트 폴더 안의 상대 경로만 받는다. */
  async grant(root: string, raw: unknown, scope: PreviewScope): Promise<Result<PreviewInfo>> {
    const path = safeRelative(raw)
    const file = path && (await this.locate(root, path))
    const info = file ? await stat(file).catch(() => null) : null
    if (!path || !info?.isFile()) return { ok: false, error: t('파일을 찾을 수 없어요.') }
    // 스크립트를 켜 둔 주소는 한 번에 하나만 산다: 다른 파일로 옮기거나 [끄기]를 누르면 앞의 주소는 더 읽히지 않는다
    for (const [old, given] of this.grants) if (given.scope === 'live-page') this.grants.delete(old)
    const id = randomBytes(16).toString('hex')
    this.grants.set(id, { root, path, scope })
    for (const old of [...this.grants.keys()].slice(0, Math.max(0, this.grants.size - MAX_GRANTS))) this.grants.delete(old)
    const url = `${FILE_SCHEME}://${id}/${path.split('/').map(encodeURIComponent).join('/')}`
    return { ok: true, data: { url, size: info.size, modifiedAt: info.mtimeMs } }
  }

  /** 실제 위치 (프로젝트 안이고 링크를 거치지 않을 때만) */
  private async locate(root: string, path: string): Promise<string | null> {
    const located = await locateInside(root, path)
    return located.kind === 'found' ? located.path : null
  }

  async answer(request: Request): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405)
    const url = new URL(request.url)
    const grant = this.grants.get(url.hostname)
    const path = safeRelative(decodePath(url.pathname))
    if (!grant || !path || (path !== grant.path && ALIAS.test(path))) return refuse(404)
    const isTarget = path === grant.path
    // 켜 둔 스크립트가 소스·문서까지 읽어 밖으로 보내지 못하게, 옆 파일은 웹 페이지에 쓰는 종류만 내준다
    if (!isTarget && (grant.scope === 'file' || !isPagePart(path))) return refuse(403)
    const file = await this.locate(grant.root, path)
    if (!file) return refuse(404)
    // 링크를 따라간 실제 이름으로도 다시 본다
    const actual = hostPath.relative(await realpath(grant.root), file).replaceAll('\\', '/')
    if (!isTarget && !isPagePart(actual)) return refuse(403)
    // 앱의 폴더(.multiterm)에는 붙여넣은 화면 그림이 있다: 켜 둔 페이지가 밖으로 보내지 못하게
    if (!isTarget && grant.scope === 'live-page' && actual.split('/').some((part) => part.toLowerCase() === APP_FOLDER)) return refuse(403)
    const folder = grant.path.slice(0, grant.path.lastIndexOf('/') + 1)
    if (!isTarget && grant.scope === 'live-page' && READABLE_BY_SCRIPTS.has(extensionOf(actual)) && !nameForm(actual).startsWith(nameForm(folder))) return refuse(403)
    return sendFile(request, file, {
      // 앱 화면이 문서를, 켜 둔 웹 페이지가 자기 모듈·글꼴을 읽을 수 있게 (주소를 모르면 읽지 못한다)
      'access-control-allow-origin': '*',
      // 어떤 파일이 화면(frame)으로 열리든 갇힌 채로 열린다
      // 이름 찾기(DNS)만으로 "열어 봤다"가 밖에 알려지지 않게
      'x-dns-prefetch-control': 'off',
      'content-security-policy': grant.scope === 'live-page' ? LIVE_PAGE : LOCKED_PAGE
    })
  }
}

/** 웹 페이지가 옆에서 가져다 쓰는 종류이고, 비밀·설정 파일이 아닌지 */
const isPagePart = (path: string): boolean => extensionOf(path) !== 'pdf' && Object.hasOwn(TYPES, extensionOf(path)) && !path.split('/').some((part) => GUARDED_NAME.test(part))

function decodePath(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname).replace(/^\/+/, '')
  } catch {
    return null
  }
}

/** 부품 폴더 (열쇠는 주소의 앞 이름). 설치판이면 resources 아래, 개발판이면 저장소 안 */
export interface EngineFolders {
  hwp: string
  pdf: string
}

/** 앱에 함께 든 부품만 읽어 준다: 이름이 정해진 폴더 바로 아래의 파일 */
export async function answerEngine(request: Request, folders: EngineFolders): Promise<Response> {
  const url = new URL(request.url)
  const folder = Object.hasOwn(folders, url.hostname) ? folders[url.hostname as keyof EngineFolders] : null
  const path = safeRelative(decodePath(url.pathname))
  if (!folder || !path || request.method !== 'GET') return refuse(404)
  return sendFile(request, join(folder, path), { 'access-control-allow-origin': '*' })
}

export function servePreviews(files: PreviewFiles, folders: EngineFolders): void {
  protocol.handle(FILE_SCHEME, (request) => files.answer(request).catch(() => refuse(500)))
  protocol.handle(ENGINE_SCHEME, (request) => answerEngine(request, folders).catch(() => refuse(500)))
}
