// Codex 지휘자의 셸 명령 가운데 "읽기만 하는" 몇 가지를, 아주 엄격한 모양일 때만 사용자 확인 없이 통과시킨다.
// 여기서 참이 아닌 셸 명령은 hook이 모두 막고, 지휘자는 `mterm exec`로 사용자에게 청한다.
// 넓게 열리지 않도록 허용 목록(명령 이름·인자 이름·글자)만 쓰고, 모르는 모양은 모두 거짓이다.
// git은 넣지 않는다: 저장소 설정(diff·textconv·fsmonitor 등)이 다른 프로그램을 실행할 수 있다. (safeGit.ts 참고)
import { win32 } from 'node:path'

const BACKSLASH = String.fromCharCode(0x5c)
/** 명령 전체의 최대 길이 (셸 규칙과 같다) */
const MAX_LENGTH = 500
/** 쓸 수 있는 글자: 보이는 ASCII와 공백, 한글 음절. (줄바꿈·탭·제어 글자·전각 기호·방향 글자·굽은 따옴표는 모두 거짓) */
const ALLOWED_CHARS = /^[\x20-\x7E\uAC00-\uD7A3]+$/
/**
 * 어디에도(따옴표 안에도) 올 수 없는 글자: 명령 잇기·파이프·리다이렉트(; | & < >), 변수·식($ ` ( ) { }),
 * cmd 변수(% !), 주석(#), 배열(,), 홈 폴더(~), cmd 이스케이프(^), 와일드카드 묶음([ ]), =
 */
const FORBIDDEN_CHARS = /[;|&$`(){}<>%!#,~^[\]=]/
/** 낱말: 작은따옴표 묶음, 큰따옴표 묶음, 또는 따옴표·공백 없는 글. 낱말 뒤에는 공백이나 끝만 온다. */
const TOKEN = /(?:'([^']*)'|"([^"]*)"|([^ '"]+))(?= |$)/y
/** Windows 장치 이름 (읽으면 멈추거나 엉뚱한 곳을 읽는다) */
const DEVICE_NAME = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i
const SEPARATORS = /[\\/]/
const DRIVE_ABSOLUTE = /^[A-Za-z]:[\\/]/
const COUNT = /^[0-9]{1,6}$/
/** -Filter 값: 경로 구분 없이 이름 글자와 와일드카드만 */
const FILTER = /^[A-Za-z0-9_.*?\uAC00-\uD7A3-]+$/
/** rg에 쓸 수 있는 짧은 인자 (붙여 써도 된다: -ni) */
const RG_SHORT_FLAGS = /^-[nilFwc]+$/
const RG_LONG_FLAGS: readonly string[] = [
  '--line-number',
  '--ignore-case',
  '--files-with-matches',
  '--fixed-strings',
  '--word-regexp',
  '--count'
]
const RG_MAX_PATHS = 10
/** Grizz의 지휘 폴더: 그 아래는 runs만 읽을 수 있다 (우편함 등은 안 됨) */
const GRIZZ_DIR = '.multiterm'
const RUNS_DIR = 'runs'
/** Codex 설정 폴더: 읽지도 고치지도 못하게 한다 */
const CODEX_DIR = '.codex'

/** 경로를 판단할 때 쓰는 것들 */
export interface ReadContext {
  /** 프로젝트 폴더 (Grizz가 지휘자 탭을 띄울 때 정한 실제 경로) */
  root: string
  /** 명령이 돌 폴더 (hook 입력의 cwd) */
  cwd: unknown
  /** 링크(정션·심볼릭 링크)를 따라간 실제 경로. 없는 경로면 null. 주지 않으면 글자 그대로 본다 */
  realPath?(path: string): string | null
  /** rg 설정 파일 환경 변수(RIPGREP_CONFIG_PATH)가 있는지 (있으면 rg가 다른 인자를 몰래 읽으므로 rg는 거짓) */
  hasRipgrepConfig?: boolean
  /** 폴더 속에 프로젝트 밖을 가리키는 링크가 있는지 (-Recurse는 링크를 따라 들어간다) */
  leadsOutside?(folder: string): boolean
  /** 별표에 맞는 이름이 모두 프로젝트 안인지 (별표는 링크도 지나간다) */
  isGlobInside?(path: string, base: string): boolean
}

interface Token {
  text: string
  isQuoted: boolean
}

type ValueKind = 'path' | 'count' | 'filter' | 'pattern'

interface CommandSpec {
  names: readonly string[]
  /** 값 없는 인자 (소문자) */
  switches: readonly string[]
  /** 값을 받는 인자 (소문자) → 값 종류 */
  options: Readonly<Record<string, ValueKind>>
  /** 이름 없이 경로를 받을 수 있는지 */
  takesPositional: boolean
  /** 경로 수 (이름 없는 것 + -path) */
  minPaths: number
  maxPaths: number
  required: readonly string[]
}

const SPECS: readonly CommandSpec[] = [
  {
    names: ['get-content', 'gc', 'cat', 'type'],
    switches: ['-raw'],
    options: { '-totalcount': 'count', '-tail': 'count', '-path': 'path' },
    takesPositional: true,
    minPaths: 1,
    maxPaths: 1,
    required: []
  },
  {
    names: ['get-childitem', 'gci', 'ls', 'dir'],
    switches: ['-recurse', '-name', '-file', '-directory'],
    options: { '-filter': 'filter', '-path': 'path' },
    takesPositional: true,
    minPaths: 0,
    maxPaths: 1,
    required: []
  },
  {
    names: ['select-string', 'sls'],
    switches: ['-simplematch', '-casesensitive'],
    options: { '-path': 'path', '-pattern': 'pattern' },
    takesPositional: false,
    minPaths: 1,
    maxPaths: 1,
    required: ['-path', '-pattern']
  },
  { names: ['test-path'], switches: [], options: {}, takesPositional: true, minPaths: 1, maxPaths: 1, required: [] },
  { names: ['get-location', 'gl', 'pwd'], switches: [], options: {}, takesPositional: false, minPaths: 0, maxPaths: 0, required: [] }
]

/** 따옴표 묶음을 푼 낱말들. 모양이 틀리면 null */
function tokenize(command: string): Token[] | null {
  const tokens: Token[] = []
  let index = 0
  while (index < command.length) {
    if (command[index] === ' ') {
      index++
      continue
    }
    TOKEN.lastIndex = index
    const match = TOKEN.exec(command)
    if (!match) return null
    tokens.push({ text: match[1] ?? match[2] ?? match[3], isQuoted: match[3] === undefined })
    index = TOKEN.lastIndex
  }
  return tokens
}

/** parent 안이거나 같은 폴더인지 (대소문자 무시) */
export function isSameOrInside(parent: string, child: string): boolean {
  const relative = win32.relative(parent, child)
  return relative === '' || (relative.split(SEPARATORS)[0] !== '..' && !win32.isAbsolute(relative))
}

/** 와일드카드(* ?)가 처음 나오는 조각 앞까지의 폴더 부분 (와일드카드가 없으면 그대로) */
function beforeWildcard(path: string): string {
  const first = path.search(/[*?]/)
  if (first < 0) return path
  const cut = Math.max(path.lastIndexOf('/', first), path.lastIndexOf(BACKSLASH, first))
  return cut < 0 ? '' : path.slice(0, cut + 1)
}

/**
 * 와일드카드 조각이 이름과 맞을 수 있는지 (대소문자 무시).
 * 정규식으로 바꾸지 않는다: * 가 많으면 계산이 끝나지 않아 hook이 시간을 넘기고, 막는 판정을 내지 못한다.
 */
export function couldMatch(segment: string, name: string): boolean {
  const pattern = segment.toLowerCase()
  const text = name.toLowerCase()
  let at = 0
  let used = 0
  // 마지막으로 만난 * 의 자리와, 그 * 가 지금까지 삼킨 글자의 끝
  let star = -1
  let swallowed = 0
  while (used < text.length) {
    if (pattern[at] === '*') {
      star = at++
      swallowed = used
    } else if (pattern[at] === '?' || pattern[at] === text[used]) {
      at++
      used++
    } else if (star >= 0) {
      at = star + 1
      used = ++swallowed
    } else {
      return false
    }
  }
  while (pattern[at] === '*') at++
  return at === pattern.length
}

/** 경로 조각 하나가 괜찮은지: .. 와 점뿐인 이름, 끝의 점·공백, 장치 이름, 점으로 시작하는 와일드카드(.* 가 .. 와 맞을 수 있다) 금지 */
export function isSafeSegment(segment: string): boolean {
  if (/^\.{2,}$/.test(segment) || DEVICE_NAME.test(segment)) return false
  if (segment.endsWith(' ') || (segment.endsWith('.') && segment !== '.')) return false
  return !(segment.startsWith('.') && /[*?]/.test(segment))
}

/** 쌍점(:)은 드라이브 글자 바로 뒤(C:\ 꼴)에만. 공급자 경로(env: HKLM: 등)·드라이브 상대 경로(C:x)·스트림(a:b)은 거짓 */
function hasOnlyDriveColon(path: string): boolean {
  const colons = [...path].filter((char) => char === ':').length
  return colons === 0 || (colons === 1 && DRIVE_ABSOLUTE.test(path))
}

/** 절대 드라이브 경로인지 */
export function isDriveFolder(path: unknown): path is string {
  return typeof path === 'string' && DRIVE_ABSOLUTE.test(path) && !path.includes('..') && hasOnlyDriveColon(path)
}

const segmentsOf = (path: string): string[] => path.split(SEPARATORS).filter((part) => part.length > 0)

/**
 * 프로젝트 안에서 막는 곳인지 (root 기준 조각들): `.codex` 어디든, `.multiterm` 자체와 그 아래(runs 제외).
 * 와일드카드로 그 이름과 맞을 수 있는 조각도 막는다.
 */
export function isGuardedInside(inside: readonly string[]): boolean {
  if (inside.some((segment) => couldMatch(segment, CODEX_DIR))) return true
  if (inside.length === 0 || !couldMatch(inside[0], GRIZZ_DIR)) return false
  return inside.length < 2 || inside[1].toLowerCase() !== RUNS_DIR
}

/** 경로의 글자 모양만 본다: 상대 경로(.. 금지) 또는 C:\ 꼴 절대 경로. UNC·드라이브 없는 루트·공급자 경로는 거짓 */
function hasSafeShape(raw: string): boolean {
  if (raw.length === 0 || raw.startsWith('-') || raw.startsWith('@')) return false
  if (SEPARATORS.test(raw[0]) || !hasOnlyDriveColon(raw)) return false
  return segmentsOf(DRIVE_ABSOLUTE.test(raw) ? raw.slice(3) : raw).every(isSafeSegment)
}

/** 프로젝트 안이고 막는 곳이 아닌지 (글자 그대로의 경로와, 있으면 링크를 따라간 실제 경로 모두) */
function isAllowedPlace(full: string, root: string, realPath: ReadContext['realPath']): boolean {
  if (!isSameOrInside(root, full)) return false
  const real = realPath?.(full)
  return real === null || real === undefined || isSameOrInside(root, real)
}

/**
 * 프로젝트(root) 안의 경로인지. 상대 경로는 base 기준, 절대 경로는 C:\ 꼴만.
 * 와일드카드는 그 앞의 폴더로 검사하고, 막는 곳(.codex, .multiterm 중 runs 밖)과 맞을 수 있는 와일드카드도 거짓.
 */
export function isProjectPath(raw: string, base: string, root: string, realPath?: ReadContext['realPath']): boolean {
  if (!hasSafeShape(raw)) return false
  const checked = beforeWildcard(raw)
  if (!isAllowedPlace(win32.resolve(base, checked === '' ? '.' : checked), root, realPath)) return false
  return !isGuardedInside(segmentsOf(win32.relative(root, win32.resolve(base, raw))))
}

/** 값 자리의 낱말: 따옴표가 있든 없든 - 로 시작하면 안 된다 (PowerShell은 따옴표를 벗겨 인자로 넘긴다) */
function isValue(token: Token | undefined): token is Token {
  return token !== undefined && token.text.length > 0 && !token.text.startsWith('-')
}

/** - 로 시작하는 낱말: 따옴표 없이 쓴 허용 인자만 인자로 본다. 따옴표 친 -이름 은 늘 거짓 (우회 시도) */
function flagName(token: Token): string | null | undefined {
  if (!token.text.startsWith('-')) return undefined
  return token.isQuoted ? null : token.text.toLowerCase()
}

interface Where {
  base: string
  root: string
  realPath: ReadContext['realPath']
  leadsOutside: ReadContext['leadsOutside']
  isGlobInside: ReadContext['isGlobInside']
}

const isAllowedPath = (raw: string, { base, root, realPath, isGlobInside }: Where): boolean =>
  isProjectPath(raw, base, root, realPath) && (!/[*?]/.test(raw) || (isGlobInside?.(raw, base) ?? true))

function isValidValue(kind: ValueKind, token: Token, where: Where): boolean {
  switch (kind) {
    case 'path':
      return isAllowedPath(token.text, where)
    case 'count':
      return COUNT.test(token.text)
    case 'filter':
      return FILTER.test(token.text)
    case 'pattern':
      return true
  }
}

/** -Recurse: 프로젝트 맨 위(또는 그것과 맞을 수 있는 와일드카드)를 훑으면 .multiterm 아래까지 보이고, 링크를 따라 밖까지 보일 수 있으므로 거짓 */
function recursesFromRoot(paths: readonly string[], where: Where): boolean {
  const targets = paths.length > 0 ? paths.map((path) => beforeWildcard(path)) : ['']
  return targets.some((target) => {
    const folder = win32.resolve(where.base, target === '' ? '.' : target)
    return isSameOrInside(folder, where.root) || (where.leadsOutside?.(folder) ?? false)
  })
}

/** 명령 이름 뒤의 낱말들이 그 명령의 허용 모양인지 */
function matchesSpec(spec: CommandSpec, args: readonly Token[], where: Where): boolean {
  const seen = new Set<string>()
  const paths: string[] = []
  for (let index = 0; index < args.length; index++) {
    const token = args[index]
    const name = flagName(token)
    if (name === null) return false
    if (name !== undefined) {
      if (seen.has(name)) return false
      seen.add(name)
      if (spec.switches.includes(name)) continue
      const kind = spec.options[name]
      const value = args[index + 1]
      if (!kind || !isValue(value) || !isValidValue(kind, value, where)) return false
      if (kind === 'path') paths.push(value.text)
      index++
      continue
    }
    if (!spec.takesPositional || !isAllowedPath(token.text, where)) return false
    paths.push(token.text)
  }
  if (paths.length < spec.minPaths || paths.length > spec.maxPaths) return false
  if (seen.has('-recurse') && recursesFromRoot(paths, where)) return false
  return spec.required.every((name) => seen.has(name))
}

/** rg [허용 인자] <패턴> [경로...] (다른 프로그램을 실행하거나 바깥·숨은 파일을 읽는 인자는 모두 거짓: --pre, -z, -u, -L, -f 등) */
function matchesRipgrep(args: readonly Token[], where: Where): boolean {
  let pattern: Token | null = null
  let paths = 0
  for (const token of args) {
    const name = flagName(token)
    if (name === null) return false
    if (name !== undefined) {
      if (!RG_SHORT_FLAGS.test(token.text) && !RG_LONG_FLAGS.includes(token.text)) return false
      continue
    }
    if (pattern === null) {
      if (!isValue(token)) return false
      pattern = token
      continue
    }
    if (!isAllowedPath(token.text, where)) return false
    paths++
  }
  return pattern !== null && paths <= RG_MAX_PATHS
}

/** 명령이 돌 폴더: 절대 경로이고, 실제 경로가 프로젝트 안이어야 한다 */
function baseFolder(context: ReadContext): string | null {
  const { root, cwd, realPath } = context
  if (!isDriveFolder(root) || !isDriveFolder(cwd)) return null
  const real = realPath ? realPath(cwd) : cwd
  if (!real || !isSameOrInside(root, cwd) || !isSameOrInside(root, real)) return null
  return real
}

/**
 * 읽기만 하는 명령 하나뿐이고 모양이 엄격하게 맞는지.
 * context.root: Grizz가 정한 프로젝트 폴더. context.cwd: 명령이 돌 폴더 (프로젝트 안이어야 한다)
 */
export function isReadOnlyCommand(command: unknown, context: ReadContext | null): boolean {
  if (typeof command !== 'string' || command.length > MAX_LENGTH || !ALLOWED_CHARS.test(command)) return false
  if (FORBIDDEN_CHARS.test(command) || !context) return false
  const base = baseFolder(context)
  if (!base) return false
  const tokens = tokenize(command)
  // @ 로 시작하는 낱말: PowerShell은 @이름 을 변수 펼치기(splatting)로 읽는다.
  if (!tokens || tokens.length === 0 || tokens.some((token) => token.text.startsWith('@'))) return false
  const [head, ...args] = tokens
  if (head.isQuoted) return false
  const where: Where = { base, root: context.root, realPath: context.realPath, leadsOutside: context.leadsOutside, isGlobInside: context.isGlobInside }
  const name = head.text.toLowerCase()
  if (name === 'rg') return !context.hasRipgrepConfig && matchesRipgrep(args, where)
  const spec = SPECS.find((candidate) => candidate.names.includes(name))
  return spec !== undefined && matchesSpec(spec, args, where)
}
