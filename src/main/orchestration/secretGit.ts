// 파일의 속을 보여 주는 git 명령(diff·show·log -p·grep)에 비밀 파일이 나오는지.
// 같은 명령을 이름만 보이게 돌려, 정말 나올 파일만 본다. (바뀌지 않은 비밀 파일은 묻지 않고, 지운 비밀 파일은 놓치지 않는다)
import { existsSync } from 'node:fs'
import { BASE_GIT_ARGS, runGitRaw, runSafeGit } from '../git/safeGit'
import { baseName, isSecretFile, type SecretReach } from './secretFiles'

const GIT_OPTIONS = { timeoutMs: 4_000, maxBuffer: 32 * 1024 * 1024 }
/** git이 "여기는 저장소가 아니다"로 끝낼 때의 값 */
const NOT_A_REPO = 128

/** 이름이나 개수만 보여 주는 옵션 */
const ONLY_NAMES = /^(?:-s|--(?:stat|shortstat|numstat|name-only|name-status|summary|no-patch)(?:=.*)?)$/
const PATCH = /^(?:-p|-u|-U\d+|--patch|--unified(?:=.*)?|--word-diff.*)$/i
/** 보이는 모양만 바꾸는 옵션 (이름만 볼 때는 뺀다) */
const LOOKS = /^--(?:oneline|graph|pretty(?:=.*)?|format(?:=.*)?|decorate.*|(?:no-)?color.*|abbrev-commit)$/

/** git grep은 커밋을 적으면 HEAD:.env 처럼 보여 준다 */
const fileNameOf = (path: string): string => baseName(path).replace(/^.*:/, '')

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

/** folders: 명령이 돌 수 있는 폴더들. pathIn: 명령에 적힌 경로를 실제 경로로 */
export async function secretsInGit(words: readonly string[], folders: readonly string[], pathIn: (folder: string, path: string) => string): Promise<SecretReach[]> {
  const call = gitCall(words)
  if (!call || !showsLines(call)) return []
  const lists = await Promise.all(
    folders.map(async (base): Promise<SecretReach[]> => {
      const folder = call.folder === null ? base : pathIn(base, call.folder)
      const shown = await runSafeGit(folder, namesOnly(call), { ...GIT_OPTIONS, hasPathPatterns: true, isOneEmpty: call.name === 'grep' })
      if (shown !== null) return shown.split(/[\0\n]/).filter((path) => path && isSecretFile(fileNameOf(path))).map((path) => ({ name: path, key: `${folder}:${path}` }))
      // 저장소가 아니면 보여 줄 것이 없다. (두 곳을 적으면 저장소 밖에서도 견준다)
      const { code } = await runGitRaw(folder, [...BASE_GIT_ARGS, 'rev-parse', '--git-dir'], GIT_OPTIONS)
      if (code === NOT_A_REPO && call.args.filter((text) => !text.startsWith('-') && existsSync(pathIn(folder, text))).length < 2) return []
      const line = words.join(' ')
      return [{ name: line, key: `${folder}:${line}`, isUnsure: true }]
    })
  )
  return lists.flat()
}
