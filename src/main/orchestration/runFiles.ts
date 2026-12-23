// 지휘에서 주고받는 파일(지시문·결과)은 프로젝트 안 `.multiterm/runs/<지휘번호>/` 에만 둔다.
// 긴 글은 명령줄 인자로 넘기지 않고 파일로 넘긴다. (mterm.cmd의 %변수% 치환·따옴표 문제를 피함)
import { lstat, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { Result } from '../../shared/ipc'
import { MAILBOX_PARENT } from '../../shared/control'
import { stripBom } from './helperModel'

export const RUNS_DIR = 'runs'
const MAX_RUN_FILE_BYTES = 256 * 1024

/** 프로젝트 기준 지휘 폴더 (예: .multiterm/runs/r-1a2b3c4d) */
export function runFolderOf(runId: string): string {
  return `${MAILBOX_PARENT}/${RUNS_DIR}/${runId}`
}

function isInside(dir: string, file: string): boolean {
  const relative = win32.relative(dir, file)
  const first = relative.split(/[\\/]/)[0]
  // "..memo.md" 같은 이름은 괜찮고, ".." 로 올라가는 경로만 막는다.
  return relative !== '' && first !== '..' && !win32.isAbsolute(relative)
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
  if (await isLinkedFolder(win32.join(projectPath, MAILBOX_PARENT))) return
  await mkdir(win32.join(projectPath, runFolderOf(runId)), { recursive: true })
  await writeFile(win32.join(projectPath, MAILBOX_PARENT, '.gitignore'), '*\n', { flag: 'wx' }).catch(() => {})
}

/**
 * 지휘자·일꾼이 알려 준 파일 경로를 확인한다.
 * 지휘 폴더 안에 있는 실제 파일이어야 하고(링크로 밖을 가리키면 안 됨), 너무 크면 안 된다.
 * 성공하면 프로젝트 기준 경로(/ 구분)를 돌려준다.
 */
export async function resolveRunFile(projectPath: string, runId: string, raw: string): Promise<Result<string>> {
  const folder = runFolderOf(runId)
  const runDir = win32.join(projectPath, folder)
  const target = win32.resolve(projectPath, raw.trim())
  if (!isInside(runDir, target)) return { ok: false, error: `files must be inside ${folder}/` }
  try {
    const [realProject, realDir, realFile] = await Promise.all([realpath(projectPath), realpath(runDir), realpath(target)])
    // 지휘 폴더(또는 그 위 폴더)가 링크로 프로젝트 밖을 가리키면 거절한다.
    const expectedDir = win32.join(realProject, folder)
    if (realDir.toLowerCase() !== expectedDir.toLowerCase() || !isInside(realDir, realFile)) {
      return { ok: false, error: `files must be inside ${folder}/ (no links)` }
    }
    const info = await stat(realFile)
    if (!info.isFile()) return { ok: false, error: `not a file: ${raw}` }
    if (info.size > MAX_RUN_FILE_BYTES) return { ok: false, error: `file is too large (max ${MAX_RUN_FILE_BYTES / 1024} KB)` }
  } catch {
    return { ok: false, error: `file not found: ${raw} (write it first, inside ${folder}/)` }
  }
  return { ok: true, data: win32.relative(projectPath, target).replace(/\\/g, '/') }
}

/**
 * 앱이 만든 글을 지휘 폴더의 파일로 쓴다 (name: 폴더 없는 파일 이름). 프로젝트 기준 경로를 돌려준다.
 * 지휘 폴더가 링크면 쓰지 않고, 같은 이름의 것은 지운 뒤 새로 만든다. (일꾼이 걸어 둔 링크를 따라가 밖의 파일을 덮지 않게)
 */
export async function writeRunFile(projectPath: string, runId: string, name: string, text: string): Promise<Result<string>> {
  const folder = runFolderOf(runId)
  const runDir = win32.join(projectPath, folder)
  try {
    await ensureRunFolder(projectPath, runId)
    const [realProject, realDir] = await Promise.all([realpath(projectPath), realpath(runDir)])
    if (realDir.toLowerCase() !== win32.join(realProject, folder).toLowerCase()) return { ok: false, error: `${folder}/ must not be a link` }
    const target = win32.join(realDir, name)
    await rm(target, { force: true })
    await writeFile(target, text, { encoding: 'utf8', flag: 'wx' })
    // 확인하고 쓰는 사이에 폴더가 링크로 바뀌었으면 쓴 것으로 치지 않는다
    if ((await realpath(target)).toLowerCase() !== target.toLowerCase()) return { ok: false, error: `${folder}/ must not be a link` }
    return { ok: true, data: `${folder}/${name}` }
  } catch {
    return { ok: false, error: `Grizz could not write ${folder}/${name}` }
  }
}

/** 지휘 폴더 안의 글 파일을 읽는다. (맨 앞의 BOM은 뗀다) */
export async function readRunText(projectPath: string, runId: string, raw: string): Promise<Result<string>> {
  const file = await resolveRunFile(projectPath, runId, raw)
  if (!file.ok) return file
  const text = await readFile(win32.join(projectPath, file.data), 'utf8').catch(() => null)
  return text === null ? { ok: false, error: `cannot read ${raw}` } : { ok: true, data: stripBom(text) }
}
