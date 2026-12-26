// 콕 집어 읽지 않아도 비밀 파일의 속이 화면(과 AI)에 나올 수 있는 것: 폴더째 찾기와, 바뀐 줄을 보여 주는 git 명령.
// 비밀 파일에서 정말 나올 수 있을 때만 묻는다. 알아볼 수 없으면 묻는다.
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { zshCommands } from '../../shared/zshCommand'
import { runSafeGit } from '../git/safeGit'
import { hostPath } from '../hostPath'
import { baseName, isFolder, mayContain, RG_IGNORE_FILES, secretsUnder, type SecretReach } from './secretFiles'
import { secretsInGit } from './secretGit'

type PathIn = (folder: string, path: string) => string

/** 폴더 하나를 찾는 일 */
interface Search {
  folder: string
  /** 찾는 글. 읽을 수 없으면 null */
  pattern: string | null
  /** 고른 파일 이름들 (*.ts). 빼는 것(!...)은 넣지 않는다 */
  globs: readonly string[]
  /** git이 무시하는 파일은 건너뛰는지 (rg와 Claude의 Grep) */
  skipsIgnored: boolean
  /** 점으로 시작하는 이름은 건너뛰는지 (rg) */
  skipsHidden: boolean
}

const GIT_OPTIONS = { timeoutMs: 4_000, maxBuffer: 32 * 1024 * 1024 }
/** 남의 꾸러미와 git의 속 */
const SKIPPED: readonly string[] = ['node_modules', '.git']
/** 비밀을 담지 않는 코드와 글의 확장자 */
const CODE = /^(?:[cm]?[jt]sx?|vue|svelte|py|go|rs|java|kt|swift|cs|c|h|cc|cpp|hpp|rb|php|css|scss|less|html?|mdx?|sql|sh)$/i

/** 코드 파일만 고르는 rg의 종류. 다른 종류는 이름과 확장자가 다르다 (java에는 *.properties, yaml에는 *.yml도 있다) */
const CODE_TYPES: readonly string[] = ['ts', 'js', 'py', 'go', 'rust', 'css', 'html', 'md', 'swift', 'c', 'cpp']
const globOfType = (type: string): string => (CODE_TYPES.includes(type) ? '*.ts' : '*')

/** *.ts, src/**\/*.{ts,tsx} 가 고르는 확장자들. 알 수 없으면 null */
function extensionsOf(glob: string): string[] | null {
  const match = /\*\.(?:(\w+)|\{([\w,]+)\})$/.exec(glob)
  return match ? (match[1] ?? match[2]).split(',') : null
}

/** 고른 이름에 그 파일이 들어갈 수 있는지 */
const isPicked = (globs: readonly string[], path: string): boolean =>
  globs.length === 0 || globs.some((glob) => extensionsOf(glob)?.every((extension) => !path.toLowerCase().endsWith(`.${extension.toLowerCase()}`)) !== true)

const picksOnlyCode = (globs: readonly string[]): boolean => globs.length > 0 && globs.every((glob) => extensionsOf(glob)?.every((extension) => CODE.test(extension)))

/** git이 무시하는 파일인지. 그 파일의 폴더에서 물어 안에 든 다른 저장소도 맞게 본다 */
async function isIgnored(folder: string, path: string): Promise<boolean> {
  const at = join(folder, path, '..')
  const listed = await runSafeGit(at, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', baseName(path)], GIT_OPTIONS)
  return listed === ''
}

/** git이 통째로 무시하는 폴더들 (target, .venv 등) */
async function ignoredFolders(folder: string): Promise<ReadonlySet<string>> {
  const listed = await runSafeGit(folder, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'], GIT_OPTIONS)
  return new Set((listed ?? '').split('\0').flatMap((path) => (path.endsWith('/') ? [path.slice(0, -1)] : [])))
}

/** 이 폴더나 그 위에 rg가 먼저 따르는 무시 파일이 있는지 */
function hasIgnoreFileAbove(folder: string): boolean {
  const parent = dirname(folder)
  return RG_IGNORE_FILES.some((name) => existsSync(join(folder, name))) || (parent !== folder && hasIgnoreFileAbove(parent))
}

async function secretsInFolder({ folder, pattern, globs, skipsIgnored, skipsHidden }: Search): Promise<SecretReach[]> {
  if (picksOnlyCode(globs) || !(await isFolder(folder))) return []
  // 무시하는 폴더라도 콕 집어 찾으면 찾는다
  const isWhole = !skipsIgnored || hasIgnoreFileAbove(folder) || (await runSafeGit(folder, ['check-ignore', '-q', '.'], { ...GIT_OPTIONS, hasPathPatterns: true })) !== null
  const ignored = isWhole ? new Set<string>() : await ignoredFolders(folder)
  const all = await secretsUnder(folder, (name, path) => (skipsIgnored && SKIPPED.includes(name)) || ignored.has(path))
  if (!all) return [{ name: folder, key: `${folder}:${pattern}`, isUnsure: true }]
  const checksIgnored = !isWhole && !all.hasIgnoreFile
  const candidates = all.secrets.filter((path) => isPicked(globs, path) && !(skipsHidden && checksIgnored && /(?:^|\/)\./.test(path)))
  const isShown = await Promise.all(candidates.map(async (path) => (await mayContain(join(folder, path), pattern)) && !(checksIgnored && (await isIgnored(folder, path)))))
  return candidates.filter((_path, index) => isShown[index]).map((path) => ({ name: path, key: join(folder, path) }))
}

/** Claude의 Grep 도구가 줄을 보여 줄 때 나올 수 있는 비밀 파일 */
export async function secretsInSearch(input: unknown, projectPath: string): Promise<SecretReach[]> {
  const fields = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  // 이름과 개수만 보여 주면 비밀이 나오지 않는다
  if (fields.output_mode !== 'content') return []
  const globs = [...(typeof fields.glob === 'string' ? fields.glob.split(/[\s]+/) : []), ...(typeof fields.type === 'string' ? [globOfType(fields.type)] : [])]
  return secretsInFolder({
    folder: hostPath.resolve(projectPath, typeof fields.path === 'string' ? fields.path : '.'),
    pattern: typeof fields.pattern === 'string' ? fields.pattern : null,
    globs: globs.filter((glob) => glob && !glob.startsWith('!')),
    skipsIgnored: true,
    skipsHidden: false
  })
}

/** 값을 띄어 받는 rg의 옵션 */
const RG_VALUE = /^-[a-z]*[gtTABCm]$/

/** grep이나 rg로 폴더째 찾는 일들 */
function searchesOf([tool = '', ...rest]: readonly string[], folders: readonly string[], pathIn: PathIn): Search[] {
  const isRipgrep = /^rg(?:\.exe)?$/i.test(tool)
  const isDeepGrep = /^[ef]?grep(?:\.exe)?$/i.test(tool) && rest.some((text) => /^-[a-z]*r/i.test(text))
  if (!isRipgrep && !isDeepGrep) return []
  const isValue = (index: number): boolean => isRipgrep && index > 0 && RG_VALUE.test(rest[index - 1])
  const [found, ...places] = rest.filter((text, index) => !text.startsWith('-') && !isValue(index))
  const globs = isRipgrep
    ? rest.flatMap((text, index) => (!isValue(index) ? [] : rest[index - 1].endsWith('g') ? [text] : rest[index - 1].endsWith('t') ? [globOfType(text)] : []))
    : rest.flatMap((text) => /^--include=(.*)$/.exec(text)?.slice(1) ?? [])
  const isInverted = rest.some((text) => /^-[a-z]*v/.test(text))
  return folders.flatMap((base) =>
    (places.length > 0 ? places : ['.']).map((place) => ({
      folder: pathIn(base, place),
      pattern: isInverted ? null : (found ?? null),
      globs: globs.filter((glob) => !glob.startsWith('!')),
      skipsIgnored: isRipgrep,
      skipsHidden: isRipgrep
    }))
  )
}

/** 명령이 속을 보여 줄 수 있는 비밀 파일. start: 명령을 시작할 때 있을 수 있는 폴더들 */
export async function secretsInCommand(command: string, start: readonly string[], pathIn: PathIn): Promise<SecretReach[]> {
  let folders = start
  const found: SecretReach[] = []
  for (const { words, isConditional } of zshCommands(command)) {
    const texts = words.map(({ text }) => text)
    if (/^(?:cd|chdir|pushd|sl|set-location)$/i.test(texts[0] ?? '')) {
      const moved = await Promise.all(folders.map(async (folder) => ((await isFolder(pathIn(folder, texts[1] ?? '.'))) ? pathIn(folder, texts[1] ?? '.') : folder)))
      folders = [...new Set(isConditional ? [...moved, ...folders] : moved)]
      continue
    }
    const lists = await Promise.all([secretsInGit(texts, folders, pathIn), ...searchesOf(texts, folders, pathIn).map(secretsInFolder)])
    found.push(...lists.flat())
  }
  return found
}
