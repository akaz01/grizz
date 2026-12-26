// 전문가형: 프로젝트 파일 목록 · 한 파일의 바뀐 줄 · 폴더에서 보기.
// 화면이 보낸 경로는 믿지 않는다: 프로젝트 폴더 안의 상대 경로만, 실제 경로(링크를 따라간 뒤)도 폴더 안이어야 한다.
// git은 runSafeGit으로만 부른다 (저장소 설정에 숨은 명령이 실행되지 않게). 바뀐 줄은 git diff 대신 직접 비교한다.
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, win32 } from 'node:path'
import type { FileView, Result } from '../../shared/ipc'
import { decodeText } from '../../shared/decodeText'
import { hasUnsafeChar, isShortcutFile } from '../../shared/unsafeText'
import { runSafeGit } from '../git/safeGit'
import { unifiedDiff } from './lineDiff'
import { t } from '../../shared/i18n'
import { hostPath } from '../hostPath'

const GIT_TIMEOUT_MS = 8000
/** 파일 찾기에 넘길 최대 수 */
const MAX_LIST = 20_000
/** git이 아닌 폴더를 훑을 때의 한도 (렉 없게) */
const MAX_WALK = 5_000
const MAX_DEPTH = 8
/** 한 번에 있는지 확인할 파일 수 (터미널 한 줄에 나온 이름들) */
const MAX_EXISTING_CHECK = 40
/** 보기 화면에 보여 줄 최대 크기 */
const MAX_VIEW_BYTES = 512 * 1024
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.next', '.multiterm', 'release', 'coverage', '.venv', '__pycache__'])

function git(cwd: string, args: string[], maxBuffer = 32 * 1024 * 1024): Promise<string | null> {
  return runSafeGit(cwd, args, { timeoutMs: GIT_TIMEOUT_MS, maxBuffer })
}

/** 화면이 보낸 상대 경로를 검사한다. 절대 경로·".."·빈 값은 거절. (구분자는 / 로 맞춘다) */
export function safeRelative(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw || raw.length > 1024 || hasUnsafeChar(raw)) return null
  if (isAbsolute(raw) || win32.isAbsolute(raw)) return null
  const parts = raw.split(/[\\/]+/).filter((part) => part && part !== '.')
  if (parts.length === 0 || parts.some((part) => part === '..')) return null
  return parts.join('/')
}

export function isInside(parent: string, child: string): boolean {
  const relativePath = hostPath.relative(parent, child)
  return Boolean(relativePath) && relativePath.split(/[\\/]/)[0] !== '..' && !hostPath.isAbsolute(relativePath)
}

export type Located = { kind: 'found'; path: string } | { kind: 'missing' } | { kind: 'outside' }

/**
 * 프로젝트 안의 상대 경로(safeRelative를 거친 것)가 가리키는 실제 위치.
 * 링크(심볼릭 링크·junction)를 거치면 따라가지 않고 'outside'로 본다: 네트워크 폴더로 이어진 링크는 따라가기만 해도
 * 그 서버에 접속해 Windows 로그인 정보가 나갈 수 있다. (목록에도 링크는 보이지 않는다)
 */
export async function locateInside(root: string, path: string): Promise<Located> {
  let current = root
  for (const part of path.split('/')) {
    current = join(current, part)
    const info = await lstat(current).catch(() => null)
    if (!info) return { kind: 'missing' }
    if (info.isSymbolicLink()) return { kind: 'outside' }
  }
  const [realRoot, real] = await Promise.all([realpath(root).catch(() => null), realpath(current).catch(() => null)])
  if (!realRoot || !real) return { kind: 'missing' }
  return isInside(realRoot, real) ? { kind: 'found', path: real } : { kind: 'outside' }
}

/** 프로젝트 파일 목록 (상대 경로, / 구분). git이면 git이 아는 파일과 무시하지 않는 새 파일, 아니면 폴더를 훑는다. */
export async function listProjectFiles(root: string): Promise<string[]> {
  const out = await git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'])
  // 줄바꿈·방향 글자가 든 이름은 목록에서 뺀다 (입력칸에서 명령 줄이 갈라지거나 이름이 다르게 보이지 않게)
  const files = out !== null ? [...new Set(out.split('\0'))] : await walk(root)
  return files.filter((file) => file && !hasUnsafeChar(file)).slice(0, MAX_LIST)
}

async function walk(root: string): Promise<string[]> {
  const found: string[] = []
  let level: string[] = ['']
  for (let depth = 0; depth < MAX_DEPTH && level.length > 0 && found.length < MAX_WALK; depth++) {
    const next: string[] = []
    for (const dir of level) {
      const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        const path = dir ? `${dir}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) next.push(path)
        } else if (entry.isFile()) {
          found.push(path)
          if (found.length >= MAX_WALK) return found
        }
      }
    }
    level = next
  }
  return found
}

/** 한 파일 보기: 마지막 커밋과 비교한 바뀐 줄(diff), 그리고 파일 내용 (너무 크거나 글이 아니면 내용은 빼고 알린다) */
export async function readFileView(root: string, raw: unknown): Promise<Result<FileView>> {
  const path = safeRelative(raw)
  if (!path) return { ok: false, error: t('파일 경로가 올바르지 않아요.') }
  if (!(await stat(root).catch(() => null))) return { ok: false, error: t('프로젝트 폴더를 찾을 수 없어요.') }
  const located = await locateInside(root, path)
  if (located.kind === 'outside') return { ok: false, error: t('프로젝트 폴더 밖의 파일은 열 수 없어요.') }
  const realFile = located.kind === 'found' ? located.path : null

  const head = await readHeadBlob(root, path)
  let content: string | null = null
  let isTooLarge = false
  let isBinary = false
  const info = realFile ? await stat(realFile).catch(() => null) : null
  if (info?.isFile()) {
    if (info.size > MAX_VIEW_BYTES) isTooLarge = true
    else {
      const bytes = await readFile(realFile as string).catch(() => null)
      const text = bytes && decodeText(bytes)
      if (text !== null && text.slice(0, 8000).includes('\0')) isBinary = true
      else content = text
    }
  }
  // 마지막 커밋의 글이 UTF-8이 아니면(cp949 등) 견주지 않는다: 모든 줄이 바뀐 것처럼 보인다
  const isHeadText = head.kind === 'blob' && !head.text.slice(0, 8000).includes('\0') && !head.text.includes(String.fromCharCode(0xfffd))
  let diff: string | null = null
  if (isHeadText && !info) diff = unifiedDiff(head.text, '') || null
  else if (isHeadText && content !== null) diff = unifiedDiff(head.text, content) || null
  if (!info && !diff) return { ok: false, error: t('파일을 찾을 수 없어요.') }
  const isNew = head.kind === 'missing' && !!info
  return { ok: true, data: { path, diff, content, isNew, isTooLarge, isBinary, isDeleted: !info } }
}

type HeadBlob = { kind: 'blob'; text: string } | { kind: 'missing' } | { kind: 'tooLarge' } | { kind: 'noRepo' }

/** 마지막 커밋(HEAD)에 있던 이 파일의 내용. 경로는 프로젝트 폴더 기준(./)이라 폴더가 저장소의 하위 폴더여도 맞다. */
async function readHeadBlob(root: string, path: string): Promise<HeadBlob> {
  const spec = `HEAD:./${path}`
  const text = await git(root, ['cat-file', 'blob', spec], MAX_VIEW_BYTES)
  if (text !== null) return { kind: 'blob', text }
  if ((await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])) === null) return { kind: 'noRepo' }
  return (await git(root, ['rev-parse', '--verify', '--quiet', spec])) === null ? { kind: 'missing' } : { kind: 'tooLarge' }
}

/** 기본 프로그램으로 열 파일의 실제 경로 (폴더 안일 때만) */
export async function resolveOpenTarget(root: string, raw: unknown): Promise<string | null> {
  const path = safeRelative(raw)
  if (!path) return null
  const located = await locateInside(root, path)
  if (located.kind !== 'found') return null
  const info = await stat(located.path).catch(() => null)
  return info?.isFile() ? located.path : null
}

/** 링크(심볼릭 링크·junction)를 하나도 거치지 않는 보통 파일인지. 링크는 따라가지 않는다. (네트워크 폴더로 이어질 수 있다) */
async function isPlainFile(root: string, path: string): Promise<boolean> {
  const parts = path.split(/[\\/]/)
  let current = root
  for (const [index, part] of parts.entries()) {
    current = join(current, part)
    const info = await lstat(current).catch(() => null)
    const isExpected = index === parts.length - 1 ? info?.isFile() : info?.isDirectory()
    if (!isExpected || info?.isSymbolicLink()) return false
  }
  return true
}

/** 화면이 보낸 경로 중 프로젝트 안에 정말 있는 파일만. 바로가기류는 탐색기로 열 수 없으니 뺀다. */
export async function existingFiles(root: string, raw: unknown): Promise<string[]> {
  if (!Array.isArray(raw)) return []
  const paths = raw.slice(0, MAX_EXISTING_CHECK).filter((path): path is string => typeof path === 'string' && !isShortcutFile(path))
  const isThere = await Promise.all(
    paths.map((path) => {
      const safe = safeRelative(path)
      return safe ? isPlainFile(root, safe) : false
    })
  )
  return paths.filter((_path, index) => isThere[index])
}
