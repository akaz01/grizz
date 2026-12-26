// 왼쪽 [파일] 목록: 폴더 하나의 내용(펼칠 때마다 그 폴더만 읽는다)과, 마지막 커밋 뒤로 바뀐 파일.
import { IS_MAC } from '../../shared/platform'
import { readdir } from 'node:fs/promises'
import type { ChangedFiles, FolderEntry, FolderList, Result } from '../../shared/ipc'
import { hasUnsafeChar } from '../../shared/unsafeText'
import { runSafeGit } from '../git/safeGit'
import { locateInside, safeRelative } from './projectFiles'
import { t } from '../../shared/i18n'

/** 한 폴더에서 보여 줄 최대 수 (파일이 수만 개인 폴더를 펼쳐도 멈추지 않게) */
export const MAX_FOLDER_ENTRIES = 500
/** 사람이 볼 일이 없고 아주 큰 폴더, 앱이 쓰는 폴더 */
const HIDDEN_FOLDERS = new Set(['node_modules', '.git', '.multiterm', '__pycache__', '.venv'])
const GIT_TIMEOUT_MS = 4000
const MAX_GIT_OUTPUT = 8 * 1024 * 1024

const byName = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' })
const inOrder = (a: FolderEntry, b: FolderEntry): number => Number(b.isFolder) - Number(a.isFolder) || byName.compare(a.name, b.name)

/** 폴더 하나의 내용: 폴더 먼저, 이름 순. raw가 빈 글이면 프로젝트 폴더. 링크는 밖으로 이어질 수 있어 보이지 않는다. */
export async function listFolder(root: string, raw: unknown): Promise<Result<FolderList>> {
  const path = raw === '' ? '' : safeRelative(raw)
  if (path === null) return { ok: false, error: t('폴더 경로가 올바르지 않아요.') }
  const located = path ? await locateInside(root, path) : ({ kind: 'found', path: root } as const)
  if (located.kind === 'missing') return { ok: false, error: t('폴더를 찾을 수 없어요: {0}', path) }
  if (located.kind === 'outside') return { ok: false, error: t('프로젝트 폴더 밖은 볼 수 없어요.') }
  const found = await readdir(located.path, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => error)
  // 맥이 폴더 허락을 막으면 EPERM이다
  if (found instanceof Error) return { ok: false, error: IS_MAC && found.code === 'EPERM' ? t('맥이 이 폴더를 막았어요. 시스템 설정 › 개인정보 보호 및 보안 › 파일 및 폴더에서 Grizz를 켜 주세요.') : t('폴더를 읽지 못했어요.') }
  const entries = found
    .filter((entry) => (entry.isDirectory() ? !HIDDEN_FOLDERS.has(entry.name) : entry.isFile()) && !hasUnsafeChar(entry.name))
    .map((entry): FolderEntry => ({ name: entry.name, isFolder: entry.isDirectory() }))
    .sort(inOrder)
  return { ok: true, data: { entries: entries.slice(0, MAX_FOLDER_ENTRIES), hidden: Math.max(0, entries.length - MAX_FOLDER_ENTRIES) } }
}

/** `git status --porcelain=v1 -z`를 읽는다. 이름은 저장소 기준이라 프로젝트 폴더(prefix) 기준으로 바꾼다. 지운 파일은 목록에 없으므로 뺀다. */
export function parseChangedFiles(output: string, prefix: string): ChangedFiles {
  const changed: ChangedFiles = {}
  const parts = output.split('\0')
  for (let index = 0; index < parts.length; index++) {
    const code = parts[index].slice(0, 2)
    const path = parts[index].slice(3)
    // 이름이 바뀐 파일은 옛 이름이 바로 뒤에 한 칸 더 온다.
    if (/[RC]/.test(code)) index++
    if (!path || !path.startsWith(prefix) || code[1] === 'D' || code === 'D ') continue
    changed[path.slice(prefix.length)] = code === '??' || code.includes('A') ? 'new' : 'changed'
  }
  return changed
}

/** 마지막 커밋 뒤로 바뀐 파일. 통째로 새로 생긴 폴더는 "이름/" 하나로 온다. git을 안 쓰면 비어 있다. */
export async function listChangedFiles(root: string): Promise<ChangedFiles> {
  const options = { timeoutMs: GIT_TIMEOUT_MS, maxBuffer: MAX_GIT_OUTPUT }
  const prefix = await runSafeGit(root, ['rev-parse', '--show-prefix'], options)
  if (prefix === null) return {}
  const output = await runSafeGit(root, ['status', '--porcelain=v1', '-z', '--', '.'], options)
  return output === null ? {} : parseChangedFiles(output, prefix.replace(/\r?\n$/, ''))
}
