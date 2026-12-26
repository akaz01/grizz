// 프로그램마다 "무엇이 경로인지, 프로젝트 밖(컴퓨터 전체 설치, 사용자·시스템 설정)에 닿는 인자인지"를 정한다. (insideCommand.ts가 쓴다)
// 아는 프로그램만 받는다: 모르는 프로그램, 글을 코드로 실행하는 인자, 다른 프로그램을 부르는 인자는 null(묻는다).
// 프로젝트 안의 스크립트와 시험이 실행하는 코드의 속은 보지 않는다. (docs/security-model.md의 "막지 못하는 것")
import { existsSync, readFileSync } from 'node:fs'
import { win32 } from 'node:path'
import type { ShellKind } from '../../shared/ipc'
import { isOrdinaryScript } from '../../shared/scriptRuns'
import type { ShellWord } from '../../shared/shellWords'

/** 프로그램이 실행될 곳 */
export interface ProgramPlace {
  shell: ShellKind
  project: string
  /** 셸이 있을 수 있는 폴더들 */
  places: readonly string[]
  /** 프로젝트 안에 있는 실행 파일을 경로로 불렀다 (.venv/Scripts/pip.exe 등) */
  isLocal: boolean
}

export interface ProgramUse {
  /** 경로일 수 있는 낱말들 */
  words: readonly string[]
  /** 링크를 따라 속까지 들어가는 폴더들 */
  deep?: readonly string[]
  /** 속까지 들어가지만 node_modules는 건너뛴다 (git add: 거의 늘 무시 목록에 있다) */
  skipsModules?: boolean
  /** git -C 폴더: 이 폴더에서 실행한다 */
  folder?: string
  /** git 저장소를 건드린다. reads: 상태와 이름만 본다 */
  repository?: 'reads' | 'changes'
}

export type ProgramRule = (args: readonly ShellWord[], place: ProgramPlace) => ProgramUse | null

const textsOf = (args: readonly ShellWord[]): string[] => args.map(({ text }) => text)
const isOption = (word: string): boolean => word.startsWith('-') && word.length > 1
const all: ProgramRule = (args) => ({ words: textsOf(args) })
const nothing: ProgramRule = () => ({ words: [] })
/** 이 모양의 인자가 하나라도 있으면 묻는다 */
const without =
  (pattern: RegExp, rule: ProgramRule = all): ProgramRule =>
  (args, place) =>
    args.some(({ text }) => pattern.test(text)) ? null : rule(args, place)
/** 이 모양의 인자가 있으면 폴더 속까지 들어간다 */
const deepWhen =
  (pattern: RegExp, rule: ProgramRule = all): ProgramRule =>
  (args, place) => {
    const use = rule(args, place)
    return use && args.some(({ text }) => pattern.test(text)) ? { ...use, deep: foldersOf(use.words) } : use
  }
/** 옵션이 아닌 낱말들. 없으면 지금 폴더 */
function foldersOf(words: readonly string[]): readonly string[] {
  const found = words.filter((word) => !isOption(word))
  return found.length > 0 ? found : ['.']
}

/** 값이 글인 옵션의 값을 뺀다 (커밋 글, 제목) */
function withoutTexts(words: readonly string[], takesText: RegExp, hasText: RegExp = /$^/): string[] {
  const kept: string[] = []
  for (let at = 0; at < words.length; at++) {
    if (takesText.test(words[at])) at++
    else if (!hasText.test(words[at])) kept.push(words[at])
  }
  return kept
}

// ---------- 읽기와 파일 다루기 (Git Bash의 도구) ----------

/** 값을 받지 않는 grep·rg 옵션과, 값을 붙여 적은 것 */
const SEARCH_FLAG = /^(?:-[abchHilLnoqrRsSvwxFEGPUN]+|-[ABCm]?[0-9]+|--(?:include|exclude|exclude-dir|color|colour|context|after-context|before-context|max-count|glob|type)=.*|--(?:ignore-case|line-number|count|files-with-matches|fixed-strings|word-regexp|no-heading|heading|smart-case|hidden))$/
const SEARCH_VALUE = /^(?:-[ABCmgt]|--(?:context|max-count|glob|type))$/

/** 셸이 있는 곳을 보지 않는 규칙에 준다 */
const NOWHERE: ProgramPlace = { shell: 'gitbash', project: '', places: [], isLocal: false }

/** 찾을 글은 경로가 아니다. 모르는 옵션이 앞에 있으면 무엇이 찾을 글인지 알 수 없으니 모두 경로로 본다 */
const search: ProgramRule = (args) => {
  const words = textsOf(args)
  const kept: string[] = []
  for (let at = 0; at < words.length; at++) {
    const word = words[at]
    const next = words[at + 1]
    if (SEARCH_FLAG.test(word) || word === '--') kept.push(word)
    else if (SEARCH_VALUE.test(word) && next !== undefined) kept.push(word, words[++at])
    else if (/^-[hilnowvrsE]*e$/.test(word)) return { words: [...kept, ...words.slice(at + 2)] }
    else if (isOption(word)) return { words }
    else return { words: [...kept, ...words.slice(at + 1)] }
  }
  return { words }
}
/** 찾을 글을 뺀 나머지 낱말들 */
export const searchWords = (words: readonly string[]): readonly string[] => search(words.map((text) => ({ text, isQuoted: false })), NOWHERE)?.words ?? words
const grep = deepWhen(/^-[A-Za-z]*R|^--deref/, search)
const ripgrep = without(/^--(?:pre|hostname-bin|search-zip)|^-[A-Za-z]*z/, deepWhen(/^-[A-Za-z]*L|^--follow$/, search))

const FIND_TEXT = /^-(?:i?name|i?path|i?wholename|i?regex|printf|regextype)$/
const find: ProgramRule = without(/^-(?:exec|ok|execdir|okdir|files0-from|L|H|follow)/, (args) => ({ words: withoutTexts(textsOf(args), FIND_TEXT) }))

/** sed의 스크립트는 파일을 읽고 쓰고(r, w) 명령을 실행할(e) 수 있다: 줄을 고르거나 글을 바꾸는 것만 */
const SED_LINES = '(?:(?:[0-9]+|\\$)(?:,(?:[0-9]+|\\$|\\+[0-9]+))?|/[^/]*/)?'
const SED_STEP = new RegExp(`^${SED_LINES}!?(?:[pdqD=]|s([^\\w\\s\\\\;])(?:\\\\.|(?!\\1)[^\\\\\\n])*\\1(?:\\\\.|(?!\\1)[^\\\\\\n])*\\1[gpIi0-9]*)$`)
const isPlainSed = (script: string): boolean => SED_STEP.test(script.trim()) || script.split(/[;\n]/).every((step) => step.trim() === '' || SED_STEP.test(step.trim()))
const sed: ProgramRule = (args) => {
  const words = textsOf(args)
  const files: string[] = []
  let hasScript = false
  for (let at = 0; at < words.length; at++) {
    const word = words[at]
    const isNext = /^(?:-[nErsu]*e|--expression)$/.test(word)
    const script = isNext ? words[++at] : /^--expression=(.*)$/s.exec(word)?.[1]
    if (script !== undefined || (!hasScript && !isOption(word))) {
      if (!isPlainSed(script ?? word)) return null
      hasScript = true
    } else if (isNext || (isOption(word) && !/^(?:-[nErsu]+|-[nErsu]*i(?:\.\w+)?|--(?:quiet|silent|regexp-extended|in-place|separate))$/.test(word))) return null
    else files.push(word)
  }
  return { words: files }
}

const copyDeep = /^(?:-[A-Za-z]*[rRa][A-Za-z]*|--(?:rec|arc).*)$/
/** 링크는 놓인 곳에 따라 다른 곳을 가리킨다 */
const copyLink = /^(?:-[A-Za-z]*s[A-Za-z]*|--sy.*)$/
const FILE_LIST = /^--(?:files0|comp)/

const UNIX: Readonly<Record<string, ProgramRule>> = {
  ...Object.fromEntries(['cat', 'head', 'tail', 'rmdir', 'mkdir', 'touch', 'mv', 'rm', 'cmp', 'uniq', 'cut', 'stat', 'basename', 'dirname', 'realpath', 'readlink', 'tee', 'nl', 'tac', 'fold', 'column', 'comm', 'paste', 'md5sum', 'sha1sum', 'sha256sum', 'test', 'chmod'].map((name) => [name, all])),
  ...Object.fromEntries(['sleep', 'true', 'false', 'pwd', 'which', 'tr', 'seq'].map((name) => [name, nothing])),
  sort: without(FILE_LIST),
  wc: without(FILE_LIST),
  du: without(FILE_LIST, deepWhen(/^-[A-Za-z]*L|^--deref/)),
  ls: deepWhen(/^-[A-Za-z]*[LH]|^--deref/),
  diff: deepWhen(/^-[A-Za-z]*r|^--rec/),
  cp: without(copyLink, deepWhen(copyDeep)),
  date: without(/^(?:-s|--s)/),
  // 감싸지 않은 별표는 셸이 이름으로 펼친다
  echo: (args) => ({ words: textsOf(args.filter(({ text, isQuoted }) => !isQuoted && /[*?[]/.test(text))) }),
  printf: (args) => ({ words: textsOf(args.filter(({ text, isQuoted }) => !isQuoted && /[*?[]/.test(text))) }),
  grep,
  egrep: grep,
  fgrep: grep,
  rg: ripgrep,
  find,
  sed
}

// ---------- PowerShell ----------

/** -Recurse, -Depth (줄여 쓴 것 포함) */
const RECURSES = /^-(?:r|dep)/i
const LINK_WORD = /^(?:symbolic|hard)?link$|^junction$/i
const isLinkMaking = (args: readonly ShellWord[]): boolean => args.some(({ text }) => LINK_WORD.test(text.replace(/^-\w+:/, '')))

const listing = deepWhen(RECURSES)
const copying = deepWhen(RECURSES)
const writing: ProgramRule = (args) => ({ words: withoutTexts(textsOf(args), /^-value$/i) })
const making: ProgramRule = (args) => (isLinkMaking(args) ? null : { words: withoutTexts(textsOf(args), /^-value$/i) })
const selecting: ProgramRule = (args) => {
  const words = textsOf(args)
  if (words.some((word) => /^-pattern$/i.test(word))) return { words: withoutTexts(words, /^-pattern$/i) }
  return { words: words[0] !== undefined && !isOption(words[0]) ? words.slice(1) : words }
}

/** 별칭까지. 값은 정식 이름 */
const CMDLET_NAMES: Readonly<Record<string, readonly string[]>> = {
  'get-content': ['gc', 'cat', 'type'],
  'get-childitem': ['gci', 'ls', 'dir'],
  'get-item': ['gi'],
  'set-content': [],
  'add-content': ['ac'],
  'clear-content': ['clc'],
  'new-item': ['ni'],
  mkdir: ['md'],
  'remove-item': ['ri', 'rm', 'rmdir', 'rd', 'del', 'erase'],
  'copy-item': ['copy', 'cp', 'cpi'],
  'move-item': ['move', 'mv', 'mi'],
  'rename-item': ['ren', 'rni'],
  'test-path': [],
  'resolve-path': ['rvpa'],
  'split-path': [],
  'join-path': [],
  'out-file': [],
  'tee-object': ['tee'],
  'select-string': ['sls'],
  'get-filehash': [],
  'import-csv': [],
  'export-csv': [],
  'compress-archive': [],
  'expand-archive': [],
  'invoke-webrequest': ['iwr', 'curl', 'wget'],
  'invoke-restmethod': ['irm'],
  'write-output': ['echo', 'write'],
  'write-host': [],
  'start-sleep': ['sleep'],
  'get-date': ['date'],
  'get-location': ['gl', 'pwd'],
  'get-command': ['gcm'],
  'select-object': ['select'],
  'sort-object': ['sort'],
  'measure-object': ['measure'],
  'compare-object': [],
  'format-table': ['ft'],
  'format-list': ['fl'],
  'out-string': [],
  'out-null': [],
  'convertfrom-json': [],
  'convertto-json': []
}
const CMDLET_OF = new Map(Object.entries(CMDLET_NAMES).flatMap(([name, aliases]) => [name, ...aliases].map((alias): [string, string] => [alias, name])))

const CMDLET_RULES: Readonly<Record<string, ProgramRule>> = {
  'get-childitem': listing,
  'copy-item': copying,
  'compress-archive': (args) => ({ words: textsOf(args), deep: foldersOf(textsOf(args)) }),
  'set-content': writing,
  'add-content': writing,
  'new-item': making,
  'select-string': selecting,
  'write-output': nothing,
  'write-host': nothing,
  'start-sleep': nothing,
  'get-date': nothing,
  'get-location': nothing,
  'get-command': nothing
}

/** 앞 명령의 결과를 경로로 받는 것들: 앞이 프로젝트 안의 파일 목록일 때만 받는다 */
const TAKES_PATHS: readonly string[] = [
  ...['get-content', 'get-childitem', 'get-item', 'remove-item', 'copy-item', 'move-item', 'rename-item', 'clear-content', 'add-content', 'new-item', 'mkdir'],
  ...['test-path', 'resolve-path', 'split-path', 'join-path', 'get-filehash', 'import-csv', 'compress-archive', 'expand-archive', 'invoke-webrequest', 'invoke-restmethod', 'select-string']
]
const LISTS_FILES: readonly string[] = ['get-childitem', 'get-item']

/** PowerShell 명령의 정식 이름 (아니면 undefined) */
export const cmdletOf = (name: string): string | undefined => CMDLET_OF.get(name.toLowerCase())

/** 파이프로 이어진 앞 명령들의 결과를 받아도 되는지 */
export function canTakePiped(name: string, before: readonly (readonly ShellWord[])[]): boolean {
  const cmdlet = cmdletOf(name)
  if (!cmdlet || !TAKES_PATHS.includes(cmdlet)) return true
  // 글을 추리는 Select-String은 글 뒤에서도 받는다: 파일 목록이 아니면 받은 글 속에서 찾는다
  if (cmdlet === 'select-string') return true
  return before.every((words, index) => {
    const from = cmdletOf(words[0]?.text ?? '') ?? ''
    if (index === 0) return LISTS_FILES.includes(from) && !words.some(({ text }) => /^-n/i.test(text))
    return ['sort-object', 'select-object'].includes(from) && words.slice(1).every(({ text }) => /^(?:-(?:first|last|skip)|[0-9]+|[A-Za-z]+)$/i.test(text)) && !words.some(({ text }) => /^-(?:e|p)/i.test(text)) && (from === 'sort-object' || words.some(({ text }) => /^-(?:first|last|skip)$/i.test(text)))
  })
}

// ---------- cmd ----------

const CMD_SWITCH = /^\/[-A-Za-z0-9:]*$/
const cmdBuiltin =
  (isDeep: (switches: readonly string[]) => boolean = () => false): ProgramRule =>
  (args) => {
    const texts = textsOf(args)
    const words = texts.filter((text) => !CMD_SWITCH.test(text))
    const switches = texts.filter((text) => CMD_SWITCH.test(text)).map((text) => text.toLowerCase())
    return { words, ...(isDeep(switches) ? { deep: foldersOf(words) } : {}) }
  }
const hasSubfolders = (switches: readonly string[]): boolean => switches.some((text) => text.startsWith('/s'))

const CMD: Readonly<Record<string, ProgramRule>> = {
  ...Object.fromEntries(['rd', 'rmdir', 'md', 'mkdir', 'copy', 'move', 'ren', 'rename', 'type', 'sort', 'more', 'find'].map((name) => [name, cmdBuiltin()])),
  ...Object.fromEntries(['del', 'erase', 'dir'].map((name) => [name, cmdBuiltin(hasSubfolders)])),
  tree: cmdBuiltin(() => true),
  // /g:파일 /f:파일 /d:폴더 는 경로를 받는다. /c:"찾을 글"은 글이다
  findstr: (args) => {
    const texts = textsOf(args)
    if (texts.some((text) => /^\/[gfd]/i.test(text))) return null
    const isText = (text: string): boolean => /^\/c:/i.test(text)
    const words = texts.filter((text) => !CMD_SWITCH.test(text) && !isText(text))
    const hasDeep = texts.some((text) => /^\/s$/i.test(text))
    return { words, ...(hasDeep ? { deep: ['.'] } : {}) }
  },
  echo: nothing,
  ver: nothing
}

// ---------- git과 GitHub ----------

/** 상태와 이름만 보는 것: 저장소가 프로젝트보다 위에서 시작해도 묻지 않는다 */
const GIT_READS: readonly string[] = ['status', 'rev-parse', 'describe', 'ls-files', 'shortlog', 'blame', 'merge-base', 'name-rev', 'count-objects', 'version']
const GIT_CHANGES: readonly string[] = [
  ...['add', 'am', 'apply', 'archive', 'branch', 'bundle', 'cat-file', 'checkout', 'cherry', 'cherry-pick', 'clean', 'clone', 'commit', 'diff', 'diff-files', 'diff-index', 'diff-tree', 'fetch'],
  ...['for-each-ref', 'format-patch', 'fsck', 'gc', 'grep', 'init', 'log', 'ls-remote', 'ls-tree', 'merge', 'mv', 'notes', 'prune', 'pull', 'push', 'range-diff', 'rebase', 'reflog', 'remote'],
  ...['reset', 'restore', 'rev-list', 'revert', 'rm', 'show', 'show-ref', 'stash', 'submodule', 'switch', 'symbolic-ref', 'tag', 'verify-commit', 'whatchanged', 'worktree']
]
/** 다른 프로그램을 부르거나, 다른 저장소·틀을 쓰는 인자. git은 긴 옵션을 줄여 써도 알아듣는다 */
const GIT_RUNS = /^--(?:e|ex|exe|exec)(?:=|$)|^--(?:upl|rece|no-ind|unsa|open|op$|ope$|templ|sep|config|ext-d|textc|stdin|gpg|pathspec-from)|^(?:ext|fd|file):|^[A-Za-z0-9+-]+::/i
const GIT_TEXT_SUBCOMMANDS: readonly string[] = ['commit', 'tag', 'merge', 'stash', 'notes']
/** 다른 프로그램을 부르지 않는 저장소 설정 */
const GIT_PLAIN_KEY = /^(?:user\.(?:name|email)|pull\.(?:rebase|ff)|push\.(?:default|autosetupremote|followtags)|core\.(?:autocrlf|eol|safecrlf|filemode|ignorecase|quotepath|longpaths)|branch\..+\.(?:remote|merge|rebase)|fetch\.prune|rebase\.autostash|merge\.ff)$/i

function gitConfig(words: readonly string[]): ProgramUse | null {
  const options = words.filter(isOption)
  if (!options.every((word) => /^--(?:get|get-all|local|unset|list|show-origin|name-only|add)$|^-l$/.test(word))) return null
  const names = words.filter((word) => !isOption(word))
  const isList = options.some((word) => word === '-l' || word === '--list') || names[0] === 'list'
  // 목록은 사용자의 전체 설정(토큰이 든 주소 등)까지 보여 준다
  if (isList) return options.includes('--local') ? { words: [] } : null
  const [key, value] = ['get', 'set', 'unset'].includes(names[0]) ? names.slice(1) : names
  if (!key) return null
  if (value === undefined && !options.includes('--unset') && names[0] !== 'unset') return { words: [] }
  return GIT_PLAIN_KEY.test(key) ? { words: [], repository: 'changes' } : null
}

function gitUse(sub: string, rest: readonly string[], place: ProgramPlace): ProgramUse | null {
  if (rest.some((word) => GIT_RUNS.test(word))) return null
  const first = rest.find((word) => !isOption(word))
  if (sub === 'submodule' && first !== undefined && !['status', 'update', 'init', 'add', 'sync', 'deinit', 'summary'].includes(first)) return null
  if (sub === 'clone' && rest.some((word) => /^-[a-z]*[cu]|^--(?:co|t|ref)/.test(word))) return null
  if (sub === 'rebase' && rest.some((word) => /^-[a-z]*x/.test(word))) return null
  if (sub === 'grep' && rest.some((word) => /^-[A-Za-z0-9]*O/.test(word))) return null
  const repository = GIT_READS.includes(sub) ? 'reads' : 'changes'
  // 맨 위 폴더를 뜻하는 git의 표기
  const plain = rest.filter((word) => word !== ':/' && !/^--(?:format|pretty|author|date|since|until)=/.test(word))
  const words = GIT_TEXT_SUBCOMMANDS.includes(sub) ? withoutTexts(plain, /^(?:-[aqnsve]*m|--message)$/, /^(?:-[aqnsve]*m.+|--message=.*)$/s) : plain
  if (sub === 'grep') return { words: search(words.map((text) => ({ text, isQuoted: true })), place)?.words ?? words, repository }
  // 링크 너머의 파일까지 담거나 지운다
  const isWhole = rest.some((word) => /^(?:-[a-z]*A[a-z]*|--all|:\/)$/.test(word))
  if (sub === 'add' && !(rest.length > 0 && rest.every((word) => /^(?:-u|--update|-p|--patch)$/.test(word)))) return { words, repository, deep: isWhole ? [place.project] : foldersOf(words), skipsModules: true }
  if (sub === 'clean' || (sub === 'stash' && rest.some((word) => /^(?:-[a-z]*[ua][a-z]*|--(?:include|all).*)$/.test(word)))) return { words, repository, deep: [place.project], skipsModules: true }
  return { words, repository }
}

const git: ProgramRule = (args, place) => {
  const words = textsOf(args)
  let folder: string | undefined
  let at = 0
  for (; at < words.length && isOption(words[at]); at++) {
    if (words[at] === '-C' && folder === undefined && words[at + 1] !== undefined) folder = words[++at]
    else if (/^--(?:version|help)$/.test(words[at])) return { words: [] }
    else if (!/^(?:--no-pager|--paginate|-p|-P|--no-optional-locks|--literal-pathspecs)$/.test(words[at])) return null
  }
  const sub = words[at]
  const rest = words.slice(at + 1)
  if (sub === undefined || (!GIT_READS.includes(sub) && !GIT_CHANGES.includes(sub) && sub !== 'config')) return null
  const use = sub === 'config' ? gitConfig(rest) : gitUse(sub, rest, place)
  return use && { ...use, ...(folder === undefined ? {} : { folder }) }
}

const GH_TEXT = /^(?:-[tb]|--(?:title|body|notes|json|jq|template|search|message|subject))$/
const gh: ProgramRule = (args) => {
  const words = textsOf(args)
  if (/^--(?:version|help)$/.test(words[0] ?? '')) return { words: [] }
  if (!['pr', 'issue', 'run', 'repo', 'release', 'workflow', 'api', 'label', 'search'].includes(words[0]) || words.includes('--')) return null
  return { words: withoutTexts(words, GH_TEXT, /^--(?:title|body|notes|json|jq|template|search|message|subject)=/) }
}

// ---------- 꾸러미 도구 ----------

/** 컴퓨터 전체에 설치하기, 다른 설정·셸 쓰기 (npm은 긴 옵션을 줄여 써도 알아듣는다) */
const EVERYWHERE = /^--?g|^-[A-Za-z]*g[A-Za-z]*$|^--l(?:o|oc[a-z]*)?(?:=|$)|^--(?:scr|node-o|userc|call|pack|eval)|^-[cpe]$/i
const PACKAGE_COMMANDS: readonly string[] = [
  ...['test', 't', 'tst', 'start', 'stop', 'restart', 'build', 'lint', 'typecheck', 'install', 'i', 'in', 'add', 'ci', 'clean-install', 'it', 'cit', 'remove', 'rm', 'uninstall', 'un', 'r', 'update', 'up'],
  ...['ls', 'list', 'll', 'la', 'outdated', 'view', 'info', 'show', 'why', 'explain', 'audit', 'fund', 'dedupe', 'ddp', 'prune', 'pack', 'publish', 'unpublish', 'deprecate', 'dist-tag', 'version'],
  ...['rebuild', 'rb', 'pkg', 'root', 'bin', 'ping', 'whoami', 'search', 'diff', 'query', 'sbom', 'help']
]
const PACKAGE_VALUE = /^(?:--prefix|-C|--dir|--cwd|-w|--workspace|-F|--filter|--loglevel|--tag|--otp|--registry)$/
const SCRIPT_FILE = /\.(?:[cm]?[jt]sx?|py)$/i

/** 폴더에서 프로젝트 폴더까지 거슬러 올라가며 */
function* upward(from: string, project: string): Generator<string> {
  for (let folder = win32.resolve(from); ; folder = win32.dirname(folder)) {
    yield folder
    if (folder.toLowerCase() === win32.resolve(project).toLowerCase() || win32.dirname(folder) === folder) return
  }
}

/** 프로젝트에 설치된 도구인지 */
function isInstalled(name: string, { places, project }: ProgramPlace): boolean {
  if (!/^[A-Za-z0-9][\w.-]*$/.test(name)) return false
  return places.length > 0 && places.every((from) => [...upward(from, project)].some((folder) => [name, `${name}.cmd`].some((file) => existsSync(win32.join(folder, 'node_modules', '.bin', file)))))
}

/** 가장 가까운 package.json에 적힌 스크립트인지 */
function isScript(name: string, { places, project }: ProgramPlace): boolean {
  return places.every((from) => {
    const file = [...upward(from, project)].map((folder) => win32.join(folder, 'package.json')).find((path) => existsSync(path))
    try {
      const scripts = file && (JSON.parse(readFileSync(file, 'utf8')) as { scripts?: unknown }).scripts
      return typeof scripts === 'object' && scripts !== null && Object.hasOwn(scripts, name)
    } catch {
      return false
    }
  })
}

const packageTool =
  (tool: 'npm' | 'pnpm' | 'yarn' | 'bun'): ProgramRule =>
  (args, place) => {
    const words = textsOf(args)
    const split = words.indexOf('--')
    const own = split < 0 ? words : words.slice(0, split)
    if (own.length === 0 || (own.length === 1 && /^(?:--version|-v|--help)$/.test(own[0]))) return { words: [] }
    let at = 0
    while (at < own.length && isOption(own[at])) at += PACKAGE_VALUE.test(own[at]) ? 2 : 1
    const sub = own[at]?.toLowerCase()
    const name = own.slice(at + 1).find((word) => !isOption(word))
    if (sub === 'exec' || sub === 'x') return own.slice(0, at).length > 0 ? null : launch(args.slice(at + 1).filter(({ text }) => text !== '--'), place)
    if (own.some((word) => EVERYWHERE.test(word))) return null
    const isKnownName = (script: string | undefined): boolean => script !== undefined && (isOrdinaryScript(script) || isScript(script, place) || isInstalled(script, place))
    if (sub === 'run' || sub === 'run-script') {
      // npm은 package.json에 적힌 이름만 실행한다. 다른 도구는 없는 이름이면 컴퓨터의 아무 프로그램이나 실행한다(bun run rm)
      return tool === 'npm' || name === undefined || isKnownName(name) || (tool === 'bun' && SCRIPT_FILE.test(name)) ? { words } : null
    }
    if (sub === undefined || PACKAGE_COMMANDS.includes(sub)) return { words }
    if (sub === 'init') return name === undefined && own.some((word) => /^(?:-y|--yes)$/.test(word)) ? { words } : null
    if (tool === 'npm') return null
    return isKnownName(own[at]) || (tool === 'bun' && SCRIPT_FILE.test(own[at])) ? { words } : null
  }

/** 설치된 도구를 부르는 것. 없으면 묻지 않고 내려받아 실행한다 */
const launch: ProgramRule = (args, place) => {
  const at = args.findIndex(({ text }) => !isOption(text))
  const options = textsOf(at < 0 ? args : args.slice(0, at))
  if (at < 0) return options.includes('--version') ? { words: [] } : null
  if (!options.every((word) => /^(?:--no|--no-install|--offline|--quiet|-q|-y|--yes|--bun)$/.test(word))) return null
  const name = args[at].text
  return isInstalled(name, place) ? toolRule(name)(args.slice(at + 1), place) : null
}

/** 받은 명령을 실행해 주는 도구: 무엇이 실행될지 여기서 알 수 없다 */
const RUNS_OTHERS: readonly string[] = ['cross-env', 'cross-env-shell', 'concurrently', 'dotenv', 'env-cmd', 'nodemon', 'shx', 'zx', 'onchange', 'chokidar', 'start-server-and-test', 'sudo-prompt', 'npm', 'pnpm', 'yarn', 'npx']
const JS_TOOLS: readonly string[] = ['vitest', 'jest', 'mocha', 'playwright', 'tsc', 'vue-tsc', 'svelte-check', 'vite', 'next', 'nuxt', 'astro', 'electron-vite', 'eslint', 'oxlint', 'stylelint', 'prettier', 'biome', 'turbo', 'nx', 'tsx', 'ts-node']

/** 프로젝트에 설치된 도구. 컴퓨터에 무언가를 설치하거나 설정을 바꾸는 하위 명령은 묻는다 */
function toolRule(name: string): ProgramRule {
  const tool = name.toLowerCase()
  if (tool === 'tsx' || tool === 'ts-node') return scriptRunner(NODE_OPTION)
  if (RUNS_OTHERS.includes(tool)) return () => null
  return (args) => {
    const first = args.find(({ text }) => !isOption(text))?.text ?? ''
    return /^(?:un)?install(?:-|$)|^(?:login|logout|config|global|setup|link|telemetry|cache)$/i.test(first) ? null : all(args, NOWHERE)
  }
}

// ---------- 스크립트를 실행하는 것 ----------

const NODE_OPTION =
  /^--(?:check|test|watch|inspect|inspect-brk|enable-source-maps|no-warnings|expose-gc|trace-[a-z-]+|experimental-(?:strip-types|transform-types|vm-modules|test-coverage)|max-old-space-size=[0-9]+|env-file(?:-if-exists)?=.+|test-[a-z-]+=.+)$/
/** 다음 낱말(먼저 불러올 파일)을 받는 옵션 */
const NODE_LOADS = /^(?:-r|--require|--import)$/
/** 꾸러미 도구 자신을 스크립트로 부르면 위의 규칙을 지나치게 된다 */
const PACKAGE_CLI = /node_modules[\\/](?:npm|pnpm|yarn|corepack)(?:[\\/]|$)/i

/** 스크립트 파일이 꼭 있어야 한다: 없으면 글이나 입력을 코드로 실행한다 */
const scriptRunner =
  (option: RegExp): ProgramRule =>
  (args) => {
    const words = textsOf(args)
    if (words.length === 1 && /^(?:--version|-v|-V|--help)$/.test(words[0])) return { words: [] }
    for (let at = 0; at < words.length; at++) {
      const word = words[at]
      if (NODE_LOADS.test(word) && option === NODE_OPTION) {
        if (!words[at + 1] || /^data:/i.test(words[at + 1])) return null
        at++
      } else if (!isOption(word) && word !== '-') return PACKAGE_CLI.test(word) || /^data:/i.test(word) ? null : { words }
      else if (!option.test(word)) return null
    }
    return words.includes('--test') ? { words } : null
  }

const PIP_READS: readonly string[] = ['list', 'show', 'freeze', 'check']
const pip: ProgramRule = (args, place) => {
  const [sub] = textsOf(args)
  // 프로젝트의 가상 환경 것이면 그 안에만 설치한다
  if (place.isLocal && ['install', 'uninstall'].includes(sub)) return args.some(({ text }) => /^--(?:user|prefix|root|target|global)|^-t/.test(text)) ? null : all(args, place)
  return PIP_READS.includes(sub) || sub === '--version' ? all(args, place) : null
}
const PYTHON_MODULES: readonly string[] = ['pytest', 'unittest', 'mypy', 'flake8', 'black', 'isort', 'ruff', 'build', 'compileall', 'pylint', 'venv', 'doctest', 'json.tool']
const python: ProgramRule = (args, place) => {
  const at = args.findIndex(({ text }) => !/^(?:-[uBOsSEIvq]+|-[23](?:\.[0-9]+)?(?:-[0-9]+)?)$/.test(text))
  if (args[at]?.text !== '-m') return scriptRunner(/^(?:-[uBOsSEIvq]+|-[23](?:\.[0-9]+)?(?:-[0-9]+)?)$/)(args, place)
  const name = args[at + 1]?.text ?? ''
  const rest = args.slice(at + 2)
  if (name === 'pip') return pip(rest, place)
  const isOwn = /^[\w.]+$/.test(name) && place.places.every((folder) => [`${name.replaceAll('.', '/')}.py`, name.replaceAll('.', '/')].some((file) => existsSync(win32.join(folder, file))))
  return PYTHON_MODULES.includes(name) || isOwn ? all(rest, place) : null
}
const shellScript: ProgramRule = (args) => (args[0] !== undefined && !isOption(args[0].text) ? { words: textsOf(args) } : null)
const powershellFile: ProgramRule = (args) => {
  const words = textsOf(args)
  const at = words.findIndex((word) => /^-file$/i.test(word))
  const before = words.slice(0, Math.max(at, 0)).join(' ')
  return at >= 0 && words[at + 1] && /^(?:(?:-NoProfile|-NoLogo|-NonInteractive|-ExecutionPolicy \w+) ?)*$/i.test(before) ? { words: words.slice(at + 1) } : null
}

/** 하위 명령이 목록에 있을 때만 */
const only =
  (subs: readonly string[], banned: RegExp = /$^/): ProgramRule =>
  (args, place) => {
    const words = textsOf(args)
    const sub = words.find((word) => !/^[-+]/.test(word))
    if (sub === undefined) return words.some((word) => /^(?:--version|--info|--help|-v|-V)$/.test(word)) ? { words: [] } : null
    return !subs.includes(sub) || words.some((word) => banned.test(word)) ? null : all(args, place)
  }
/** 모든 낱말이 이 모양일 때만 */
const shaped =
  (pattern: RegExp): ProgramRule =>
  (args, place) =>
    args.every(({ text }) => pattern.test(text)) ? all(args, place) : null

const JVM_FLAG = '-[qo]|--(?:quiet|info|stacktrace|offline|no-daemon|version|continue|parallel|rerun-tasks|no-build-cache)'
const MAVEN = new RegExp(`^(?:${JVM_FLAG}|clean|validate|compile|test-compile|test|package|verify|build|check|dependency:tree|-DskipTests|-Dtest=[\\w.*#]+)$`)
const GRADLE = new RegExp(`^(?:${JVM_FLAG}|:?(?:[\\w-]+:)*(?:tasks|clean|build|test|check|assemble|classes|testClasses|run|bootRun|lint|dependencies|[a-z]+Test)|--tests|[\\w.*]+Test[\\w.*]*)$`)

const PROGRAMS: Readonly<Record<string, ProgramRule>> = {
  git,
  gh,
  npm: packageTool('npm'),
  pnpm: packageTool('pnpm'),
  yarn: packageTool('yarn'),
  bun: packageTool('bun'),
  npx: launch,
  bunx: launch,
  node: scriptRunner(NODE_OPTION),
  python,
  python3: python,
  py: python,
  pip,
  pip3: pip,
  ...Object.fromEntries(['pytest', 'mypy', 'flake8', 'black', 'isort', 'ruff'].map((name) => [name, all])),
  ...Object.fromEntries(JS_TOOLS.map((name) => [name, toolRule(name)])),
  bash: shellScript,
  sh: shellScript,
  powershell: powershellFile,
  pwsh: powershellFile,
  cargo: only(
    ['build', 'b', 'test', 't', 'check', 'c', 'clippy', 'fmt', 'bench', 'doc', 'run', 'r', 'add', 'remove', 'rm', 'update', 'clean', 'tree', 'metadata', 'new', 'init', 'fix', 'search', 'publish', 'package', 'vendor'],
    /^--(?:config|open)/
  ),
  go: only(['build', 'test', 'vet', 'fmt', 'run', 'version', 'mod', 'work', 'generate', 'get', 'list', 'doc', 'clean'], /^--?(?:exec|toolexec|vettool|\w*cache)|@/),
  dotnet: only(['build', 'test', 'run', 'restore', 'publish', 'clean', 'new', 'add', 'remove', 'list', 'format', 'sln', 'pack', 'watch'], /^(?:install|uninstall|tool|-i|--install)$/),
  mvn: shaped(MAVEN),
  mvnw: shaped(MAVEN),
  gradle: shaped(GRADLE),
  gradlew: shaped(GRADLE),
  make: (args, place) =>
    args.some(({ text }) => /install|^--(?:ev|in|di)/i.test(text) || (text.includes('=') && !/^(?!SHELL|MAKE|PATH|HOME|DESTDIR|PREFIX)[A-Za-z_]\w*=[\w.-]*$/i.test(text))) ? null : all(args, place),
  java: (args) => (args.length === 1 && /^--?version$/.test(args[0].text) ? { words: [] } : null),
  // -n: 홈 폴더의 .netrc를 읽는다
  curl: without(/^-[A-Za-z]*n|^--netrc|^file:/i),
  // 앱이 스스로 다시 확인한다
  mterm: nothing
}

/** 셸에 따라 그 이름으로 실행되는 것의 규칙. 모르는 이름이면 undefined */
export function programRule(name: string, shell: ShellKind): ProgramRule | undefined {
  const key = name.toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '')
  if (shell === 'powershell') {
    const cmdlet = cmdletOf(key)
    if (cmdlet) return CMDLET_RULES[cmdlet] ?? all
  }
  for (const table of shell === 'cmd' ? [CMD, PROGRAMS, UNIX] : [PROGRAMS, UNIX]) if (Object.hasOwn(table, key)) return table[key]
  return undefined
}

/** cmd가 다시 읽는 프로그램(.cmd): 인자 속의 & 나 % 가 살아난다 */
export function isBatch(name: string, shell: ShellKind): boolean {
  if (/\.(?:cmd|bat)$/i.test(name)) return true
  if (shell === 'gitbash') return false
  const key = win32.basename(name).toLowerCase()
  return ['npm', 'npx', 'pnpm', 'yarn', 'mvn', 'mvnw', 'gradle', 'gradlew', ...JS_TOOLS].includes(key)
}
