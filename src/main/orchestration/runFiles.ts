// 지휘에서 주고받는 파일(지시문·결과)은 프로젝트 안 `.multiterm/runs/<지휘번호>/` 에만 둔다.
// 긴 글은 명령줄 인자로 넘기지 않고 파일로 넘긴다. (mterm.cmd의 %변수% 치환·따옴표 문제를 피함)
import { lstat, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import type { Result } from '../../shared/ipc'
import { MAILBOX_PARENT } from '../../shared/control'
import { stripBom } from './helperModel'
import { hostPath, isSameRealPath } from '../hostPath'

export const RUNS_DIR = 'runs'
const MAX_RUN_FILE_BYTES = 256 * 1024

/** 프로젝트 기준 지휘 폴더 (예: .multiterm/runs/r-1a2b3c4d) */
export function runFolderOf(runId: string): string {
  return `${MAILBOX_PARENT}/${RUNS_DIR}/${runId}`
}

function isInside(dir: string, file: string): boolean {
  const relative = hostPath.relative(dir, file)
  const first = relative.split(/[\\/]/)[0]
  // "..memo.md" 같은 이름은 괜찮고, ".." 로 올라가는 경로만 막는다.
  return relative !== '' && first !== '..' && !hostPath.isAbsolute(relative)
}

/** 링크(심볼릭 링크·정션)로 다른 곳을 가리키는 폴더인지 */
async function isLinkedFolder(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink()
  } catch {
    return false
  }
}

/** 지휘 폴더를 만들고 `.multiterm` 전체가 git에 섞이지 않게 한다. (`.multiterm` 이 링크면 따라가지 않는다) */
export async function ensureRunFolder(projectPath: string, runId: string): Promise<void> {
  if (await isLinkedFolder(hostPath.join(projectPath, MAILBOX_PARENT))) return
  await mkdir(hostPath.join(projectPath, runFolderOf(runId)), { recursive: true, mode: 0o700 })
  await writeFile(hostPath.join(projectPath, MAILBOX_PARENT, '.gitignore'), '*\n', { flag: 'wx' }).catch(() => {})
}

/**
 * 지휘자·일꾼이 알려 준 파일 경로를 확인한다.
 * 지휘 폴더 안에 있는 실제 파일이어야 하고(링크로 밖을 가리키면 안 됨), 너무 크면 안 된다.
 * 성공하면 프로젝트 기준 경로(/ 구분)를 돌려준다.
 */
export async function resolveRunFile(projectPath: string, runId: string, raw: string): Promise<Result<string>> {
  const folder = runFolderOf(runId)
  const runDir = hostPath.join(projectPath, folder)
  // 맥에서 \ 는 이름에 쓸 수 있는 글자다. 나중에 / 로 바뀌면 검사한 파일이 아닌 곳을 가리키므로 받지 않는다.
  if (hostPath.sep === '/' && raw.includes('\\')) return { ok: false, error: 'use / in file paths, not a backslash' }
  const target = hostPath.resolve(projectPath, raw.trim())
  if (!isInside(runDir, target)) return { ok: false, error: `files must be inside ${folder}/` }
  try {
    const [realProject, realDir, realFile] = await Promise.all([realpath(projectPath), realpath(runDir), realpath(target)])
    // 지휘 폴더(또는 그 위 폴더)가 링크로 프로젝트 밖을 가리키면 거절한다.
    const expectedDir = hostPath.join(realProject, folder)
    if (!isSameRealPath(realDir, expectedDir) || !isInside(realDir, realFile)) {
      return { ok: false, error: `files must be inside ${folder}/ (no links)` }
    }
    const info = await stat(realFile)
    if (!info.isFile()) return { ok: false, error: `not a file: ${raw}` }
    if (info.size > MAX_RUN_FILE_BYTES) return { ok: false, error: `file is too large (max ${MAX_RUN_FILE_BYTES / 1024} KB)` }
  } catch {
    return { ok: false, error: `file not found: ${raw} (write it first, inside ${folder}/)` }
  }
  return { ok: true, data: hostPath.relative(projectPath, target).split(hostPath.sep).join('/') }
}

/**
 * 앱이 만든 글을 지휘 폴더의 파일로 쓴다 (name: 폴더 없는 파일 이름). 프로젝트 기준 경로를 돌려준다.
 * 지휘 폴더가 링크면 쓰지 않고, 같은 이름의 것은 지운 뒤 새로 만든다. (일꾼이 걸어 둔 링크를 따라가 밖의 파일을 덮지 않게)
 */
export async function writeRunFile(projectPath: string, runId: string, name: string, text: string): Promise<Result<string>> {
  const folder = runFolderOf(runId)
  const runDir = hostPath.join(projectPath, folder)
  try {
    await ensureRunFolder(projectPath, runId)
    const [realProject, realDir] = await Promise.all([realpath(projectPath), realpath(runDir)])
    if (!isSameRealPath(realDir, hostPath.join(realProject, folder))) return { ok: false, error: `${folder}/ must not be a link` }
    const target = hostPath.join(realDir, name)
    await rm(target, { force: true })
    await writeFile(target, text, { encoding: 'utf8', flag: 'wx' })
    // 확인하고 쓰는 사이에 폴더가 링크로 바뀌었으면 쓴 것으로 치지 않는다
    if (!isSameRealPath(await realpath(target), target)) return { ok: false, error: `${folder}/ must not be a link` }
    return { ok: true, data: `${folder}/${name}` }
  } catch {
    return { ok: false, error: `Grizz could not write ${folder}/${name}` }
  }
}

/** 지휘 폴더 안의 글 파일을 읽는다. (맨 앞의 BOM은 뗀다) */
export async function readRunText(projectPath: string, runId: string, raw: string): Promise<Result<string>> {
  const file = await resolveRunFile(projectPath, runId, raw)
  if (!file.ok) return file
  const text = await readFile(hostPath.join(projectPath, file.data), 'utf8').catch(() => null)
  return text === null ? { ok: false, error: `cannot read ${raw}` } : { ok: true, data: stripBom(text) }
}
