// 글 하나로 넘겨 다른 셸이 돌리는 명령들: git의 별명과 rebase -x, npx -c, GIT_EDITOR=…, 편집기와 sqlite3의 표준 입력.
import { gitParts } from './commandWords'
import { RUNNING_CONFIG } from './settingsPlaces'

/** 값이 명령인 환경 변수 */
const COMMAND_VARIABLE = /^(?:GIT_(?:EDITOR|SEQUENCE_EDITOR|PAGER|SSH|SSH_COMMAND|ASKPASS|EXTERNAL_DIFF|PROXY_COMMAND)|EDITOR|VISUAL|PAGER|MANPAGER|SSH_ASKPASS|BROWSER|LESSOPEN|LESSCLOSE)=([\s\S]*)$/
/** git 설정을 넘기는 환경 변수. 끄는 값은 괜찮다 */
const CONFIG_VARIABLE = /^GIT_CONFIG_\w+=(?!(?:\/dev\/null|[01])?$)/
/** 아무것도 하지 않거나 보여 주기만 하는 값 */
const QUIET_VALUE = /^(?:|cat|less|true|false|:|never|user|\/dev\/null)$/
/** 값이 폴더나 파일이라 true 도 이름인 설정 */
const PATH_CONFIG = /(?:hookspath|templatedir|attributesfile|worktree|\.path)$/i

/** 이름=값 으로 넘기는 명령. 무엇을 돌릴지 알 수 없으면 null */
export function variableCommands(words: readonly string[]): (string | null)[] {
  return words.flatMap((word) => (CONFIG_VARIABLE.test(word) ? [null] : (COMMAND_VARIABLE.exec(word)?.slice(1) ?? [])))
}

/** -x 값, -ix 값, -x값, --exec 값, --exec=값. short의 첫 묶음은 붙여 쓴 값이다 */
function valuesOf(args: readonly string[], short: RegExp | null, long: RegExp): string[] {
  return args.flatMap((arg, index) => {
    if (arg.startsWith('--')) {
      if (!long.test(arg.split('=', 1)[0])) return []
      return [arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : (args[index + 1] ?? '')]
    }
    const value = short?.exec(arg)?.[1]
    return value === undefined ? [] : [value || (args[index + 1] ?? '')]
  })
}

/** 이름=값 으로 넘기는 git 설정이 돌리는 명령 */
function configCommand(text: string): (string | null)[] {
  const at = text.indexOf('=')
  const [key, value] = at < 0 ? [text, 'true'] : [text.slice(0, at), text.slice(at + 1).trim()]
  if (/^alias\./i.test(key)) return [value.startsWith('!') ? value.slice(1) : `git ${value}`]
  return RUNNING_CONFIG.test(key) && !(PATH_CONFIG.test(key) ? /^(?:|\/dev\/null)$/ : QUIET_VALUE).test(value) ? [null] : []
}

function configCommands(own: readonly string[]): (string | null)[] {
  return own.flatMap((arg, index) => (arg.startsWith('--config-env') ? [null] : own[index - 1] === '-c' ? configCommand(arg) : []))
}

/** 다른 컴퓨터와 주고받을 때 돌릴 프로그램. git은 줄여 쓴 옵션도 듣는다 */
const REMOTE_PROGRAM = /^--(?:ex(?:ec?)?|upl[a-z-]*|rece[a-z-]*)$/

function gitCommands(args: readonly string[]): (string | null)[] {
  const { sub, rest } = gitParts(args)
  // ext::명령 은 주소가 아니라 돌릴 명령이다
  const own = [...configCommands(args.slice(0, args.length - rest.length)), ...(rest.some((arg) => /^(?:[\w.-]+=)?ext::/.test(arg)) ? [null] : [])]
  switch (sub) {
    case 'rebase':
      return [...own, ...valuesOf(rest, /^-[ifkvqnm]*x([\s\S]*)$/, REMOTE_PROGRAM)]
    case 'difftool':
      return [...own, ...valuesOf(rest, /^-[dgy]*x([\s\S]*)$/, /^--ex[a-z]*$/)]
    case 'clone':
      return [...own, ...valuesOf(rest, /^-[lsnqv]*u([\s\S]*)$/, REMOTE_PROGRAM), ...valuesOf(rest, /^-[lsnqv]*c([\s\S]*)$/, /^--conf?i?g?$/).flatMap(configCommand)]
    case 'fetch':
    case 'pull':
    case 'push':
    case 'ls-remote':
    case 'archive':
    case 'fetch-pack':
    case 'send-pack':
      return [...own, ...valuesOf(rest, null, REMOTE_PROGRAM)]
    case 'grep':
      return [...own, ...rest.flatMap((arg) => /^(?:-[ivwnlLhHFGEPcopqazWrI]*O|--op[a-z-]*=)([\s\S]+)$/.exec(arg)?.slice(1) ?? [])]
    case 'filter-branch':
      return [...own, ...valuesOf(rest, null, /^--[a-z]+-filter$/)]
    case 'bisect':
      return rest[0] === 'run' ? [...own, rest.slice(1).join(' ')] : own
    case 'submodule': {
      const at = rest.indexOf('foreach')
      const after = rest.slice(at + 1)
      const from = after.findIndex((arg) => !arg.startsWith('-'))
      return at < 0 ? own : [...own, from < 0 ? '' : after.slice(from).join(' ')]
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
  return valuesOf(end < 0 ? args : args.slice(0, end), /^-c([\s\S]*)$/, /^--(?:call|shell-mode)$/)
}

/** 그 명령이 글로 받아 돌리는 명령들. 무엇을 돌릴지 알 수 없으면 null */
export function innerCommands(name: string, args: readonly string[]): (string | null)[] {
  if (name === 'git') return gitCommands(args)
  return /^(?:npx|bunx|npm|pnpm|yarn)$/.test(name) ? packagerCommands(name, args) : []
}

/** 안에서 파일을 쓰고 셸을 부를 수 있는 편집기 */
const EDITORS: ReadonlySet<string> = new Set('ed red ex vi vim nvim view emacs'.split(' '))
/** 셸을 부르지 않는 sqlite3의 점 명령. 나머지(.shell .read .excel …)는 묻는다 */
const SQLITE_PLAIN = /^\.(?:tables?|schema|fullschema|headers?|mode|width|index(?:es)?|indices|databases|quit|exit|separator|nullvalue|timer|echo|print|dump|help|stats|show|changes|bail|explain|eqp|parameter|import|open|timeout|backup|save|once|output|clone|log)(?![A-Za-z])/i
/** 파일을 적는 점 명령에서, 다른 명령을 부르거나(|, -e) 글자를 바꿔 적은 것(\174) */
const SQLITE_TRICK = /^\.(?:import|open|backup|save|once|output|clone|log)\b.*[|\\]|^\.(?:once|output)\s+["']?-/i
const SQLITE_FILES = /\b(?:writefile|readfile|load_extension)\b/i

const dotLines = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter((line) => /^\.[A-Za-z]/.test(line))

function sqliteHides(text: string): boolean {
  if (SQLITE_FILES.test(text) || dotLines(text).some((line) => !SQLITE_PLAIN.test(line) || SQLITE_TRICK.test(line))) return true
  // edit는 흔한 낱말이라 부를 때만: edit(  "edit"(  edit/**/(
  return [text, text.replace(/\/\*[\s\S]*?(?:\*\/|$)|--[^\n]*/g, '')].some((plain) => /\bedit["'`\]]?\s{0,100}\(/i.test(plain))
}

/** 표준 입력이나 인자의 글로 셸을 부르거나 파일을 쓸 수 있는지 */
export function hidesCommands(name: string, args: readonly string[], input: string | null): boolean {
  if (EDITORS.has(name)) return true
  if (name === 'sqlite3') return [...args, input ?? ''].some(sqliteHides)
  if (name !== 'make' && name !== 'gmake') return false
  return args.some((arg, index) => /^--eval|^-E|^(?:-f|--(?:make)?file=)(?:-|\/dev\/stdin)$/.test(arg) || (/^(?:-f|--(?:make)?file)$/.test(args[index - 1] ?? '') && /^(?:-|\/dev\/stdin)$/.test(arg)))
}

/** sqlite3의 글에서 파일이 적힐 수 있는 곳: 점 명령, 그리고 attach나 vacuum into가 있으면 글 전체 */
export const sqlitePlaces = (input: string): string => (/\battach\b|\bvacuum\b/i.test(input) ? input : dotLines(input).join('\n'))
