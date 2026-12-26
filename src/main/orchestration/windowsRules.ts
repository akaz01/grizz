// PowerShell의 명령(cmdlet)과 cmd의 내장 명령이 받을 수 있는 인자. (programRules.ts가 모은다)
import type { ShellWord } from '../../shared/shellWords'
import { addressName, list, nothing, textsOf, type ProgramRule } from './optionSpec'

// ---------- PowerShell ----------

/** 별칭까지. 값은 정식 이름. (curl·wget은 7에서 진짜 프로그램이라 넣지 않는다) */
const CMDLET_NAMES: Readonly<Record<string, string>> = {
  'get-content': 'gc cat type',
  'get-childitem': 'gci ls dir',
  'get-item': 'gi',
  'set-content': '',
  'add-content': 'ac',
  'clear-content': 'clc',
  'new-item': 'ni',
  mkdir: 'md',
  'remove-item': 'ri rm rmdir rd del erase',
  'copy-item': 'copy cp cpi',
  'move-item': 'move mv mi',
  'rename-item': 'ren rni',
  'test-path': '',
  'resolve-path': 'rvpa',
  'split-path': '',
  'join-path': '',
  'out-file': '',
  'tee-object': 'tee',
  'select-string': 'sls',
  'get-filehash': '',
  'import-csv': 'ipcsv',
  'export-csv': 'epcsv',
  'compress-archive': '',
  'invoke-webrequest': 'iwr',
  'invoke-restmethod': 'irm',
  'write-output': 'echo write',
  'write-host': '',
  'start-sleep': 'sleep',
  'get-date': '',
  'get-location': 'gl pwd',
  'get-command': 'gcm',
  'select-object': 'select',
  'sort-object': 'sort',
  'where-object': 'where ?',
  'measure-object': 'measure',
  'compare-object': 'compare diff',
  'format-table': 'ft',
  'format-list': 'fl',
  'out-string': '',
  'out-null': '',
  'clear-host': 'cls clear',
  'convertfrom-json': '',
  'convertto-json': ''
}
const CMDLET_OF = new Map(Object.entries(CMDLET_NAMES).flatMap(([name, aliases]) => [name, ...list(aliases)].map((alias): [string, string] => [alias, name])))

/** PowerShell 명령의 정식 이름 (아니면 undefined). where.exe 처럼 확장자를 적으면 진짜 프로그램이다 */
export const cmdletOf = (name: string): string | undefined => CMDLET_OF.get(name.toLowerCase())

/** 값을 받지 않는 인자 */
const SWITCHES = list(`recurse force name file directory raw simplematch casesensitive allmatches notmatch append nonewline passthru unique descending line word character autosize wrap
  usebasicparsing leaf parent resolve ashashtable compress quiet list notypeinformation update hidden stable noclobber`)
/** 값이 경로일 수 있는 인자 */
const VALUES = list(`path literalpath destination destinationpath filter include exclude newname outfile filepath childpath encoding depth tail totalcount readcount first last skip property
  itemtype type erroraction ea uri method contenttype algorithm width context delimiter seconds milliseconds format timeoutsec maximumredirection expandproperty groupby like eq match in`)
/** 값이 글인 인자 */
const TEXTS = list('value pattern body headers useragent foregroundcolor backgroundcolor separator')
/** 흔히 줄여 쓰는 것. 다른 줄임은 뜻이 여럿일 수 있어 묻는다 */
const SHORT: Readonly<Record<string, string>> = { r: 'recurse', rec: 'recurse', recu: 'recurse', fo: 'force', f: 'force', s: 'recurse' }

interface CmdletArgs {
  given: ReadonlyMap<string, string | null>
  /** 이름 없이 적은 것 */
  names: readonly string[]
  /** 경로로 확인할 인자 값 */
  checked: readonly string[]
}

/** 따옴표로 감싼 '-value' 는 인자 이름이 아니라 글이다. 모르는 이름이 있으면 null */
function readCmdlet(args: readonly ShellWord[]): CmdletArgs | null {
  const given = new Map<string, string | null>()
  const names: string[] = []
  const checked: string[] = []
  // 쉼표로 이은 목록(a, b)은 한 값이다: 어느 것이 경로이고 글인지 순서로 알 수 없다
  if (args.some(({ text }) => /^,|,$/.test(text))) return null
  for (let at = 0; at < args.length; at++) {
    const { text, isQuoted } = args[at]
    const found = /^-([A-Za-z]\w*)(?::(.*))?$/s.exec(text)
    if (!found || (isQuoted && found[2] === undefined)) {
      // -으로 시작하는데 이름의 모양이 아니면 어떻게 읽힐지 모른다 (수는 괜찮다)
      if (!isQuoted && /^-(?![0-9]+$)./.test(text)) return null
      names.push(text)
      continue
    }
    const name = SHORT[found[1].toLowerCase()] ?? found[1].toLowerCase()
    if (SWITCHES.includes(name) && found[2] === undefined) given.set(name, null)
    else if (VALUES.includes(name) || TEXTS.includes(name)) {
      const value = found[2] ?? args[++at]?.text
      if (value === undefined || given.has(name)) return null
      given.set(name, value)
      // 7은 -Filter의 ..\ 도 따라간다
      if (name === 'filter' && /[\\/]|\.\./.test(value)) return null
      if (VALUES.includes(name)) checked.push(value)
    } else return null
  }
  return { given, names, checked }
}

/** textAt: 이 순서의 이름 없는 값은 글이다 (Set-Content 경로 글). 앞의 경로를 이름으로 적었으면 하나 당겨진다 */
const cmdlet =
  ({ isDeep = false, textAt, isAlwaysDeep = false }: { isDeep?: boolean; textAt?: number; isAlwaysDeep?: boolean } = {}): ProgramRule =>
  (args) => {
    const read = readCmdlet(args)
    if (!read) return null
    const hasPath = read.given.has('path') || read.given.has('literalpath') || read.given.has('filepath')
    const hasText = read.given.has('value') || read.given.has('pattern')
    const skipped = textAt === undefined || hasText ? -1 : hasPath ? 0 : textAt
    const words = [...read.checked, ...read.names.filter((_name, index) => index !== skipped)]
    const folders = [read.given.get('path'), read.given.get('literalpath'), ...read.names].filter((name) => typeof name === 'string')
    const goesDeep = isAlwaysDeep || (isDeep && (read.given.has('recurse') || read.given.has('depth')))
    return { words, ...(goesDeep ? { deep: folders.length > 0 ? folders : ['.'] } : {}) }
  }

/** 베끼거나 옮기는 것: 받는 곳은 -Destination이거나 원래 있던 것 다음의 이름이다 */
const copier =
  (rule: ProgramRule): ProgramRule =>
  (args, place) => {
    const use = rule(args, place)
    const read = use && readCmdlet(args)
    if (!read) return null
    const given = read.given.get('path') ?? read.given.get('literalpath')
    const [first, second] = given === undefined || given === null ? read.names : [given, read.names[0]]
    return { ...use, copies: { sources: (first ?? '').split(',').filter(Boolean), target: read.given.get('destination') ?? second ?? '.' } }
  }

/** 링크를 만들지 않는 New-Item. 종류는 줄여 쓸 수 있으므로(j = junction) 온전한 이름만 받는다 */
const newItem: ProgramRule = (args) => {
  const read = readCmdlet(args)
  if (!read || ![...read.given.keys()].every((name) => list('path name itemtype type force value').includes(name))) return null
  const kinds = [read.given.get('itemtype'), read.given.get('type')].filter((kind) => kind !== undefined)
  if (!kinds.every((kind) => /^(?:file|directory)$/i.test(kind ?? ''))) return null
  // -Name은 -Path에서 본 이름이라 위로 갈 수 있다. (둘째 이름도 -Name이 될 수 있다)
  if (![read.given.get('name') ?? '', ...read.names.slice(1)].every((name) => /^[^\\/:*?]*$/.test(name) && !/^\.+$/.test(name))) return null
  return { words: [...read.checked, ...read.names] }
}

/** 찾을 글은 첫 이름 없는 값이거나 -Pattern */
const selectString: ProgramRule = cmdlet({ textAt: 0 })
const selectStringSafe: ProgramRule = (args, place) => {
  const read = readCmdlet(args)
  // -Path를 적으면 이름 없는 첫 값이 찾을 글이다
  if (!read) return null
  if (read.given.has('path') && !read.given.has('pattern')) return { words: [...read.checked, ...read.names.slice(1)] }
  return selectString(args, place)
}

/** 웹 요청: 주소와, 저장할 곳. 주소가 파일이면 묻는다 */
const webRequest: ProgramRule = (args) => {
  const read = readCmdlet(args)
  if (!read) return null
  const uris = [read.given.get('uri'), ...read.names].filter((uri) => typeof uri === 'string')
  if (!uris.every((uri) => /^(?:https?:\/\/)?[A-Za-z0-9][\w.-]*(?::[0-9]+)?(?:[/?]\S*)?$/i.test(uri))) return null
  // 저장할 곳이 폴더면 주소의 끝 이름으로 저장한다 (PowerShell 7)
  const folder = read.given.get('outfile')
  return { words: [...read.checked.filter((value) => value !== read.given.get('uri')), ...(folder ? uris.map((uri) => `${folder}/${addressName(uri)}`) : [])] }
}

const CMDLET_RULES: Readonly<Record<string, ProgramRule>> = {
  'get-childitem': cmdlet({ isDeep: true }),
  'copy-item': copier(cmdlet({ isDeep: true })),
  // 링크가 든 폴더를 옮기면 새 자리의 링크를 지금은 볼 수 없다
  'move-item': copier(cmdlet({ isAlwaysDeep: true })),
  'rename-item': cmdlet({ isAlwaysDeep: true }),
  'compress-archive': cmdlet({ isAlwaysDeep: true }),
  'set-content': cmdlet({ textAt: 1 }),
  'add-content': cmdlet({ textAt: 1 }),
  'new-item': newItem,
  mkdir: newItem,
  'select-string': selectStringSafe,
  'invoke-webrequest': webRequest,
  'invoke-restmethod': webRequest,
  ...Object.fromEntries(list('write-output write-host start-sleep get-date get-location get-command where-object clear-host out-null format-table format-list').map((name) => [name, nothing]))
}
const PLAIN_CMDLET = cmdlet()
export const cmdletRule = (name: string): ProgramRule => CMDLET_RULES[name] ?? PLAIN_CMDLET

/** 앞 명령의 결과를 경로로 받는 것들: 앞이 프로젝트 안의 파일 목록일 때만 받는다 */
const TAKES_PATHS = list(`get-content get-childitem get-item remove-item copy-item move-item rename-item clear-content new-item mkdir test-path resolve-path split-path join-path
  get-filehash import-csv compress-archive invoke-webrequest invoke-restmethod`)
/** 결과에 아무 속성이나 담을 수 있는 것: 뒤의 명령이 Path 속성을 경로로 쓴다 */
const MAKES_OBJECTS = list('get-command convertfrom-json import-csv invoke-restmethod invoke-webrequest')
const LISTS_FILES = list('get-childitem get-item')

/** 받은 것을 경로로 쓰는 명령인지 */
export function takesPaths(name: string, before: readonly (readonly ShellWord[])[]): boolean {
  const taker = cmdletOf(name) ?? ''
  // Select-String은 글을 받으면 글에서, 파일 목록을 받으면 그 파일들의 속에서 찾는다
  return TAKES_PATHS.includes(taker) || (taker === 'select-string' && LISTS_FILES.includes(cmdletOf(before[0]?.[0]?.text ?? '') ?? ''))
}

/** 파이프로 이어진 앞 명령들의 결과를 받아도 되는지 */
export function canTakePiped(name: string, before: readonly (readonly ShellWord[])[]): boolean {
  const taker = cmdletOf(name)
  if (!taker) return true
  const makers = before.map((words) => cmdletOf(words[0]?.text ?? '') ?? '')
  if (makers.some((maker) => MAKES_OBJECTS.includes(maker))) return !TAKES_PATHS.includes(taker) && !list('set-content add-content out-file export-csv tee-object select-string').includes(taker)
  // 파일 목록을 받으면 그 파일들에 쓴다
  if (list('set-content add-content').includes(taker) && makers.some((maker) => LISTS_FILES.includes(maker))) return false
  if (!TAKES_PATHS.includes(taker)) return true
  return before.every((words, index) => {
    if (index === 0) return LISTS_FILES.includes(makers[0]) && !words.some(({ text }) => /^-n/i.test(text))
    // 속성을 뽑아내면(-ExpandProperty Target) 링크가 가리키는 곳이 될 수 있다
    const isPassing = makers[index] === 'where-object' || makers[index] === 'sort-object' || (makers[index] === 'select-object' && words.some(({ text }) => /^-(?:first|last|skip)$/i.test(text)))
    return isPassing && !words.some(({ text }) => /^-(?:e|p)/i.test(text) && !/^-eq$/i.test(text))
  })
}

// ---------- cmd ----------

/** 붙여 적은 것까지: /b/s */
const CMD_SWITCH = /^(?:\/[-A-Za-z0-9:]*)+$/
const builtin =
  (isDeep: (switches: string) => boolean = () => false): ProgramRule =>
  (args) => {
    const texts = textsOf(args)
    // /Users 처럼 긴 것은 옵션이 아니라 드라이브 맨 위의 폴더일 수 있다
    const isSwitch = (text: string): boolean => CMD_SWITCH.test(text) && !/\/[A-Za-z]{3}/.test(text)
    const words = texts.filter((text) => !isSwitch(text))
    const switches = texts.filter(isSwitch).join('').toLowerCase()
    return { words, ...(isDeep(switches) ? { deep: words.length > 0 ? words : ['.'] } : {}) }
  }
const hasSubfolders = (switches: string): boolean => switches.includes('/s')

/** 맨 뒤가 받는 곳이고, 하나만 적으면 지금 폴더다 */
const cmdCopier =
  (rule: ProgramRule): ProgramRule =>
  (args, place) => {
    const use = rule(args, place)
    if (!use) return null
    const names = use.words.flatMap((word) => word.split(/[,;=]/)).filter(Boolean)
    return { ...use, copies: names.length > 1 ? { sources: names.slice(0, -1), target: names[names.length - 1] } : { sources: names, target: '.' } }
  }
/** 여러 파일을 + 로 이어 붙인다 (a+b, a + b). 받는 곳을 적지 않으면 지금 폴더의 첫 파일 이름에 쓴다 */
const copy: ProgramRule = (args, place) => {
  const use = builtin()(args, place)
  if (!use) return null
  const groups = use.words
    .join('\0')
    .replace(/\0*\+[\0+]*/g, '+')
    .split('\0')
    .map((group) => group.split(/[+,;=]/).filter(Boolean))
  const sources = (groups.length > 1 ? groups.slice(0, -1) : groups).flat()
  return { words: use.words.flatMap((word) => word.split('+')), copies: { sources, target: groups.length > 1 ? groups[groups.length - 1].join('+') || '.' : '.' } }
}
/** Windows의 find는 파일 속을 찾는다. PATH에서 Git의 find가 먼저면 -delete 로 지운다 */
const findText: ProgramRule = (args, place) => (args.some(({ text }) => text.startsWith('-')) ? null : builtin()(args, place))
/** /g:파일 /f:파일 /d:폴더 는 경로를 받는다. /c:"찾을 글"은 글이다 */
const findstr: ProgramRule = (args) => {
  const texts = textsOf(args)
  // 묶어 적은 것(/sn)은 하나씩 본다. 모르는 것은 묻는다
  const switches = texts.filter((text) => text.startsWith('/') && !/^\/c:/i.test(text)).flatMap((text) => text.slice(1).split('/'))
  if (!switches.every((name) => /^(?:[belrsinxvmop]|offline)$/i.test(name))) return null
  const hasText = texts.some((text) => /^\/c:/i.test(text))
  const words = texts.filter((text) => !text.startsWith('/'))
  return { words: hasText ? words : words.slice(1), ...(switches.some((name) => /^s$/i.test(name)) ? { deep: ['.'] } : {}) }
}
/** 이름이 어디 있는지만. 폴더:무늬 로 적으면 그 폴더의 이름을 늘어놓는다 */
export const whereIs: ProgramRule = (args) => (args.every(({ text }) => /^[\w.-]+$/.test(text) && !/^\.+$/.test(text)) ? { words: [] } : null)

/** 날짜와 시각은 보여 주기만 (/t). 값을 적으면 컴퓨터의 시계를 바꾼다 */
const clock: ProgramRule = (args) => (args.length === 1 && /^\/t$/i.test(args[0].text) ? { words: [] } : null)

export const CMD_RULES: Readonly<Record<string, ProgramRule>> = {
  ...Object.fromEntries(list('rd rmdir md mkdir type more').map((name) => [name, builtin()])),
  ...Object.fromEntries(list('del erase dir').map((name) => [name, builtin(hasSubfolders)])),
  where: whereIs,
  // 링크가 든 폴더의 이름을 바꾸면 새 이름으로는 링크를 볼 수 없다
  ...Object.fromEntries(list('ren rename').map((name) => [name, builtin(() => true)])),
  move: cmdCopier(builtin(() => true)),
  tree: builtin(() => true),
  sort: (args, place) => (args.some(({ text }) => /^\/[ot]/i.test(text)) ? null : builtin()(args, place)),
  copy,
  find: findText,
  findstr,
  date: clock,
  time: clock,
  ...Object.fromEntries(list('echo ver cls exit rem').map((name) => [name, nothing]))
}
/** 내장 명령은 이름에 바로 붙은 글도 인자로 읽는다: cd..\.. , del/q, type..\a.txt */
const CMD_BUILTINS = list('cd chdir pushd popd rd rmdir md mkdir ren rename type del erase dir move copy echo date time cls exit rem ver set start call if for assoc ftype mklink path prompt title verify vol color')
export function hasAttachedText(name: string): boolean {
  const found = /^([A-Za-z]+)[^A-Za-z0-9_-]/.exec(name)
  return found !== null && CMD_BUILTINS.includes(found[1].toLowerCase())
}
