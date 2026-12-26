// 자동 수락에서, 폴더 전체 찾기나 git diff·show·log -p 가 비밀 파일(.env 등)의 속을 실제로 보여 주는지 본다. 보여 줄 때만 묻는다.
// 파일을 하나 적어 읽는 것은 이름으로 이미 가려진다. (plainCommand.ts의 SECRET_READ_BODY, acceptRules.ts)
// 이름만 본다: 비밀 파일의 속은 읽지 않는다. git이 답하지 못하거나 다 훑지 못하면 보여 준다고 본다.
import { readdir, stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { ShellKind } from '../../shared/ipc'
import { SECRET_NAME_BODY } from '../../shared/plainCommand'
import type { ShellWord } from '../../shared/shellWords'
import { runSafeGit } from '../git/safeGit'
import { readCommandPlace } from './insideCommand'
import { readSearch } from './programRules'
import { realLocation, type Places } from './projectPlace'
import { couldMatch } from './readOnlyCommand'

const GIT_OPTIONS = { timeoutMs: 4000, maxBuffer: 8 * 1024 * 1024, usesPathspecs: true }
/** 훑는 파일과 폴더의 최대 수 */
const MAX_ENTRIES = 50_000
/** git에 무시 목록을 물어볼 파일의 최대 수 */
const MAX_ASKED = 200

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

interface Inside {
  /** 모든 파일의 상대 경로 (꾸러미와 .git은 뺀다) */
  files: string[]
  /** 속에 든 다른 git 저장소들 */
  repositories: string[]
}

/** 폴더 속의 파일들. 너무 많으면 null */
async function filesIn(folder: string, followsLinks = false): Promise<Inside | null> {
  const files: string[] = []
  const repositories: string[] = []
  let count = 0
  for (const pending = ['']; pending.length > 0; ) {
    const inner = pending.pop() as string
    const entries = await readdir(win32.join(folder, inner), { withFileTypes: true }).catch(() => [])
    count += entries.length
    if (count > MAX_ENTRIES) return null
    if (inner && entries.some((entry) => entry.name.toLowerCase() === '.git')) repositories.push(inner)
    for (const entry of entries) {
      const path = inner ? `${inner}/${entry.name}` : entry.name
      // 링크가 서로를 가리키면 끝없이 이어지지만, 훑는 수를 넘으면 멈춘다
      if (entry.isDirectory() || (followsLinks && entry.isSymbolicLink())) {
        if (!SKIPPED.includes(entry.name.toLowerCase())) pending.push(path)
      } else files.push(path)
    }
  }
  return { files, repositories }
}

const namesOf = (output: string): string[] => output.split(/[\0\r\n]+/).filter(Boolean)
const slashed = (path: string): string => path.replaceAll('\\', '/')

/**
 * 찾기가 무시 목록 덕분에 비밀 파일들을 모두 건너뛰는지. secrets: folder에서 본 상대 경로들.
 * 무시된 폴더를 직접 찾거나, 속에 든 다른 저장소이거나, 무시를 되돌리는 .ignore가 있으면 건너뛰지 않는다.
 */
async function areAllIgnored(secrets: readonly string[], { files, repositories }: Inside, folder: string, project: string): Promise<boolean> {
  const base = win32.relative(project, folder)
  const above = base.split(/[\\/]/).map((_part, index, parts) => win32.join(project, ...parts.slice(0, index), '.ignore'))
  if (secrets.length > MAX_ASKED || files.some((file) => /(?:^|\/)\.(?:rg)?ignore$/i.test(file)) || (await Promise.all(above.map(kindOf))).some(Boolean)) return false
  if (secrets.some((secret) => repositories.some((inner) => secret.startsWith(`${inner}/`)))) return false
  const asked = secrets.map((secret) => slashed(win32.join(base, secret)))
  const answer = await runSafeGit(project, ['check-ignore', '--', ...(base ? [slashed(base)] : []), ...asked], GIT_OPTIONS)
  // 하나도 무시되지 않거나 git이 답하지 못하면 null이다
  const ignored = new Set(namesOf(answer ?? ''))
  return !ignored.has(slashed(base)) && asked.every((secret) => ignored.has(secret))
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
  /** 링크 속까지 찾는다 */
  followsLinks?: boolean
}

/** 링크, 짧은 이름, 이름 끝의 점을 푼 실제 위치로 본 상대 경로 */
function fromProject(project: string, path: string): string {
  const plain = plainName(path)
  return win32.relative(realLocation(project) ?? project, realLocation(plain) ?? plain)
}
/** Windows는 이름 끝의 점과 빈칸을 떼고 연다 */
const plainName = (path: string): string => path.split(/[\\/]/).map((part) => part.replace(/[. ]+$/, '') || part).join('\\')

/** *.ts, src/*.{ts,csv} 같은 무늬의 끝 이름에 맞는지 */
function matchesGlob(path: string, glob: string): boolean {
  const name = path.split(/[\\/]/).pop() ?? ''
  const last = glob.replace(/^!/, '').split(/[\\/]/).pop() ?? ''
  const group = /^(.*)\{([^{}]*)\}(.*)$/.exec(last)
  const patterns = group ? group[2].split(',').map((part) => group[1] + part + group[3]) : [last]
  return patterns.some((pattern) => couldMatch(pattern.replace(/\[[^\]]*\]|[{}].*$/g, '*'), name))
}

/** 찾는 곳에 비밀 파일이 있는지 */
async function findsSecret({ targets, globs, respectsIgnore, skipsHidden, followsLinks }: Search, project: string): Promise<boolean> {
  for (const target of targets) {
    const kind = await kindOf(target)
    if (kind === null) continue
    const base = fromProject(project, target)
    if (kind === 'file') {
      if (isSecret(base)) return true
      continue
    }
    const inside = await filesIn(target, followsLinks)
    if (!inside) return true
    const found = inside.files.filter((file) => (globs.length === 0 || globs.some((glob) => matchesGlob(file, glob))) && !(skipsHidden && /(?:^|[\\/])\./.test(file)))
    const secrets = found.filter((file) => isSecret(win32.join(base, file)))
    if (secrets.length > 0 && !(respectsIgnore && (await areAllIgnored(secrets, inside, target, project)))) return true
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
    const inside = await filesIn(base)
    if (!inside) return true
    const matched = inside.files.filter((file) => (parts.includes('**') || file.split('/').length === depth) && matchesGlob(file, word))
    if (matched.some((file) => isSecret(win32.join(fromProject(project, base), file)))) return true
  }
  return false
}

/** 적은 이름이, 셸이 있는 폴더까지 합쳐 보면 비밀 파일인지 (cd secrets && cat prod.yaml) */
async function namesSecret(words: readonly string[], folder: string, project: string): Promise<boolean> {
  for (const word of words.filter((text) => !isOption(text) && !/[*?[]/.test(text))) {
    const path = plainName(win32.resolve(folder, word))
    if ((await kindOf(path)) === 'file' && isSecret(fromProject(project, path))) return true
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

async function gitShowsSecret(words: readonly ShellWord[], from: string): Promise<boolean> {
  let folder = from
  let at = 0
  for (; at < words.length && isOption(words[at].text); at++) if (words[at].text === '-C') folder = win32.resolve(folder, words[++at]?.text ?? '.')
  const sub = words[at]?.text.toLowerCase()
  if (sub === 'grep') return gitGrepShowsSecret(words.slice(at + 1), folder)
  if (sub !== 'diff' && sub !== 'show' && sub !== 'log') return false
  const rest = words.slice(at + 1).map(({ text }) => text)
  const isPatch = rest.some((word) => PATCH.test(word))
  if (sub === 'log' && !isPatch) return false
  const end = rest.includes('--') ? rest.indexOf('--') : rest.length
  // HEAD:파일 은 그 파일의 속이다. (:!파일 처럼 쌍점으로 시작하면 찾는 곳의 조건이다)
  const isShown = rest.map((word, index) => index < end && !isOption(word) && word.indexOf(':') > 0)
  if (isShown.includes(true) && (sub !== 'show' || rest.some((word, index) => isShown[index] && isSecret(word.slice(word.indexOf(':') + 1))))) return true
  const kept = rest.filter((_word, index) => !isShown[index])
  const keptEnd = kept.includes('--') ? kept.indexOf('--') : kept.length
  const options = kept.slice(0, keptEnd).filter(isOption)
  if (!options.every((word) => CHOOSES.test(word) || LOOKS.test(word) || PATCH.test(word) || NAMES_ONLY.test(word))) return true
  const refs = kept.slice(0, keptEnd).filter((word) => !isOption(word) && !word.startsWith(':'))
  // 파일 내용의 번호를 적으면 이름만 보는 옵션이 있어도 속이 나온다
  if (sub !== 'log' && !(await areCommits(refs, folder))) return true
  if (isShown.includes(true) && refs.length === 0) return false
  if (!isPatch && rest.some((word) => NAMES_ONLY.test(word))) return false
  const choosing = kept.filter((word, index) => index >= keptEnd || !isOption(word) || CHOOSES.test(word))
  const names = await runSafeGit(
    folder,
    [sub, '--name-only', '-z', '--no-ext-diff', '--no-textconv', ...(choosing.includes('--follow') ? [] : ['--no-renames']), ...(sub === 'diff' ? [] : ['--format=']), ...choosing],
    GIT_OPTIONS
  )
  return names === null || namesOf(names).some(isSecret)
}

/** git show가 받은 것이 커밋인지. 파일 내용의 번호(blob)는 무슨 파일인지 알 수 없다 */
async function areCommits(refs: readonly string[], folder: string): Promise<boolean> {
  // main~1..main 은 두 커밋이다
  for (const ref of refs.flatMap((word) => word.split(/\.{2,3}/)).filter(Boolean)) {
    const type = (await runSafeGit(folder, ['cat-file', '-t', ref], GIT_OPTIONS))?.trim()
    if (type === 'commit' || type === 'tree' || (type === undefined && (await kindOf(win32.resolve(folder, ref))) !== null)) continue
    // 태그는 무엇이든 가리킬 수 있다
    if (type !== 'tag' || (await runSafeGit(folder, ['cat-file', '-t', `${ref}^{}`], GIT_OPTIONS))?.trim() !== 'commit') return false
  }
  return true
}

async function gitGrepShowsSecret(args: readonly ShellWord[], folder: string): Promise<boolean> {
  const read = readSearch('git grep', args)
  if (!read) return true
  if (['-l', '-L', '-c', '-q'].some((name) => read.given.has(name))) return false
  const isThere = await Promise.all(read.targets.map(async (path) => /^:|[*?[]/.test(path) || (await kindOf(win32.resolve(folder, path))) !== null))
  // 파일이 아닌 낱말은 커밋이나 가지다: 거기에만 있는 비밀 파일도 나온다
  const commits = read.targets.filter((_path, index) => !isThere[index])
  const paths = commits.length > 0 ? [] : read.targets
  const lists = [['ls-files', '-z', '--full-name', '--', ...paths], ...commits.map((commit) => ['ls-tree', '-r', '-z', '--name-only', '--full-tree', commit])]
  const listed = await Promise.all(lists.map((command) => runSafeGit(folder, command, GIT_OPTIONS)))
  return listed.some((names) => names === null || namesOf(names).some(isSecret))
}

// ---------- 명령과 도구 ----------

const READS_FILES = /^(?:cat|type|gc|get-content|head|tail|sed|sls|select-string|[ef]?grep)$/

/** 파일 이름이나 수만 보여 주는 찾기 (rg의 -L은 링크를 따라가라는 뜻이다) */
const NAMES_OR_COUNTS = { grep: ['-l', '-L', '-c', '-q'], rg: ['-l', '-c', '-q', '--files', '--files-with-matches', '--count'] } as const

async function stepShowsSecret(words: readonly ShellWord[], folder: string, project: string): Promise<boolean> {
  const name = (words[0]?.text ?? '').toLowerCase().replace(/\.(?:exe|cmd)$/, '')
  const args = words.slice(1)
  if (name === 'git') return gitShowsSecret(args, folder)
  const tool = /^[ef]?grep$/.test(name) ? 'grep' : name === 'rg' ? 'rg' : null
  if (!tool) {
    if (!READS_FILES.test(name)) return false
    const given = args.map(({ text }) => text)
    return (await namesSecret(given, folder, project)) || globFindsSecret(given, folder, project)
  }
  const read = readSearch(tool, args)
  if (!read) return true
  if (NAMES_OR_COUNTS[tool].some((option) => read.given.has(option))) return false
  if (tool === 'rg' || ['-r', '-R', '--recursive'].some((option) => read.given.has(option))) {
    const given = read.targets.filter((path) => !/[*?[]/.test(path))
    const targets = (given.length > 0 ? given : ['.']).map((path) => win32.resolve(folder, path))
    // rg -g 는 무시 목록에 든 파일도 불러낸다
    const respectsIgnore = tool === 'rg' && read.globs.length === 0
    const followsLinks = ['-R', '--dereference-recursive', '--follow', ...(tool === 'rg' ? ['-L'] : [])].some((option) => read.given.has(option))
    if (await findsSecret({ targets, globs: read.globs, respectsIgnore, skipsHidden: tool === 'rg' && !process.env.RIPGREP_CONFIG_PATH, followsLinks }, project)) return true
  }
  if (await namesSecret(read.targets, folder, project)) return true
  return globFindsSecret(read.targets, folder, project)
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
  const inside = await filesIn(project)
  return inside === null || inside.files.some(isSecret)
}
