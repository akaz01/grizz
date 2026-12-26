// 격리 일꾼이 자기 작업 폴더의 .multiterm 안에 쓴 파일을 앱이 읽을 때의 검사.
// 앱은 일꾼의 보안 상자 밖에서 돌므로, 링크(junction·symlink)로 폴더 밖을 가리키는 파일을 따라가 읽지 않게 한다.
import { readFile, realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Result } from '../../shared/ipc'
import { hostPath } from '../hostPath'

/** child가 parent 안에 있는지 (같은 경로는 아님, 대소문자 무시) */
function isInside(parent: string, child: string): boolean {
  const relative = hostPath.relative(parent, child)
  return Boolean(relative) && relative.split(/[\\/]/)[0] !== '..' && !hostPath.isAbsolute(relative)
}

/**
 * allowedDir 안의 파일을 읽는다. 실제 경로(링크를 따라간 뒤)도 그 안이어야 하고,
 * 보통 파일이어야 하며, 읽기 전에 크기를 확인한다.
 */
export async function readFileInside(baseDir: string, allowedDir: string, raw: string, maxBytes: number): Promise<Result<string>> {
  const outside: Result<string> = { ok: false, error: `the file must be inside ${allowedDir}` }
  const source = resolve(baseDir, raw)
  if (!isInside(allowedDir, source)) return outside
  const [realAllowed, realSource] = await Promise.all([realpath(allowedDir).catch(() => null), realpath(source).catch(() => null)])
  if (!realSource) return { ok: false, error: `cannot read ${raw}` }
  if (!realAllowed || !isInside(realAllowed, realSource)) return outside
  const info = await stat(realSource).catch(() => null)
  if (!info || !info.isFile()) return { ok: false, error: `${raw} is not a file` }
  if (info.size > maxBytes) return { ok: false, error: `${raw} is too large (max ${Math.floor(maxBytes / 1024)} KB)` }
  const text = await readFile(realSource, 'utf8').catch(() => null)
  return text === null ? { ok: false, error: `cannot read ${raw}` } : { ok: true, data: text }
}
