// 대화를 시작할 때의 스크립트 모습(기준)을 만들고 저장한다. 파일 내용은 적지 않고 지문(sha256)만 적는다.
// 시작한 시각만 있으면 손대지 않은 파일은 바로 알 수 있다. 지문은 손댄 파일이 처음 내용으로 돌아왔는지 볼 때만 쓰므로 뒤에서 천천히 뜬다.
import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { hostPath, nameForm } from '../hostPath'

export type PackageScripts = Readonly<Record<string, string>>

export interface ScriptBaseline {
  /** 대화를 시작한 시각 (밀리초) */
  startedAt: number
  projectPath: string
  /** 지문을 끝까지 떴는지 (앱을 끄느라 못 마쳤으면 다음에 이어서 뜬다) */
  isCaptured: boolean
  /** 하위 폴더의 package.json을 끝까지 적었는지 */
  arePackagesCaptured: boolean
  /** package.json마다 그때의 실행 내용 */
  packages: Readonly<Record<string, PackageScripts>>
  /** 스크립트 파일마다 그때의 지문 */
  files: Readonly<Record<string, string>>
  /** "이 대화 동안 허용"한 것 */
  allowed: readonly string[]
}

export const PACKAGE_FILE = 'package.json'
const SCRIPT_FILE = /\.(?:[cm]?[jt]sx?|py|bat|cmd|ps1|sh)$/i
/** 직접 만든 스크립트가 없는 폴더 */
const SKIPPED: ReadonlySet<string> = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'site-packages'])
/** 아주 큰 프로젝트에서 컴퓨터가 오래 바쁘지 않게. 넘은 파일은 지문이 없어, 손댔으면 되돌려도 묻는다 */
const MAX_FILES = 5000
const MAX_FOLDERS = 20_000
const MAX_FILE_BYTES = 1024 * 1024

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const textValues = (value: unknown): Record<string, string> =>
  isRecord(value) ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {}

/** 프로젝트 안이면 상대 경로, 밖이면 전체 경로 (Windows는 대소문자를 가리지 않는다) */
export function keyOf(projectPath: string, path: string): string {
  const relative = hostPath.relative(projectPath, path)
  return nameForm(hostPath.isAbsolute(relative) || relative.startsWith('..') ? path : relative).replaceAll('\\', '/').toLowerCase()
}

/**
 * 마지막으로 손댄 시각. 내용을 고친 시각(mtime)은 아무 프로그램이나 옛날로 돌려놓을 수 있어, Windows가 적는 바뀐 시각(ctime)을 본다.
 * 링크면 링크 자신과 가리키는 파일 가운데 늦은 쪽. 파일이 없으면 null
 */
export async function touchedAt(path: string): Promise<number | null> {
  try {
    const [link, target] = await Promise.all([lstat(path), stat(path)])
    // 바뀐 시각을 적지 않는 저장 장치(FAT 등)에서는 고친 시각으로 본다
    const changed = Math.max(link.ctimeMs, target.ctimeMs)
    return target.isFile() ? (changed > 0 ? changed : target.mtimeMs) : null
  } catch {
    return null
  }
}

export async function fingerprint(path: string): Promise<string | null> {
  const bytes = await readFile(path).catch(() => null)
  return bytes && createHash('sha256').update(bytes).digest('hex')
}

async function readPackage(path: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** package.json의 scripts. 없거나 읽을 수 없으면 null */
export async function readScripts(path: string): Promise<PackageScripts | null> {
  const parsed = await readPackage(path)
  return parsed && textValues(parsed.scripts)
}

/** 폴더를 실행할 때(node .) 실행될 수 있는 파일들 (node는 확장자가 없으면 붙여 본다) */
export async function mainsOf(folder: string): Promise<string[]> {
  const main = (await readPackage(join(folder, PACKAGE_FILE)))?.main
  const path = join(folder, typeof main === 'string' ? main : 'index.js')
  return hostPath.extname(path) ? [path] : [path, `${path}.js`, join(path, 'index.js')]
}

/** 꾸러미의 이름 (@shop/web) */
export async function packageName(folder: string): Promise<string | null> {
  const name = (await readPackage(join(folder, PACKAGE_FILE)))?.name
  return typeof name === 'string' ? name : null
}

/** npm처럼 그 폴더부터 드라이브 끝까지 위로 올라가며 package.json을 찾는다 */
export async function nearestPackage(folder: string): Promise<string | null> {
  for (let current = folder; ; current = hostPath.dirname(current)) {
    const path = hostPath.join(current, PACKAGE_FILE)
    if ((await stat(path).catch(() => null))?.isFile()) return path
    if (hostPath.dirname(current) === current) return null
  }
}

/** 프로젝트의 폴더를 하나씩 돌며 파일 경로를 준다. (링크로 된 폴더는 따라가지 않는다) */
async function* filesUnder(projectPath: string): AsyncGenerator<{ path: string; name: string }> {
  const folders = [projectPath]
  for (let visited = 0; folders.length > 0 && visited < MAX_FOLDERS; visited++) {
    const folder = folders.shift() as string
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const path = join(folder, entry.name)
      if (entry.isDirectory() && !SKIPPED.has(entry.name.toLowerCase())) folders.push(path)
      if (entry.isFile()) yield { path, name: entry.name.toLowerCase() }
    }
  }
}

/** 프로젝트 안의 package.json이 있는 폴더들 (--workspaces) */
export async function packageFolders(projectPath: string): Promise<string[]> {
  const folders: string[] = []
  for await (const { path, name } of filesUnder(projectPath)) if (name === PACKAGE_FILE) folders.push(hostPath.dirname(path))
  return folders
}

/** 대화를 시작할 때: 시각과 맨 위의 package.json을 적는다. (프로젝트에 없으면 npm이 쓰는 위 폴더의 것) */
export async function newBaseline(projectPath: string): Promise<ScriptBaseline> {
  const startedAt = Date.now()
  const path = await nearestPackage(projectPath)
  const scripts = path && (await readScripts(path))
  return { startedAt, projectPath, isCaptured: false, arePackagesCaptured: false, packages: scripts ? { [keyOf(projectPath, path)]: scripts } : {}, files: {}, allowed: [] }
}

/** 시작한 뒤로 손대지 않은 파일인지. 읽은 뒤에 부른다: 읽는 사이에 고쳤으면 처음 모습이 아니다 */
const isOriginal = async (path: string, startedAt: number): Promise<boolean> => ((await touchedAt(path)) ?? Infinity) < startedAt

/** 하위 폴더의 package.json들. 도중에 자동 수락으로 바꿔도 의존성만 바뀐 것을 가려낼 수 있게, 무엇을 골랐든 적어 둔다. */
export async function capturePackages({ projectPath, startedAt }: ScriptBaseline): Promise<ScriptBaseline['packages']> {
  const packages: Record<string, PackageScripts> = {}
  for (const folder of await packageFolders(projectPath)) {
    const path = join(folder, PACKAGE_FILE)
    const scripts = await readScripts(path)
    if (scripts && (await isOriginal(path, startedAt))) packages[keyOf(projectPath, path)] = scripts
  }
  return packages
}

/** 스크립트 파일의 지문. 시작한 뒤 이미 손댄 파일은 처음 모습을 알 수 없으므로 뺀다. */
export async function captureFiles({ projectPath, startedAt }: ScriptBaseline): Promise<ScriptBaseline['files']> {
  const files: Record<string, string> = {}
  let count = 0
  for await (const { path, name } of filesUnder(projectPath)) {
    if (count >= MAX_FILES || !SCRIPT_FILE.test(name)) continue
    count++
    const size = (await stat(path).catch(() => null))?.size ?? Infinity
    const print = size <= MAX_FILE_BYTES ? await fingerprint(path) : null
    if (print && (await isOriginal(path, startedAt))) files[keyOf(projectPath, path)] = print
  }
  return files
}

/** 저장한 기준을 읽는다. 모양이 틀리면 null */
export function parseBaseline(text: string): ScriptBaseline | null {
  try {
    const raw: unknown = JSON.parse(text)
    if (!isRecord(raw) || typeof raw.startedAt !== 'number' || typeof raw.projectPath !== 'string' || !isRecord(raw.packages)) return null
    return {
      startedAt: raw.startedAt,
      projectPath: raw.projectPath,
      isCaptured: raw.isCaptured === true,
      arePackagesCaptured: raw.arePackagesCaptured === true,
      packages: Object.fromEntries(Object.entries(raw.packages).map(([key, scripts]) => [key, textValues(scripts)])),
      files: textValues(raw.files),
      allowed: Array.isArray(raw.allowed) ? raw.allowed.filter((item): item is string => typeof item === 'string') : []
    }
  } catch {
    return null
  }
}
