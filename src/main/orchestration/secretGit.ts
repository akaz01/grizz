// 파일의 속을 보여 주는 git 명령(diff·show·log -p·grep)에 비밀 파일이 나오는지.
// 같은 명령을 이름만 보이게 돌려, 정말 나올 파일만 본다. (바뀌지 않은 비밀 파일은 묻지 않고, 지운 비밀 파일은 놓치지 않는다)
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { BASE_GIT_ARGS, runGitRaw, runSafeGit } from '../git/safeGit'
import { expandGlob } from './macPlaces'
import { isSecretPath, type SecretReach } from './secretFiles'

const GIT_OPTIONS = { timeoutMs: 4_000, maxBuffer: 32 * 1024 * 1024 }
/** git이 "여기는 저장소가 아니다"로 끝낼 때의 값 */
const NOT_A_REPO = 128
/** 번호인지 알아볼 이름이 이보다 많으면 묻는다 (이름마다 git을 켠다) */
const MAX_NAMES = 24

/** 이름이나 개수만 보여 주는 옵션 */
const ONLY_NAMES = /^(?:-s|--(?:stat|shortstat|numstat|name-only|name-status|summary|no-patch)(?:=.*)?)$/
const PATCH = /^(?:-p|-u|-U\d+|--patch|--unified(?:=.*)?|--word-diff.*)$/i
/** 보이는 모양만 바꾸는 옵션 (이름만 볼 때는 뺀다) */
const LOOKS = /^--(?:oneline|graph|pretty(?:=.*)?|format(?:=.*)?|decorate.*|(?:no-)?color.*|abbrev-commit)$/

/** git grep은 커밋을 적으면 HEAD:.env 처럼 보여 준다 */
const filePathOf = (path: string): string => path.replace(/^.*:/, '')

interface GitCall {
  /** -C 로 적은 폴더 */
  folder: string | null
  name: string
  args: readonly string[]
}

function gitCall([tool, ...rest]: readonly string[]): GitCall | null {
  if (!/^git(?:\.exe)?$/i.test(tool ?? '')) return null
  const at = rest.findIndex((text, index) => !text.startsWith('-') && rest[index - 1] !== '-C')
  if (at < 0) return null
  const move = rest.slice(0, at).indexOf('-C')
  return { folder: move < 0 ? null : (rest[move + 1] ?? null), name: rest[at], args: rest.slice(at + 1) }
}

function showsLines({ name, args }: GitCall): boolean {
  if (name === 'blame' || name === 'annotate') return true
  if (name === 'grep') return !args.some((text) => /^-[a-z]*l/.test(text))
  if (name === 'log') return args.some((text) => PATCH.test(text))
  return (name === 'diff' || name === 'show') && (args.some((text) => PATCH.test(text)) || !args.some((text) => ONLY_NAMES.test(text)))
}

/** 같은 것을 이름만 보이게 하는 명령 */
function namesOnly({ name, args }: GitCall): string[] {
  if (name === 'grep') return ['grep', '-l', '-z', ...args]
  const kept = args.filter((text) => !ONLY_NAMES.test(text) && !PATCH.test(text) && !LOOKS.test(text))
  return [name, '--name-only', '--no-renames', '-z', ...(name === 'diff' ? [] : ['--format=']), ...kept]
}

/** 파일 이름 대신 내용의 번호(blob)나 그것에 붙인 이름표를 적은 것들. 어느 파일의 속인지 이름으로 알 수 없다 */
async function namelessIn({ args }: GitCall, folder: string): Promise<string[]> {
  const end = args.indexOf('--')
  const given = args.slice(0, end < 0 ? args.length : end).filter((text) => !text.startsWith('-') && !text.includes(':') && !existsSync(join(folder, text)))
  const names = [...new Set(given.flatMap((text) => text.split(/\.{2,3}/)))].filter(Boolean)
  if (names.length > MAX_NAMES) return names
  const types = await Promise.all(names.map((name) => runSafeGit(folder, ['cat-file', '-t', `${name}^{}`], GIT_OPTIONS)))
  return names.filter((_name, index) => types[index]?.trim() === 'blob')
}

/** git blame 이 줄마다 보여 주는 파일들 */
function blamed({ args }: GitCall, folder: string): SecretReach[] {
  const paths = args.flatMap((text) => (text.startsWith('-') ? [] : /[*?]/.test(text) ? (expandGlob(text, folder) ?? [text]) : [text]))
  return paths.filter(isSecretPath).map((path) => ({ name: path, key: `${folder}:${path}` }))
}

/** folders: 명령이 돌 수 있는 폴더들. pathIn: 명령에 적힌 경로를 실제 경로로 */
export async function secretsInGit(words: readonly string[], folders: readonly string[], pathIn: (folder: string, path: string) => string): Promise<SecretReach[]> {
  const call = gitCall(words)
  // git show 는 번호를 적으면 --stat 이 있어도 속을 보여 준다
  if (!call || !(call.name === 'show' || showsLines(call))) return []
  const lists = await Promise.all(
    folders.map(async (base): Promise<SecretReach[]> => {
      const folder = call.folder === null ? base : pathIn(base, call.folder)
      if (call.name === 'blame' || call.name === 'annotate') return blamed(call, folder)
      const nameless = await namelessIn(call, folder)
      if (nameless.length > 0) return nameless.map((name) => ({ name, key: `${folder}:${name}`, isUnsure: true }))
      if (!showsLines(call)) return []
      const shown = await runSafeGit(folder, namesOnly(call), { ...GIT_OPTIONS, hasPathPatterns: true, isOneEmpty: call.name === 'grep' })
      if (shown !== null) return shown.split(/[\0\n]/).filter((path) => path && isSecretPath(filePathOf(path))).map((path) => ({ name: path, key: `${folder}:${path}` }))
      // 저장소가 아니면 보여 줄 것이 없다. (두 곳을 적으면 저장소 밖에서도 견준다)
      const { code } = await runGitRaw(folder, [...BASE_GIT_ARGS, 'rev-parse', '--git-dir'], GIT_OPTIONS)
      if (code === NOT_A_REPO && call.args.filter((text) => !text.startsWith('-') && existsSync(pathIn(folder, text))).length < 2) return []
      const line = words.join(' ')
      return [{ name: line, key: `${folder}:${line}`, isUnsure: true }]
    })
  )
  return lists.flat()
}
