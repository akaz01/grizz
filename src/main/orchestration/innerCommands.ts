// 글 하나로 넘겨 다른 셸이 돌리는 명령들: git의 별명과 rebase -x, npx -c, GIT_EDITOR=…, 편집기와 sqlite3의 표준 입력.
import { gitParts } from './commandWords'
import { RUNNING_CONFIG } from './settingsPlaces'

/** 값이 명령인 환경 변수 */
const COMMAND_VARIABLE = /^(?:GIT_(?:EDITOR|SEQUENCE_EDITOR|PAGER|SSH|SSH_COMMAND|ASKPASS|EXTERNAL_DIFF|PROXY_COMMAND)|EDITOR|VISUAL|PAGER|MANPAGER|SSH_ASKPASS|BROWSER|LESSOPEN|LESSCLOSE)=([\s\S]*)$/
/** git 설정을 넘기는 환경 변수. 끄는 값은 괜찮다 */
const CONFIG_VARIABLE = /^GIT_CONFIG_\w+=(?!(?:\/dev\/null|[01])?$)/
/** 아무것도 하지 않거나 보여 주기만 하는 값 */
const QUIET_VALUE = /^(?:|cat|less|true|false|:|\/dev\/null)$/

/** 이름=값 으로 넘기는 명령. 무엇을 돌릴지 알 수 없으면 null */
export function variableCommands(words: readonly string[]): (string | null)[] {
  return words.flatMap((word) => (CONFIG_VARIABLE.test(word) ? [null] : (COMMAND_VARIABLE.exec(word)?.slice(1) ?? [])))
}

/** -x 값, --exec 값, --exec=값, -x값 */
function valuesOf(args: readonly string[], short: string, long: RegExp): string[] {
  return args.flatMap((arg, index) => {
    if (arg === short || long.test(arg)) return [args[index + 1] ?? '']
    if (arg.startsWith('--')) return long.test(arg.split('=', 1)[0]) ? [arg.slice(arg.indexOf('=') + 1)] : []
    return short && arg.startsWith(short) ? [arg.slice(short.length)] : []
  })
}

function configCommands(own: readonly string[]): (string | null)[] {
  return own.flatMap((arg, index) => {
    if (arg.startsWith('--config-env')) return [null]
    if (own[index - 1] !== '-c') return []
    const at = arg.indexOf('=')
    const [key, value] = at < 0 ? [arg, 'true'] : [arg.slice(0, at), arg.slice(at + 1).trim()]
    if (/^alias\./i.test(key)) return [value.startsWith('!') ? value.slice(1) : `git ${value}`]
    return RUNNING_CONFIG.test(key) && !QUIET_VALUE.test(value) ? [null] : []
  })
}

function gitCommands(args: readonly string[]): (string | null)[] {
  const { sub, rest } = gitParts(args)
  const own = configCommands(args.slice(0, args.length - rest.length))
  switch (sub) {
    case 'rebase':
      return [...own, ...valuesOf(rest, '-x', /^--exec$/)]
    case 'difftool':
      return [...own, ...valuesOf(rest, '-x', /^--extcmd$/)]
    case 'filter-branch':
      return [...own, ...valuesOf(rest, '', /^--[a-z]+-filter$/)]
    case 'bisect':
      return rest[0] === 'run' ? [...own, rest.slice(1).join(' ')] : own
    case 'submodule': {
      const at = rest.indexOf('foreach')
      return at < 0 ? own : [...own, rest.slice(at + 1).filter((arg) => !/^--(?:recursive|quiet)$/.test(arg)).join(' ')]
    }
    default:
      return own
  }
}

/** npx -c '…', npm exec -c '…'. (npx eslint -c 설정 은 그 도구의 옵션이다) */
function packagerCommands(name: string, args: readonly string[]): string[] {
  const isNpx = name === 'npx' || name === 'bunx'
  if (!isNpx && !args.some((arg) => /^(?:exec|x|dlx)$/.test(arg))) return []
  const end = args.findIndex((arg, index) => arg === '--' || (isNpx && !arg.startsWith('-') && !/^(?:-p|--package|-c|--call)$/.test(args[index - 1] ?? '')))
  return valuesOf(end < 0 ? args : args.slice(0, end), '-c', /^--(?:call|shell-mode)$/)
}

/** 그 명령이 글로 받아 돌리는 명령들. 무엇을 돌릴지 알 수 없으면 null */
export function innerCommands(name: string, args: readonly string[]): (string | null)[] {
  if (name === 'git') return gitCommands(args)
  return /^(?:npx|bunx|npm|pnpm|yarn)$/.test(name) ? packagerCommands(name, args) : []
}

/** 안에서 파일을 쓰고 셸을 부를 수 있는 편집기 */
const EDITORS: ReadonlySet<string> = new Set('ed red ex vi vim nvim view emacs'.split(' '))
/** 화면에 보여 주기만 하는 sqlite3의 점 명령. 나머지(.shell .output .read …)는 셸을 부르거나 파일을 쓴다 */
const SQLITE_HIDDEN = /^\s*\.(?!(?:tables?|schema|fullschema|headers?|mode|width|index(?:es)?|indices|databases|quit|exit|separator|nullvalue|timer|echo|print|dump|help|stats|show|changes|bail|explain|eqp|parameter|import|open|timeout)\b)[A-Za-z]|^\s*\.import\b.*\||\b(?:writefile|readfile|edit|load_extension)\s*\(/im

/** 표준 입력이나 인자의 글로 셸을 부르거나 파일을 쓸 수 있는지 */
export function hidesCommands(name: string, args: readonly string[], input: string | null): boolean {
  if (EDITORS.has(name)) return true
  if (name === 'sqlite3') return [...args, input ?? ''].some((text) => SQLITE_HIDDEN.test(text))
  if (name !== 'make' && name !== 'gmake') return false
  return args.some((arg, index) => /^--eval|^-E|^(?:-f|--(?:make)?file=)(?:-|\/dev\/stdin)$/.test(arg) || (/^(?:-f|--(?:make)?file)$/.test(args[index - 1] ?? '') && /^(?:-|\/dev\/stdin)$/.test(arg)))
}

/** sqlite3의 점 명령과 attach에 적힌 파일 */
export const sqlitePlaces = (input: string): string => (input.match(/^\s*\..*$|\battach\b.*$/gim) ?? []).join('\n')
