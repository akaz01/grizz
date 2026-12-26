// 적힌 파일을 읽기만 하는 명령인지. 모르면 고친다고 본다.
import { gitParts } from './commandWords'

const ONLY_READ: ReadonlySet<string> = new Set(
  'cat head tail grep egrep fgrep rg ag ls wc jq diff cmp file stat du test [ [[ cut nl bat column strings hexdump pwd echo printf print true false : which cksum shasum md5 md5sum sha256sum basename dirname realpath readlink cd for foreach select case'.split(' ')
)
const GIT_READS: ReadonlySet<string> = new Set(['status', 'diff', 'log', 'show', 'add', 'commit', 'ls-files', 'ls-tree', 'grep', 'blame', 'rev-parse', 'rev-list', 'check-ignore', 'shortlog', 'describe', 'push', 'fetch', 'branch', 'tag'])
/** 줄을 골라 보여 주기만 하는 sed 글: 1,20p  /a/p  /a/,/b/p */
const SED_PRINTS = /^(?:[\d,$;p\s]+|\/[^/]*\/(?:,(?:\/[^/]*\/|\d+|\$))?p|\d+,\/[^/]*\/p)$/

function gitReads(args: readonly string[]): boolean {
  const { sub, rest } = gitParts(args)
  if (args.some((arg) => arg.startsWith('--output'))) return false
  // 파일은 두고 커밋할 목록만 바꾼다
  if (sub === 'rm') return rest.includes('--cached')
  if (sub === 'restore') return rest.some((arg) => /^(?:--staged|-S)$/.test(arg)) && !rest.some((arg) => /^(?:--worktree|-W)$/.test(arg))
  return GIT_READS.has(sub)
}

/** 한 줄 바꾸기. 끝에 w 나 e 가 붙으면 파일에 쓰거나 명령을 돌린다 */
const SED_SWAPS = /^s([/|#,@])(?:(?!\1)[^\n])*\1(?:(?!\1)[^\n])*\1[gpI\d]*$/

function sedReads(args: readonly string[]): boolean {
  if (args.some((arg) => arg.startsWith('-') && !/^-[nE]+$|^-e$/.test(arg))) return false
  const given = args.filter((_arg, index) => args[index - 1] === '-e')
  const scripts = given.length > 0 ? given : args.filter((arg) => !arg.startsWith('-')).slice(0, 1)
  return scripts.length > 0 && scripts.every((script) => SED_PRINTS.test(script) || SED_SWAPS.test(script))
}

export function onlyReads(name: string, args: readonly string[]): boolean {
  if (ONLY_READ.has(name)) return true
  // 홀로 선 - 는 표준 입력이라는 자리다: uniq - 쓸파일
  const plain = args.filter((arg) => arg === '-' || !arg.startsWith('-'))
  const has = (shape: RegExp): boolean => args.some((arg) => shape.test(arg))
  switch (name) {
    case 'git':
      return gitReads(args)
    case 'sed':
      return sedReads(args)
    case 'awk':
    case 'gawk':
      return !has(/[>|]|system|getline/) && !has(/^-(?:i|f|o)/)
    case 'less':
    case 'more':
      return !has(/^-[A-Za-z]*[oO]|^--log-file|^--LOG-FILE|^\+/)
    case 'sort':
    case 'tree':
      // --out= 처럼 줄여 적어도 듣는다
      return !has(/^-[A-Za-z]*o|^--o/)
    case 'yq':
      return !has(/^-[A-Za-z]*i|^--inplace/)
    case 'uniq':
    case 'xxd':
      return plain.length < 2 && !has(/^-r/)
    case 'fd':
      return !has(/^-[A-Za-z]*[xX]|^--exec/)
    case 'find':
      return !has(/^-(?:delete|exec|execdir|ok|okdir|fprint.*|fls)$/)
    default:
      // python3 -m json.tool 읽을파일 [쓸파일]
      return /^python[\d.]*$/.test(name) && args[0] === '-m' && args[1] === 'json.tool' && plain.length <= 2
  }
}

/** 받은 이름의 파일을 열지 않는 명령 (링크를 따라가지 않는다) */
const NAMES_ONLY: ReadonlySet<string> = new Set('rm rmdir ls echo printf print basename dirname readlink realpath mv test [ du'.split(' '))
export const usesOnlyNames = (name: string): boolean => NAMES_ONLY.has(name)
