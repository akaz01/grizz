// agy(Gemini) 지휘자의 "모두 자동 수락"에 쓰는 명령 규칙의 원문.
// agy의 규칙은 켤 때 정해지는 정규식(Go)이라 셸이 있는 폴더, 링크, 설치된 도구를 그때그때 볼 수 없다. 그래서 두 겹으로 적는다:
// - 허락(allow): 프로젝트 안의 일이라고 글자만으로 알 수 있는 모양에 줄 전체가 딱 맞을 때만. 나머지는 agy가 묻는다
// - 묻기(ask, 허락보다 먼저다): 밖을 가리키는 글자, 켤 때 찾은 밖으로 가는 링크의 이름. 사용자가 전에 agy에 넓게 허락해 둔 것도 다시 묻게 한다
//
// plainCommand.ts와 같은 약속을 지킨다: ASCII만, 앞뒤 보기·되부르기 없음, 작은따옴표 없음(\x27), 같은 글에 두 갈래가 맞지 않게.
import { OUTSIDE_COMMAND_BODY } from '../../shared/autoAccept'
import { GH, GIT_CHANGES, GIT_READS } from './gitRules'
import type { OptionSpec } from './optionSpec'
import { packageSpec } from './packageRules'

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
  /** 켤 때 찾은, 아래 폴더의 설정 자리들 (guardedSettings.ts). 다 적지 못하면 null: 프로젝트 쓰기를 허락하지 않는다 */
  nested?: readonly string[] | null
  /** 켤 때 비밀 파일이 있었는지 */
  hasSecrets: boolean
  /** git 저장소가 프로젝트보다 위 폴더에서 시작하는지: git이 프로젝트 밖의 파일까지 다룬다 */
  isRepositoryAbove?: boolean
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

/** 여러 명령의 받을 옵션 이름을 모은 원문 (optionSpec.ts의 목록 그대로). 모르는 옵션은 맞지 않는다 */
function optionNames(specs: readonly OptionSpec[]): { plain: string; attached: string; texts: string } {
  const unique = (items: readonly string[]): string[] => [...new Set(items)].sort()
  const isLong = (name: string): boolean => name.startsWith('--')
  // 값이 경로인 옵션은 이름만 받는다: 뒤의 값은 다른 낱말과 똑같이 경로로 확인된다
  const names = unique(specs.flatMap(({ flags, optional, joinedTexts, paths }) => [...(flags ?? []), ...(optional ?? []), ...(joinedTexts ?? []), ...(paths ?? [])]))
  const texts = unique(specs.flatMap((spec) => spec.texts ?? []))
  const letters = unique(specs.flatMap(({ letters: given }) => [...(given ?? '')])).filter((letter) => /[A-Za-z0-9]/.test(letter))
  const longNames = `--${oneOf(names.filter(isLong).map((name) => name.slice(2)))}`
  return {
    plain: oneOf([longNames, ...(letters.length > 0 ? [`-[${letters.join('')}]+`] : []), ...names.filter((name) => !isLong(name)), ...(specs.some((spec) => spec.hasNumbers) ? ['-[0-9]+'] : [])]),
    attached: longNames,
    texts: oneOf(texts)
  }
}

/** 프로젝트 안의 일이라고 글자만으로 알 수 있는 줄. 같은 조각을 되풀이해 적지 않는다: agy가 켤 때마다 읽는다 */
export function insideLine(project: string): string {
  const { bare, quoted } = pathsIn(project)
  const value = `(?:${bare}|${quoted})`
  const exe = String.raw`(?:\.(?:exe|cmd))?`
  const gitSpecs = Object.entries({ ...GIT_READS, ...GIT_CHANGES }).filter(([name]) => !GIT_LEFT_OUT.includes(name))
  const gitOptions = optionNames(gitSpecs.map(([, spec]) => spec))
  const packageOptions = optionNames([packageSpec('npm')])
  const ghOptions = optionNames([GH])
  /** 옵션이거나 경로인 낱말들 */
  const words = ({ plain, attached, texts }: ReturnType<typeof optionNames>, ...more: readonly string[]): string =>
    `(?: +(?:(?:${attached}=)?${value}|${[plain, `${texts}(?:=| +)(?:${MESSAGE}|${LETTER}+)`, '--', ...more].join('|')}))*`
  const commands = [
    `cd +${value}`,
    `(?:${oneOf(FILE_COMMANDS)}|New-Item)(?: +(?:${value}|${FILE_OPTION}|-ItemType +(?:Directory|File)))*`,
    `echo(?: +(?:${MESSAGE}|${bare}))*`,
    `(?:(?:npm|pnpm|yarn)${exe} +${PACKAGE_COMMANDS}|npm${exe} +(?:run|run-script) +${SCRIPT_NAME})${words(packageOptions)}`,
    `git${exe} +(?:${gitSpecs.map(([name]) => name).join('|')}|remote(?: +(?:-v|add|set-url|get-url|remove|rename|show))?)${words(gitOptions, REFERENCE, ADDRESS)}`,
    `git${exe} +commit(?: +(?:-[aqn]+|--(?:all|amend|no-edit|quiet|signoff|allow-empty)))*(?: +-[aqn]*m +${MESSAGE})+`,
    // 스크립트 파일이 꼭 있어야 한다: 옵션이 먼저 오면 글을 코드로 실행할 수 있다. 뒤의 인자는 스크립트의 것이다
    `(?:node|python3?)${exe} +${value}(?: +(?:(?:--?[A-Za-z][A-Za-z0-9-]*=)?${value}|--?[A-Za-z][A-Za-z0-9-]*))*`,
    `gh${exe} +(?:pr|issue|run|release|repo|workflow)${words(ghOptions)}`
  ]
  const redirect = `(?: *(?:2>&1|>>? *${value}))*`
  return ` *(?:(?:${commands.join('|')})${redirect} *(?:(?:&&|\\|\\||;) *|$))+`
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
/** 어떤 이름이 나올지 모르는 압축을 풀거나, 환경 변수(토큰)를 보여 주는 gh */
const GH_RISKY = String.raw`gh(?:\.exe)?[ ](?:.*[ ])?(?:run[ ](?:.*[ ])?download(?:$|[ ])|(?:-q|--jq).*env)`
/** 저장소가 위에서 시작할 때: 파일을 바꾸거나 보여 주는 git */
const GIT_REACHES_UP = String.raw`git(?:\.exe)?[ ](?:.*[ ])?(?:${Object.keys(GIT_CHANGES).filter((name) => name !== 'log').join('|')}|grep|worktree|config|remote|log[ ](?:.*[ ])?(?:-p|-u|--patch(?:-with-stat)?|--cc|--binary|--unified[^ ]*|-U[0-9]*)|status[ ](?:.*[ ])?(?:-[a-z]*v[a-z]*|--verbose))(?:$|[ ])`
/** 따옴표 안에서 드라이브의 맨 위나, 이름이 비슷한 옆 폴더로 시작하는 경로 */
const ROOTED = String.raw`["\x27=]/[A-Za-z0-9_.]|["\x27][A-Za-z]:[^/\x5C ]`
/** 묻는 규칙이나 저절로 도는 명령을 정하는 설정(guardedSettings.ts). 글자만 보므로 읽는 줄도 묻는다 */
const PERMISSIONS = String.raw`\.(?:claude|codex|gemini|npmrc|mcp\.json)|(?:^|[^A-Za-z0-9])[._]agents?(?:$|[^A-Za-z0-9])|\.git[/\x5C]+(?:config|hooks|modules|worktrees|info|commondir|gitdir|rebase|sequencer)|(?:claude|codex|gemini|agents?|npmrc|mcp|git)~[0-9]`
/** git과 하위 명령 사이에는 옵션만 온다: 커밋 글이나 가지 이름에 든 말에 걸리지 않게 */
const GIT_COMMAND = String.raw`git(?:\.exe)?(?:[ ]+-[^ ]+(?:[ ]+[^- ][^ ]*)?)*[ ]+`
/** 저장소에 담지 않은 파일을 모두 치운다: 담지 않은 설정(.claude/settings.local.json 등)까지 */
const SWEEPS = String.raw`${GIT_COMMAND}(?:clean|stash[ ]+(?:(?:push|save)[ ]+(?:.*[ ])?|(?:-[^ ]+[ ]+)*)(?:-[a-z]*[ua][a-z]*|--include-untracked|--all))(?:$|[^A-Za-z0-9-])`
/** 메일로 된 패치와 패치 파일은 무엇을 고치는지 글자로 알 수 없다 */
const APPLIES_PATCH = String.raw`git(?:\.exe)?[ ](?:.*[ ])?(?:am|apply)(?:$|[ ])`
const RUNS_PACKAGE_TOOL = String.raw`node_modules[/\x5C]+(?:npm|pnpm|yarn|corepack|cross-env|\.bin)(?:$|[/\x5C])|cd[ ].*node_modules`
const MAKES_LINK = String.raw`(?:junction|symbolic-?link|hardlink|mklink)|cp[ ].*-[a-z]*s|(?:^|[ ;&|])ln[ ]`
/** 링크를 따라 속까지 들어가는 것 */
const GOES_DEEP = String.raw`${GIT_COMMAND}(?:add|stash|clean)(?:$|[^A-Za-z0-9-])|(?:cp|Copy-Item|copy|dir|ls|gci|Get-ChildItem|grep|rg|find|diff)[ ](?:.*[ ])?[-/][a-z-]*[rls]|cp[ ](?:.*[ ])?-[a-z-]*a|(?:mv|move|Move-Item|ren|Rename-Item)[ ]|[*?]`

/**
 * 켤 때 찾은 링크의 이름이 든 줄. Windows는 이름 끝의 점과 빈칸을 떼고 열므로 `out./a` 도 out이다 (진짜 agy가 묻지 않고 읽는 것을 확인, 2026-12-27).
 * 짧은 이름(LONGLI~1)은 ~ 를 보는 규칙이 묻는다
 */
const namesLink = (links: readonly string[]): string[] => links.map((link) => `${EDGE_BEFORE}${literal(link.split(/[\\/]/).pop() ?? link)}[. ]*${EDGE_AFTER}`)

const anywhere = (bodies: readonly string[]): string => `(?is).*(?:${bodies.join('|')}).*`

/** 모두 자동 수락에서도 묻는 줄 */
export const outsideLine = ({ path, links, isRepositoryAbove }: AgyProject): string =>
  anywhere([OUTSIDE_COMMAND_BODY, otherFolder(path), ROOTED, PERMISSIONS, SWEEPS, APPLIES_PATCH, ...(isRepositoryAbove ? [GIT_REACHES_UP] : []), EVERYWHERE, GIT_RUNS, GH_RISKY, RUNS_PACKAGE_TOOL, MAKES_LINK, ...(links === null || links.length > 0 ? [GOES_DEEP] : []), ...namesLink(links ?? [])])

/** 폴더 전체를 찾거나 고친 내용을 보여 주어 비밀 파일의 속이 나올 수 있는 것 */
const SHOWS_FILES = String.raw`git(?:\.exe)?[ ](?:.*[ ])?(?:diff|show|grep)(?:$|[ ])|git(?:\.exe)?[ ](?:.*[ ])?log[ ](?:.*[ ])?(?:-p|-u|--patch|-U[0-9]+|--word-diff)|grep[ ](?:.*[ ])?-[a-z]*r|(?:^|[ ;&|])rg(?:\.exe)?[ ]|(?:^|[ ;&|])(?:cat|type|gc|Get-Content|head|tail|sed|sls|Select-String|[ef]?grep)[ ].*[*?]`

/** 자동 수락에서 켤 때 본 것 때문에 더 묻는 줄들 */
export function extraAutoLines({ links, hasSecrets, isRepositoryAbove }: AgyProject): string[] {
  const bodies = [...(isRepositoryAbove ? [GIT_REACHES_UP] : []), ...(hasSecrets ? [SHOWS_FILES] : []), ...(links === null || links.length > 0 ? [GOES_DEEP] : []), ...namesLink(links ?? [])]
  return bodies.length > 0 ? [anywhere(bodies)] : []
}
