// 자동 수락에서, 폴더 전체 찾기나 git diff·show·log -p 가 비밀 파일(.env 등)의 속을 실제로 보여 주는지 본다. 보여 줄 때만 묻는다.
// 파일을 하나 적어 읽는 것은 이름으로 이미 가려진다. (plainCommand.ts의 SECRET_READ_BODY, acceptRules.ts)
// 이름만 본다: 비밀 파일의 속은 읽지 않는다. git이 답하지 못하거나 다 훑지 못하면 보여 준다고 본다.
import { readdir, stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { ShellKind } from '../../shared/ipc'
import { SECRET_NAME_BODY } from '../../shared/plainCommand'
import { runSafeGit } from '../git/safeGit'
import { readCommandPlace } from './insideCommand'
import { searchWords } from './programRules'
import type { Places } from './projectPlace'
import { couldMatch } from './readOnlyCommand'

const GIT_OPTIONS = { timeoutMs: 4000, maxBuffer: 8 * 1024 * 1024, usesPathspecs: true }
/** 훑는 파일과 폴더의 최대 수 */
const MAX_ENTRIES = 50_000

const SECRET = new RegExp(`^(?:${SECRET_NAME_BODY}|\\.npmrc|\\.netrc)$`, 'i')
/** 값을 비워 두고 함께 나누는 견본 */
const TEMPLATE = /^\.env\.(?:example|sample|template|dist|defaults?)$/i
/** 비밀이 들지 않는 코드와 글 (secrets 라는 이름의 폴더에 든 코드는 비밀이 아니다) */
const CODE = /\.(?:[cm]?[jt]sx?|css|scss|html?|vue|svelte|md|py|go|rs|java|kt|swift|dart|cs|c|h|cpp|hpp|rb|php|sql)$/i
/** rg의 --type 가운데 비밀이 들지 않는 것 */
const CODE_TYPE = /^(?:ts|js|tsx|jsx|typescript|py|python|go|rust|java|kotlin|swift|css|scss|html|vue|svelte|md|markdown|c|cpp|cs|csharp|ruby|php|sql|sh)$/i
const SKIPPED: readonly string[] = ['node_modules', '.git']

/** 프로젝트에서 본 상대 경로가 비밀 파일인지 */
function isSecret(path: string): boolean {
  const parts = path.split(/[\\/]/)
  const name = parts.pop() ?? ''
  if (SECRET.test(name)) return !TEMPLATE.test(name)
  return !CODE.test(name) && parts.some((part) => SECRET.test(part))
}

const isOption = (word: string): boolean => word.startsWith('-') && word.length > 1
const kindOf = (path: string): Promise<'file' | 'folder' | null> => stat(path).then((info) => (info.isDirectory() ? 'folder' : 'file'), () => null)

/** 폴더 속 모든 파일의 상대 경로 (꾸러미와 .git은 뺀다). 너무 많으면 null */
async function filesIn(folder: string): Promise<string[] | null> {
  const files: string[] = []
  let count = 0
  for (const pending = ['']; pending.length > 0; ) {
    const inner = pending.pop() as string
    const entries = await readdir(win32.join(folder, inner), { withFileTypes: true }).catch(() => [])
    count += entries.length
    if (count > MAX_ENTRIES) return null
    for (const entry of entries) {
      const path = inner ? `${inner}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (!SKIPPED.includes(entry.name.toLowerCase())) pending.push(path)
      } else files.push(path)
    }
  }
  return files
}

const namesOf = (output: string): string[] => output.split(/[\0\r\n]+/).filter(Boolean)

/** 무시 목록에 없는 파일들 (저장소가 아니면 모두) */
async function visibleFilesIn(folder: string): Promise<string[] | null> {
  const listed = await runSafeGit(folder, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], GIT_OPTIONS)
  return listed === null ? filesIn(folder) : namesOf(listed)
}

interface Search {
  /** 찾는 파일이나 폴더의 전체 경로들 */
  targets: readonly string[]
  /** 이 무늬에 맞는 파일만 (없으면 모두) */
  globs: readonly string[]
  /** 무시 목록에 든 것은 빼고 찾는다 */
  respectsIgnore: boolean
  /** 점으로 시작하는 것은 빼고 찾는다 */
  skipsHidden: boolean
}

/** *.ts, src/*.{ts,csv} 같은 무늬의 끝 이름에 맞는지 */
function matchesGlob(path: string, glob: string): boolean {
  const name = path.split(/[\\/]/).pop() ?? ''
  const last = glob.replace(/^!/, '').split(/[\\/]/).pop() ?? ''
  const group = /^(.*)\{([^{}]*)\}(.*)$/.exec(last)
  const patterns = group ? group[2].split(',').map((part) => group[1] + part + group[3]) : [last]
  return patterns.some((pattern) => couldMatch(pattern.replace(/\[[^\]]*\]|[{}].*$/g, '*'), name))
}

/** 찾는 곳에 비밀 파일이 있는지 */
async function findsSecret({ targets, globs, respectsIgnore, skipsHidden }: Search, project: string): Promise<boolean> {
  for (const target of targets) {
    const kind = await kindOf(target)
    if (kind === null) continue
    const base = win32.relative(project, target)
    if (kind === 'file') {
      if (isSecret(base)) return true
      continue
    }
    const files = await (respectsIgnore ? visibleFilesIn(target) : filesIn(target))
    if (!files) return true
    const found = files.filter((file) => (globs.length === 0 || globs.some((glob) => matchesGlob(file, glob))) && !(skipsHidden && /(?:^|[\\/])\./.test(file)))
    if (found.some((file) => isSecret(win32.join(base, file)))) return true
  }
  return false
}

/** 셸이 펼치는 별표(src/*.csv)가 비밀 파일을 가리키는지 */
async function globFindsSecret(words: readonly string[], folder: string, project: string): Promise<boolean> {
  for (const word of words.filter((text) => !isOption(text) && /[*?[]/.test(text))) {
    const parts = word.split(/[\\/]+/)
    const first = parts.findIndex((part) => /[*?[]/.test(part))
    const base = win32.resolve(folder, parts.slice(0, first).join('\\') || '.')
    const depth = parts.length - first
    const files = await filesIn(base)
    if (!files) return true
    const matched = files.filter((file) => (parts.includes('**') || file.split('/').length === depth) && matchesGlob(file, word))
    if (matched.some((file) => isSecret(win32.join(win32.relative(project, base), file)))) return true
  }
  return false
}

// ---------- git ----------

const NAMES_ONLY = /^(?:--(?:stat|shortstat|numstat|name-only|name-status|summary|no-patch)(?:=.*)?|-s)$/
const PATCH = /^(?:-[pu]|-U[0-9]+|--patch|--word-diff(?:=.*)?)$/i
/** 무엇을 보여 줄지 정하는 인자: 이름을 물을 때도 그대로 준다 */
const CHOOSES = /^(?:--|--(?:cached|staged|all|merges|no-merges|first-parent|reverse|follow|tags)|-n|-[0-9]+|--(?:since|until|author|max-count)=.*)$/
/** 보여 주는 모양만 바꾸는 인자 */
const LOOKS = /^(?:-[abswz]|--(?:oneline|short|decorate|graph|no-color|no-renames|left-right|abbrev-ref|date|format|pretty|ignore-[a-z-]+)(?:=.*)?)$/i

async function gitShowsSecret(words: readonly string[], from: string): Promise<boolean> {
  let folder = from
  let at = 0
  for (; at < words.length && isOption(words[at]); at++) if (words[at] === '-C') folder = win32.resolve(folder, words[++at] ?? '.')
  const sub = words[at]?.toLowerCase()
  const rest = words.slice(at + 1)
  if (sub === 'grep') return gitGrepShowsSecret(rest, folder)
  if (sub !== 'diff' && sub !== 'show' && sub !== 'log') return false
  const isPatch = rest.some((word) => PATCH.test(word))
  if (!isPatch && (sub === 'log' || rest.some((word) => NAMES_ONLY.test(word)))) return false
  const end = rest.includes('--') ? rest.indexOf('--') : rest.length
  const isShown = rest.map((word, index) => index < end && !isOption(word) && word.includes(':'))
  // HEAD:파일 은 그 파일의 속이다
  if (rest.some((word, index) => isShown[index] && isSecret(word.slice(word.indexOf(':') + 1)))) return true
  const kept = rest.filter((_word, index) => !isShown[index])
  const options = kept.filter((word, index) => isOption(word) && index < end)
  if (!options.every((word) => CHOOSES.test(word) || LOOKS.test(word) || PATCH.test(word) || NAMES_ONLY.test(word))) return true
  const refs = kept.slice(0, kept.includes('--') ? kept.indexOf('--') : undefined).filter((word) => !isOption(word))
  if (isShown.includes(true) && refs.length === 0) return false
  if (sub === 'show' && !(await areCommits(refs, folder))) return true
  const choosing = kept.filter((word, index) => index >= end || !isOption(word) || CHOOSES.test(word))
  const names = await runSafeGit(
    folder,
    [sub, '--name-only', '-z', '--no-ext-diff', '--no-textconv', ...(choosing.includes('--follow') ? [] : ['--no-renames']), ...(sub === 'diff' ? [] : ['--format=']), ...choosing],
    GIT_OPTIONS
  )
  return names === null || namesOf(names).some(isSecret)
}

/** git show가 받은 것이 커밋인지. 파일 내용의 번호(blob)는 무슨 파일인지 알 수 없다 */
async function areCommits(refs: readonly string[], folder: string): Promise<boolean> {
  for (const ref of refs) {
    const type = (await runSafeGit(folder, ['cat-file', '-t', ref], GIT_OPTIONS))?.trim()
    if (type === 'commit' || type === 'tree' || (type === undefined && (await kindOf(win32.resolve(folder, ref))) !== null)) continue
    // 태그는 무엇이든 가리킬 수 있다
    if (type !== 'tag' || (await runSafeGit(folder, ['cat-file', '-t', `${ref}^{}`], GIT_OPTIONS))?.trim() !== 'commit') return false
  }
  return true
}

async function gitGrepShowsSecret(rest: readonly string[], folder: string): Promise<boolean> {
  if (rest.some((word) => /^-[nilwe]*l[nilwe]*$/i.test(word))) return false
  const paths = searchWords(rest).filter((word) => !isOption(word))
  const kinds = await Promise.all(paths.map((path) => (/[*?[]/.test(path) ? 'glob' : kindOf(win32.resolve(folder, path)))))
  // 폴더가 아닌 낱말은 커밋일 수 있다: 그 커밋의 모든 파일을 찾는다
  const listed = await runSafeGit(folder, ['ls-files', '-z', '--', ...(kinds.includes(null) ? [] : paths)], GIT_OPTIONS)
  return listed === null || namesOf(listed).some(isSecret)
}

// ---------- 명령과 도구 ----------

const READS_FILES = /^(?:cat|type|gc|get-content|head|tail|sed|sls|select-string|[ef]?grep)$/

async function stepShowsSecret(words: readonly string[], folder: string, project: string): Promise<boolean> {
  const name = (words[0] ?? '').toLowerCase().replace(/\.(?:exe|cmd)$/, '')
  const args = words.slice(1)
  if (name === 'git') return gitShowsSecret(args, folder)
  const isGrep = /^[ef]?grep$/.test(name)
  if (isGrep || name === 'rg') {
    // 이름이나 수만 보여 준다
    if (args.some((word) => /^-[A-Za-z]*[lLcq][A-Za-z]*$/.test(word) && !/^-C[0-9]*$/.test(word))) return false
    const isDeep = !isGrep || args.some((word) => /^-[A-Za-z]*[rR]/.test(word))
    if (isDeep) {
      const globs = args.flatMap((word, index) => (word.startsWith('--include=') ? [word.slice('--include='.length)] : word === '-g' ? [args[index + 1] ?? ''] : []))
      const given = searchWords(args).filter((word) => !isOption(word) && !globs.includes(word) && !/[*?[]/.test(word))
      const targets = (given.length > 0 ? given : ['.']).map((path) => win32.resolve(folder, path))
      // rg -g 는 무시 목록에 든 파일도 불러낸다
      if (await findsSecret({ targets, globs, respectsIgnore: !isGrep && globs.length === 0, skipsHidden: !isGrep && !process.env.RIPGREP_CONFIG_PATH }, project)) return true
    }
  }
  return READS_FILES.test(name) && globFindsSecret(isGrep ? searchWords(args) : args, folder, project)
}

/** 자동 수락이 받은 명령이 비밀 파일의 속을 보여 주는지 */
export async function showsSecrets(command: string, shell: ShellKind, places: Places, project: string): Promise<boolean> {
  const { steps } = readCommandPlace(command, shell, places, project)
  if (!steps) return true
  const asked = steps.flatMap(({ words, places: folders }) => folders.map((folder) => stepShowsSecret(words, folder, project)))
  return (await Promise.all(asked)).includes(true)
}

/** Grep 도구가 비밀 파일의 속을 보여 주는지. 처음 값은 파일 이름만 보여 준다 */
export async function grepShowsSecrets(input: Record<string, unknown>, places: Places, project: string): Promise<boolean> {
  if (input.output_mode !== 'content') return false
  if (typeof input.type === 'string' && CODE_TYPE.test(input.type) && input.glob === undefined) return false
  const path = typeof input.path === 'string' ? input.path : '.'
  if (!places && !win32.isAbsolute(path)) return true
  const targets = (places ?? [project]).map((folder) => win32.resolve(folder, path))
  const globs = typeof input.glob === 'string' ? [input.glob] : []
  return findsSecret({ targets, globs, respectsIgnore: globs.length === 0, skipsHidden: false }, project)
}

/** 프로젝트에 찾으면 나올 비밀 파일이 하나라도 있는지 (켤 때 규칙이 정해지는 agy) */
export async function hasSecrets(project: string): Promise<boolean> {
  const files = await filesIn(project)
  return files === null || files.some(isSecret)
}
