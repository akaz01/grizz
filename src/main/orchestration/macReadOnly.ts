// 맥: Codex 지휘자의 셸 명령 가운데 "읽기만 하는" 몇 가지를, 아주 엄격한 모양일 때만 사용자 확인 없이 통과시킨다. (Windows는 readOnlyCommand.ts)
// Codex는 명령마다 다른 폴더(workdir)에서 돌릴 수 있는데, hook에는 늘 프로젝트 폴더가 돌 폴더로 온다. (0.162.1에서 확인)
// 그래서 상대 경로는 어디를 가리키는지 알 수 없다: 프로젝트 안의 전체 경로를 적은 것만 받는다.
// 별표도 받지 않는다. (zsh가 펼친 이름이 -로 시작하면 인자가 된다)
import { posix } from 'node:path'
import { GUARDED_NAME } from '../../shared/autoAccept'
import { foldName, nameForm, nearestRealPath } from '../hostPath'
import {
  ALLOWED_CHARS,
  COUNT,
  FORBIDDEN_CHARS,
  isGuardedInside,
  isSafeSegment,
  MAX_LENGTH,
  RG_LONG_FLAGS,
  RG_MAX_PATHS,
  RG_SHORT_FLAGS,
  tokenize,
  type ReadContext,
  type Token
} from './readOnlyCommand'

/** 역슬래시(뒤 글자를 숨긴다)와 별표 */
const ALSO_FORBIDDEN = /[\\*?]/
const MAX_FILES = 10

interface ReadSpec {
  /** 값 없는 인자 */
  flags: RegExp
  /** 수를 받는 인자 (-n 20) */
  counted?: string
  maxPaths: number
}

const SPECS: Readonly<Record<string, ReadSpec>> = {
  cat: { flags: /^-n$/, maxPaths: MAX_FILES },
  head: { flags: /^-[0-9]{1,6}$/, counted: '-n', maxPaths: 1 },
  tail: { flags: /^-[0-9]{1,6}$/, counted: '-n', maxPaths: 1 },
  ls: { flags: /^-[1alhtr]+$/, maxPaths: 1 },
  wc: { flags: /^-[lwc]+$/, maxPaths: MAX_FILES }
}

/** 전체 경로인지 (.. 와 // 가 없는 것만) */
export function isMacFolder(path: unknown): path is string {
  return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') && !path.split('/').includes('..')
}

/** parent 안이거나 같은 폴더인지. 대소문자가 다르면 밖으로 본다 (대소문자를 구분하는 디스크도 있다). 합친 한글과 풀어 쓴 한글은 같다 */
export function isInsideOnMac(parent: string, child: string): boolean {
  const relative = posix.relative(nameForm(parent, true), nameForm(child, true))
  return relative === '' || relative.split('/')[0] !== '..'
}

/** 프로젝트 안의 전체 경로이고, 막는 곳(.codex, .multiterm 중 runs 밖)이나 비밀이 든 파일(.env 등)이 아닌지. 링크를 따라간 곳도 본다 */
function isReadable(token: Token, { root, realPath }: ReadContext): boolean {
  const path = token.text
  if (!isMacFolder(path) || !path.split('/').every(isSafeSegment)) return false
  const real = nearestRealPath(path, realPath, posix)
  return real !== null && [path, real].every((place) => {
    if (!isInsideOnMac(root, place)) return false
    const inside = posix.relative(nameForm(root, true), nameForm(place, true)).split('/').filter(Boolean).map(foldName)
    return !isGuardedInside(inside) && !inside.some((name) => GUARDED_NAME.test(name))
  })
}

const isFlag = (token: Token): boolean => token.text.startsWith('-')

function matchesSpec(spec: ReadSpec, args: readonly Token[], context: ReadContext): boolean {
  let paths = 0
  for (let at = 0; at < args.length; at++) {
    const token = args[at]
    if (!isFlag(token)) {
      if (!isReadable(token, context)) return false
      paths++
    } else if (token.isQuoted) return false
    else if (token.text === spec.counted) {
      if (!COUNT.test(args[++at]?.text ?? '')) return false
    } else if (!spec.flags.test(token.text)) return false
  }
  // 경로가 없으면 어느 폴더(또는 입력)를 읽을지 알 수 없다
  return paths > 0 && paths <= spec.maxPaths
}

/** rg [허용 인자] <찾을 글> <전체 경로>... */
function matchesRipgrep(args: readonly Token[], context: ReadContext): boolean {
  const flags = args.filter(isFlag)
  if (!flags.every(({ text, isQuoted }) => !isQuoted && (RG_SHORT_FLAGS.test(text) || RG_LONG_FLAGS.includes(text)))) return false
  const [pattern, ...paths] = args.filter((token) => !isFlag(token))
  return !!pattern?.text && paths.length > 0 && paths.length <= RG_MAX_PATHS && paths.every((path) => isReadable(path, context))
}

/** 읽기만 하는 명령 하나뿐이고 모양이 엄격하게 맞는지 */
export function isMacReadOnlyCommand(raw: unknown, context: ReadContext | null): boolean {
  if (typeof raw !== 'string' || raw.length > MAX_LENGTH || !context) return false
  // 풀어 쓴 한글은 합쳐서 본다. 합치면 > 와 붙임표가 ≯ 처럼 다른 글자가 되기도 하므로, 막는 글자는 합치기 전의 것도 본다
  const command = nameForm(raw, true)
  if (!ALLOWED_CHARS.test(command) || [raw, command].some((text) => FORBIDDEN_CHARS.test(text) || ALSO_FORBIDDEN.test(text))) return false
  if (!isMacFolder(context.root) || !isMacFolder(context.cwd) || !isInsideOnMac(context.root, context.cwd)) return false
  const [head, ...args] = tokenize(command) ?? []
  if (!head || head.isQuoted) return false
  if (head.text === 'pwd') return args.length === 0
  if (head.text === 'rg') return !context.hasRipgrepConfig && matchesRipgrep(args, context)
  return Object.hasOwn(SPECS, head.text) && matchesSpec(SPECS[head.text], args, context)
}
