// agy(Gemini) 지휘자의 "모두 자동 수락"에 쓰는 명령 규칙의 원문.
// agy의 규칙은 켤 때 정해지는 정규식(Go)이라 셸이 있는 폴더, 링크, 설치된 도구를 그때그때 볼 수 없다. 그래서 두 겹으로 적는다:
// - 허락(allow): 프로젝트 안의 일이라고 글자만으로 알 수 있는 모양에 줄 전체가 딱 맞을 때만. 나머지는 agy가 묻는다
// - 묻기(ask, 허락보다 먼저다): 밖을 가리키는 글자, 켤 때 찾은 밖으로 가는 링크의 이름. 사용자가 전에 agy에 넓게 허락해 둔 것도 다시 묻게 한다
//
// plainCommand.ts와 같은 약속을 지킨다: ASCII만, 앞뒤 보기·되부르기 없음, 작은따옴표 없음(\x27), 같은 글에 두 갈래가 맞지 않게.
import { OUTSIDE_COMMAND_BODY } from '../../shared/autoAccept'
import { GH, GIT_CHANGES, GIT_READS } from './gitRules'
import type { OptionSpec } from './optionSpec'
import { PACKAGE } from './packageRules'

const HANGUL = String.raw`\uAC00-\uD7A3`
const LETTER = `[A-Za-z0-9_${HANGUL}]`
const oneOf = (items: readonly string[]): string => `(?:${items.join('|')})`
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/-]/g, (char) => String.raw`\x${char.charCodeAt(0).toString(16).toUpperCase()}`)
/** 원문에 ASCII만 쓴다 */
const asciiOnly = (text: string): string => text.replace(/[^\x20-\x7E]/g, (char) => String.raw`\u${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`)
const literal = (text: string): string => asciiOnly(escapeRegExp(text))

/** 이름 하나. 점이 잇달아 오지 않으므로 .. 이 될 수 없고, 쌍점이 없으므로 드라이브나 HKCU: 가 될 수 없다 */
const NAME = `[.@]?${LETTER}+(?:(?:[.@+]|-+)${LETTER}+)*`
const RELATIVE = String.raw`(?:\.[/\x5C])?${NAME}(?:[/\x5C]${NAME})*/?`
/** 따옴표 안의 이름에는 빈칸도 온다. 빈칸 뒤에 새 경로(/etc, ..)가 시작될 수 없다 */
const SPACED = `${NAME}(?: ${NAME})*`
const SPACED_RELATIVE = String.raw`(?:\.[/\x5C])?${SPACED}(?:[/\x5C]${SPACED})*/?`
/** 글: 셸이 바꾸는 글자, 이스케이프, 명령을 잇는 글자가 없다 */
const MESSAGE = String.raw`"[ !#()*+,./0-9:;=?@A-Z\[\]_a-z{}~\x27${HANGUL}-]*"`
const ADDRESS = String.raw`https://${NAME}(?::[0-9]+)?(?:/${NAME})*/?`
const SCRIPT_NAME = `${NAME}(?::${NAME})*`
/** HEAD~1, main..dev, HEAD:refs/heads/work */
const REFERENCE = String.raw`${NAME}(?:[~^][0-9]*)+|${NAME}\.\.\.?${NAME}|${LETTER}{2,}:${NAME}(?:/${NAME})*`

export interface AgyProject {
  /** 프로젝트 폴더의 전체 경로 */
  path: string
  /** 켤 때 찾은, 밖을 가리키는 링크들 (프로젝트에서 본 상대 경로). 다 훑지 못했으면 null */
  links: readonly string[] | null
  /** 켤 때 비밀 파일이 있었는지 */
  hasSecrets: boolean
}

/** 전체 경로의 조각들. 드라이브만 있는 경로는 프로젝트로 보지 않는다 */
function partsOf(path: string): string[] | null {
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]+/)
  return /^[A-Za-z]:$/.test(parts[0]) && parts.length > 1 ? parts : null
}

function pathsIn(project: string): { bare: string; quoted: string } {
  const parts = partsOf(project)
  const bare = [RELATIVE, String.raw`\.`]
  const quoted = [SPACED_RELATIVE, String.raw`\.`]
  if (parts) {
    // Git Bash는 따옴표 밖의 역슬래시를 지우므로, 따옴표가 없으면 / 로 적은 것만
    if (/^[\w.:\\/\uAC00-\uD7A3-]+$/.test(project)) bare.push(`${parts.map(literal).join('/')}(?:/(?:${NAME}/)*(?:${NAME})?)?`)
    quoted.push(String.raw`${parts.map(literal).join(String.raw`[/\x5C]`)}(?:[/\x5C](?:${SPACED}[/\x5C])*(?:${SPACED})?)?`)
  }
  return { bare: oneOf(bare), quoted: `"${oneOf(quoted)}"` }
}

const FILE_COMMANDS: readonly string[] = [
  ...['rm', 'rmdir', 'del', 'mkdir', 'touch', 'mv', 'cp', 'move', 'copy', 'ren', 'cat', 'type', 'head', 'tail', 'wc', 'ls', 'dir', 'diff'],
  ...['Remove-Item', 'Move-Item', 'Copy-Item', 'Rename-Item', 'Get-Content', 'Get-ChildItem', 'Test-Path']
]
/** 파일 명령이 받을 옵션. 링크를 만들거나(-s) 파일 목록을 읽는(--files0-from) 것은 없다 */
const FILE_OPTION = '-(?:[rRfivpaAlhn1]+|Recurse|Force|Path|LiteralPath|Destination|Name|File|Directory|Raw)'
const PACKAGE_COMMANDS =
  '(?:test|t|start|build|lint|typecheck|install|i|ci|add|remove|uninstall|update|publish|version|ls|list|outdated|audit|pack|rebuild|view)'
/** 첫 이름에 따라 하는 일이 크게 달라지는 것과, 다른 곳의 저장소를 만드는 것은 뺀다 */
const GIT_LEFT_OUT: readonly string[] = ['bisect', 'submodule', 'clone', 'init', 'apply', 'am', 'archive', 'format-patch', 'commit']

/** 받을 옵션의 원문 (optionSpec.ts의 목록 그대로). 모르는 옵션은 맞지 않는다 */
function optionsOf(spec: OptionSpec, value: string): string {
  const longs = [...(spec.flags ?? []), ...(spec.optional ?? [])].map((name) => name.slice(2))
  const valued = [...(spec.paths ?? []), ...(spec.texts ?? [])]
  const letters = [...new Set(spec.letters ?? '')].filter((letter) => /[A-Za-z0-9]/.test(letter) && !valued.includes(`-${letter}`)).join('')
  return oneOf([
    ...(longs.length > 0 ? [`--${oneOf(longs)}`] : []),
    ...((spec.optional ?? []).length > 0 ? [`--${oneOf((spec.optional ?? []).map((name) => name.slice(2)))}=${value}`] : []),
    ...(letters ? [`-[${letters}]+`] : []),
    ...(valued.length > 0 ? [`${oneOf(valued)}(?:=| +)(?:${value}|${MESSAGE})`] : []),
    ...(spec.hasNumbers ? ['-[0-9]+'] : [])
  ])
}

/** 프로젝트 안의 일이라고 글자만으로 알 수 있는 줄 */
export function insideLine(project: string): string {
  const { bare, quoted } = pathsIn(project)
  const option = `--?[A-Za-z][A-Za-z0-9-]*(?:=(?:${bare}|${quoted}))?`
  const value = `(?:${bare}|${quoted})`
  const words = (options: string, ...more: readonly string[]): string => `(?: +(?:${[bare, quoted, options, '--', ...more].join('|')}))*`
  const gitSubs = Object.entries({ ...GIT_READS, ...GIT_CHANGES }).filter(([name]) => !GIT_LEFT_OUT.includes(name))
  const exe = String.raw`(?:\.(?:exe|cmd))?`
  const commands = [
    `${oneOf(FILE_COMMANDS)}${words(FILE_OPTION)}`,
    `New-Item(?: +(?:${value}|-Path +${value}|-ItemType +(?:Directory|File)|-Force))*`,
    `cd +(?:${bare}|${quoted})`,
    `echo(?: +(?:${MESSAGE}|${bare}))*`,
    `(?:npm|pnpm|yarn)${exe} +${PACKAGE_COMMANDS}${words(optionsOf(PACKAGE, value))}`,
    `npm${exe} +(?:run|run-script) +${SCRIPT_NAME}${words(optionsOf(PACKAGE, value))}(?: +-- +${value}${words(option)})?`,
    ...gitSubs.map(([name, spec]) => `git${exe} +${name}${words(optionsOf(spec, value), REFERENCE, ...(['push', 'pull', 'fetch', 'ls-remote'].includes(name) ? [ADDRESS] : []))}`),
    `git${exe} +remote(?: +-v|(?: +(?:add|set-url|get-url|remove|rename|show)(?: +(?:${NAME}|${ADDRESS}))+)?)`,
    `git${exe} +commit(?: +(?:-[aqn]+|--[a-z][a-z-]*))*(?: +-[aqn]*m +${MESSAGE})+`,
    // 스크립트 파일이 꼭 있어야 한다: 옵션이 먼저 오면 글을 코드로 실행할 수 있다
    `(?:node|python3?|py)${exe} +(?:${bare}|${quoted})${words(option)}`,
    `gh${exe} +(?:pr|issue|run|release|repo|workflow)${words(optionsOf(GH, value))}`
  ]
  const redirect = `(?: *(?:2>&1|>>? *(?:${bare}|${quoted})))*`
  const command = `(?:${commands.join('|')})${redirect}`
  return ` *${command}(?: *(?:&&|\\|\\||;) *${command})* *`
}

/** 앞뒤가 이름의 일부가 아닌 자리 */
const EDGE_BEFORE = String.raw`(?:^|[^A-Za-z0-9_.-])`
const EDGE_AFTER = String.raw`(?:$|[^A-Za-z0-9_.-])`

/** 프로젝트가 아닌 전체 경로. "~가 아닌"이 없어서 첫 글자부터 하나씩 갈라 적는다 */
function otherFolder(project: string): string {
  const parts = partsOf(project)
  if (!parts) return String.raw`(?:^|[^A-Za-z0-9])[A-Za-z]:(?:[/\x5C]|$)`
  const drive = parts[0][0]
  const units = [...parts.slice(1).join('/')].map((char) => (char === '/' ? String.raw`[/\x5C]+` : literal(char)))
  const differs = units.map((_unit, index) => {
    const char = parts.slice(1).join('/')[index]
    const other = char === '/' ? String.raw`[^/\x5C]` : `[^${literal(char)}${index === 0 ? String.raw`/\x5C` : ''}]`
    return `${units.slice(0, index).join('')}(?:${other}|$)`
  })
  return [
    `(?:^|[^A-Za-z0-9])[^${drive}0-9_:/. \\x22\\x27=,;()-]:(?:[/\\x5C]|$)`,
    String.raw`(?:^|[^A-Za-z0-9])${drive}:(?:[^/\x5C]|$|[/\x5C]+(?:${differs.join('|')}|${units.join('')}[A-Za-z0-9_.-]))`
  ].join('|')
}

/** npm은 긴 옵션을 줄여 써도 알아듣는다 */
const EVERYWHERE = String.raw`(?:npm|pnpm|yarn|bun)(?:\.cmd)?[ ](?:.*[ ])?(?:-+(?:no-)*(?:[a-z]*g[a-z]*|l(?:o|oc[a-z]*)?|scr[^ ]*|node-o[^ ]*|userc[^ ]*|c|call|prefix)(?:$|[ =])|(?:global|link|login|logout|adduser|config|set|dlx|create|exec|x)(?:$|[ ]))`
/** 다른 프로그램을 부르거나 다른 곳의 설정을 쓰는 git 인자 */
const GIT_RUNS = String.raw`git(?:\.exe)?[ ](?:.*[ ])?(?:--(?:e|ex|exe|exec|upl|rece|no-ind|open|op|ope|config|unsafe|templ|git-dir|work-tree|global|system)[^ ]*|-x[^ ]*|-c|config|foreach)(?:$|[ =])|git(?:\.exe)?[ ](?:.*[ ])?rebase[ ](?:.*[ ])?-[a-z]*x`
const RUNS_PACKAGE_TOOL = String.raw`node_modules[/\x5C]+(?:npm|pnpm|yarn|corepack)(?:$|[/\x5C])|cd[ ].*node_modules`
const MAKES_LINK = String.raw`(?:junction|symbolic-?link|hardlink|mklink)|cp[ ].*-[a-z]*s|(?:^|[ ;&|])ln[ ]`
/** 링크를 따라 속까지 들어가는 것 */
const GOES_DEEP = String.raw`git(?:\.exe)?[ ].*(?:add|stash|clean)|(?:cp|Copy-Item|copy|dir|ls|gci|Get-ChildItem|grep|rg|find|diff)[ ](?:.*[ ])?[-/][a-z-]*[rls]|cp[ ](?:.*[ ])?-[a-z-]*a|(?:mv|move|Move-Item|ren|Rename-Item)[ ]|[*?]`

/** 켤 때 찾은 링크의 이름이 든 줄 */
const namesLink = (links: readonly string[]): string[] => links.map((link) => `${EDGE_BEFORE}${literal(link.split(/[\\/]/).pop() ?? link)}${EDGE_AFTER}`)

const anywhere = (bodies: readonly string[]): string => `(?is).*(?:${bodies.join('|')}).*`

/** 모두 자동 수락에서도 묻는 줄 */
export const outsideLine = ({ path, links }: AgyProject): string =>
  anywhere([OUTSIDE_COMMAND_BODY, otherFolder(path), EVERYWHERE, GIT_RUNS, RUNS_PACKAGE_TOOL, MAKES_LINK, ...(links === null || links.length > 0 ? [GOES_DEEP] : []), ...namesLink(links ?? [])])

/** 폴더 전체를 찾거나 고친 내용을 보여 주어 비밀 파일의 속이 나올 수 있는 것 */
const SHOWS_FILES = String.raw`git(?:\.exe)?[ ](?:.*[ ])?(?:diff|show|grep)(?:$|[ ])|git(?:\.exe)?[ ](?:.*[ ])?log[ ](?:.*[ ])?(?:-p|-u|--patch|-U[0-9]+|--word-diff)|grep[ ](?:.*[ ])?-[a-z]*r|(?:^|[ ;&|])rg(?:\.exe)?[ ]|(?:^|[ ;&|])(?:cat|type|gc|Get-Content|head|tail|sed|sls|Select-String|[ef]?grep)[ ].*[*?]`

/** 자동 수락에서 켤 때 본 것 때문에 더 묻는 줄들 */
export function extraAutoLines({ links, hasSecrets }: AgyProject): string[] {
  const bodies = [...(hasSecrets ? [SHOWS_FILES] : []), ...(links === null || links.length > 0 ? [GOES_DEEP] : []), ...namesLink(links ?? [])]
  return bodies.length > 0 ? [anywhere(bodies)] : []
}
