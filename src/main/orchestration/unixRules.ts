// Git Bash의 파일 도구와 curl이 받을 수 있는 인자. (programRules.ts가 모은다)
import type { ShellWord } from '../../shared/shellWords'
import { expandBraces } from './projectPlace'
import { addressName, everyWord, isOption, list, nothing, PLAIN_VARIABLE, readOptions, textsOf, withSpec, type OptionSpec, type ProgramRule } from './optionSpec'

// ---------- 찾기 ----------

const GREP: OptionSpec = {
  letters: 'abchHilLnoqrRsvwxEFGPzUZ',
  flags: list(`--ignore-case --line-number --count --files-with-matches --files-without-match --fixed-strings --extended-regexp --perl-regexp --basic-regexp --word-regexp
    --line-regexp --invert-match --only-matching --quiet --silent --no-messages --recursive --dereference-recursive --with-filename --no-filename --text --null`),
  optional: list('--color --colour --binary-files'),
  texts: list('-e -A -B -C -m --regexp --include --exclude --exclude-dir --context --after-context --before-context --max-count'),
  paths: list('-f --file --exclude-from'),
  hasNumbers: true,
  takesInput: true
}
const RIPGREP: OptionSpec = {
  letters: 'nilwcvFHNSsoxaqU0uhIpL',
  flags: list(`--hidden --no-heading --heading --files --no-ignore --line-number --no-line-number --column --follow --json --count --count-matches --stats --smart-case --ignore-case --case-sensitive
    --fixed-strings --files-with-matches --files-without-match --word-regexp --line-regexp --multiline --only-matching --no-filename --with-filename --invert-match --quiet --trim --vimgrep --no-messages`),
  texts: list('-e -g -t -T -A -B -C -m -M -r -d --glob --iglob --type --type-not --max-count --max-depth --max-columns --context --after-context --before-context --regexp --replace --sort --color --colors'),
  paths: list('-f --file --ignore-file')
}
const GIT_GREP: OptionSpec = {
  letters: 'nilwcvEFGPhHqIaWp',
  flags: list('--cached --untracked --line-number --column --count --files-with-matches --name-only --files-without-match --ignore-case --word-regexp --invert-match --heading --break --show-function --function-context --all-match --quiet --no-color --full-name'),
  optional: list('--color'),
  texts: list('-e -A -B -C -m --context --max-count --max-depth'),
  paths: list('-f'),
  hasNumbers: true
}
const SEARCH_SPECS = { grep: GREP, rg: RIPGREP, 'git grep': GIT_GREP } as const
export type SearchTool = keyof typeof SEARCH_SPECS

export interface SearchReading {
  /** 찾는 곳과, 경로를 받는 옵션의 값 */
  paths: readonly string[]
  /** 찾는 곳만 */
  targets: readonly string[]
  given: ReadonlySet<string>
  globs: readonly string[]
  /** 찾을 글들. 뒤집어 찾거나(-v) 파일에서 읽으면(-f) null */
  patterns: readonly string[] | null
}

/** 찾을 글은 경로가 아니므로 뺀다. 모르는 옵션이 있으면 null */
export function readSearch(tool: SearchTool, args: readonly ShellWord[]): SearchReading | null {
  const read = readOptions(args, SEARCH_SPECS[tool])
  if (!read) return null
  const { given, values } = read
  // rg --files 는 찾을 글 없이 이름만 늘어놓는다
  const hasPattern = ['-e', '--regexp', '-f', '--file', '--files'].some((name) => given.has(name))
  const targets = hasPattern ? read.names : read.names.slice(1)
  const globs = ['-g', '--glob', '--iglob', '--include'].flatMap((name) => values.get(name) ?? [])
  const isUnknown = ['-v', '--invert-match', '-f', '--file'].some((name) => given.has(name))
  const patterns = [...(values.get('-e') ?? []), ...(values.get('--regexp') ?? []), ...(hasPattern ? [] : read.names.slice(0, 1))]
  return { paths: [...read.checked, ...targets], targets, given, globs, patterns: isUnknown ? null : patterns }
}

const search =
  (tool: SearchTool, follows: readonly string[]): ProgramRule =>
  (args) => {
    const read = readSearch(tool, args)
    if (!read) return null
    const isDeep = follows.some((name) => read.given.has(name))
    return { words: read.paths, ...(isDeep ? { deep: read.targets.length > 0 ? read.targets : ['.'] } : {}) }
  }
const grep = search('grep', ['-R', '--dereference-recursive'])

const FIND_PLAIN = new Set(list('-print -print0 -delete -empty -prune -not ! -o -a -or -and -mount -xdev -depth -ls -readable -writable -executable'))
const FIND_TEXT = new Set(list('-type -name -iname -path -ipath -wholename -iwholename -regex -iregex -maxdepth -mindepth -size -mtime -mmin -atime -amin -ctime -cmin -perm -printf -regextype'))
const FIND_PATH = new Set(list('-newer -anewer -cnewer -samefile'))
/** 식에 적은 말을 모두 아는 것일 때만 (-exec 는 다른 프로그램을, -L 은 링크를 따라간다) */
const find: ProgramRule = (args) => {
  const texts = textsOf(args)
  const words: string[] = []
  for (let at = 0; at < texts.length; at++) {
    const word = texts[at]
    if (FIND_TEXT.has(word)) at++
    else if (FIND_PATH.has(word)) words.push(texts[++at] ?? '')
    else if (isOption(word) && !FIND_PLAIN.has(word)) return null
    else if (!FIND_PLAIN.has(word)) words.push(word)
  }
  return { words }
}

// ---------- sed: 스크립트는 파일을 읽고 쓰고(r, w) 명령을 실행할(e) 수 있다. 줄을 고르거나 글을 바꾸는 것만 ----------

const SED_ADDRESS = '(?:[0-9]+|\\$|/(?:\\\\.|[^/\\\\\\n])*/)'
const SED_STEP = new RegExp(
  `^(?:${SED_ADDRESS}(?:,(?:${SED_ADDRESS}|\\+[0-9]+))?)? *!?(?:[pdqD=]|s([^\\w\\s\\\\;])(?:\\\\.|(?!\\1)[^\\\\\\n])*\\1(?:\\\\.|(?!\\1)[^\\\\\\n])*\\1[gpIi0-9]*)$`
)
const isPlainSed = (script: string): boolean => SED_STEP.test(script.trim()) || script.split(/[;\n]/).every((step) => step.trim() === '' || SED_STEP.test(step.trim()))
const SED: OptionSpec = { letters: 'nErsu', flags: list('--quiet --silent --regexp-extended --separate --unbuffered'), optional: ['--in-place'], texts: ['-e', '--expression'] }
const sed: ProgramRule = (args) => {
  // -i 뒤에 붙은 글은 남겨 둘 원본의 확장자다
  const plain = args.filter(({ text }) => !/^-[nErsu]*i(?:\.\w+)?$/.test(text))
  const read = readOptions(plain, SED)
  if (!read) return null
  const scripts = ['-e', '--expression'].flatMap((name) => read.values.get(name) ?? [])
  const isGiven = scripts.length > 0
  if (![...scripts, ...(isGiven ? [] : read.names.slice(0, 1))].every(isPlainSed)) return null
  return { words: [...read.checked, ...(isGiven ? read.names : read.names.slice(1))] }
}

// ---------- 인터넷 ----------

const CURL: OptionSpec = {
  letters: 'sSfLkIviGgO#jl0Nh',
  flags: list('--silent --show-error --fail --fail-with-body --location --insecure --head --verbose --include --get --globoff --remote-name --compressed --http1.1 --http2 --no-buffer --create-dirs --progress-bar --version --help --ipv4 --ipv6'),
  paths: list('-o -T -F -c -b --output --output-dir --upload-file --form --cookie-jar --cookie --cacert --cert --key'),
  texts: list('-X -H -u -A -e -m -w -d --request --header --user --user-agent --referer --max-time --connect-timeout --retry --retry-delay --write-out --data --data-raw --data-binary --data-urlencode --json --url-query --range')
}
/** @로 시작하면 그 파일의 속을 보낸다 */
const CURL_FILES = list('-H -w -d --header --write-out --data --data-binary --json')
/** 이름@파일 꼴로도 파일을 보낸다 */
const CURL_NAMED_FILES = list('--data-urlencode --url-query')
const CURL_ADDRESS = /^(?:https?:\/\/)?(?:[A-Za-z0-9][\w.-]*|\[[0-9a-f:]+\])(?::[0-9]+)?(?:[/?][^\s\\]*)?$/i
const curl: ProgramRule = (args) => {
  const read = readOptions(args, CURL)
  if (!read || !read.names.every((name) => CURL_ADDRESS.test(name))) return null
  const files = CURL_FILES.flatMap((name) => read.values.get(name) ?? []).flatMap((value) => (value.startsWith('@') ? [value.slice(1)] : []))
  const named = CURL_NAMED_FILES.flatMap((name) => read.values.get(name) ?? []).flatMap((value) => (!value.includes('=') && value.includes('@') ? [value.slice(value.indexOf('@') + 1)] : []))
  // %output{파일} 은 그 파일에 쓴다
  if (['-w', '--write-out'].flatMap((name) => read.values.get(name) ?? []).some((value) => /%\s*output/i.test(value))) return null
  // 저장할 이름의 #1 은 주소의 {..} 로 바뀐다
  if (read.checked.some((value) => value.includes('#')) || ['-T', '--upload-file'].flatMap((name) => read.values.get(name) ?? []).some((value) => /[{[]/.test(value))) return null
  // -O 는 주소의 끝 이름으로 저장한다. [a-c] 는 여러 이름이 된다
  const isNamedByAddress = read.given.has('-O') || read.given.has('--remote-name')
  if (isNamedByAddress && read.names.some((name) => name.includes('['))) return null
  const folder = read.values.get('--output-dir')?.[0] ?? '.'
  const saved = isNamedByAddress ? read.names.flatMap((name) => expandBraces(name) ?? [name]).map((name) => `${folder}/${addressName(name)}`) : []
  return { words: [...read.checked, ...files, ...named, ...saved] }
}

// ---------- 파일 다루기 ----------

/** `date +%F` 처럼 보여 주기만. 수나 -s 는 컴퓨터의 시계를 바꾼다 */
const date: ProgramRule = (args) => {
  const read = readOptions(args, { letters: 'uIR', flags: list('--utc --rfc-email'), optional: ['--iso-8601'], texts: ['-d', '--date'] })
  return read && read.names.every((name) => name.startsWith('+')) ? { words: [] } : null
}
/** 이름이 어디 있는지만 보여 주는 command -v */
const commandWord: ProgramRule = (args) => (args.length === 2 && /^-[vV]$/.test(args[0].text) ? { words: [] } : null)
/** -v 는 변수를 바꾸거나(printf), 배열 번호 속의 $(...)를 실행한다(test) */
const printf: ProgramRule = (args) => (args[0]?.text.startsWith('-') && args[0].text !== '--' ? null : { words: [] })
const check: ProgramRule = (args, place) => (args.some(({ text }) => /^-[vR]$|[$`]/.test(text)) ? null : everyWord(args, place))
/** 받는 곳은 맨 뒤의 이름이거나 -t 의 값이다: -t 를 적으면 이름이 모두 원래 있던 것이다 */
const copier =
  (spec: OptionSpec, deepWith: readonly string[] | 'always'): ProgramRule =>
  (args, place) => {
    const use = withSpec(spec, deepWith)(args, place)
    const read = use && readOptions(args, spec)
    if (!read) return null
    const given = [...(read.values.get('-t') ?? []), ...(read.values.get('--target-directory') ?? [])]
    const names = read.names.flatMap((name) => expandBraces(name) ?? [name])
    return { ...use, copies: given.length > 0 ? { sources: names, target: given[0] } : { sources: names.slice(0, -1), target: names[names.length - 1] ?? '.' } }
  }
/** 첫 낱말은 권한이다 */
const chmod: ProgramRule = (args) => {
  const read = readOptions(args.filter(({ text }) => !/^-[rwx]+$/.test(text)), { letters: 'Rvfc', flags: ['--recursive'] })
  return read && { words: read.names }
}

export const UNIX_RULES: Readonly<Record<string, ProgramRule>> = {
  ...Object.fromEntries(list('echo sleep true false pwd which tr seq exit').map((name) => [name, nothing])),
  ...Object.fromEntries(list('basename dirname').map((name) => [name, everyWord])),
  ...Object.fromEntries(list('test [').map((name) => [name, check])),
  printf,
  cat: withSpec({ letters: 'AbeEnstTuv', takesInput: true }),
  head: withSpec({ letters: 'qvz', texts: list('-n -c --lines --bytes'), hasNumbers: true, takesInput: true }),
  tail: withSpec({ letters: 'qvzfF', flags: ['--follow'], texts: list('-n -c --lines --bytes'), hasNumbers: true, takesInput: true }),
  mkdir: withSpec({ letters: 'pv', flags: ['--parents'] }),
  rmdir: withSpec({ letters: 'pv', flags: ['--parents'] }),
  touch: withSpec({ letters: 'acm', texts: list('-d -t --date'), paths: list('-r --reference') }),
  rm: withSpec({ letters: 'rRfivdI', flags: list('--recursive --force --verbose --dir') }),
  // 링크가 든 폴더를 옮기면 새 자리의 링크를 지금은 볼 수 없다
  mv: copier({ letters: 'fivnuT', flags: list('--force --no-clobber --verbose'), paths: list('-t --target-directory') }, 'always'),
  cp: copier({ letters: 'rRafinpuvTPdx', flags: list('--recursive --archive --force --no-clobber --verbose --update'), paths: list('-t --target-directory') }, list('-r -R -a --recursive --archive')),
  cmp: withSpec({ letters: 'slb', takesInput: true }),
  diff: withSpec({ letters: 'urNqbBwiEyasp', flags: list('--recursive --unified --brief --side-by-side --ignore-all-space --new-file'), optional: ['--color'], texts: list('-U -C'), takesInput: true }, list('-r --recursive')),
  uniq: withSpec({ letters: 'cdui', texts: list('-f -s -w'), takesInput: true }),
  cut: withSpec({ letters: 's', texts: list('-d -f -c -b --delimiter --fields --characters'), takesInput: true }),
  sort: withSpec({ letters: 'nrufbdghiMRVz', flags: list('--numeric-sort --reverse --unique --human-numeric-sort'), texts: list('-k -t --key --field-separator'), paths: list('-o --output'), takesInput: true }),
  wc: withSpec({ letters: 'lwcmL', flags: list('--lines --words --bytes --chars'), takesInput: true }),
  stat: withSpec({ texts: list('-c --format --printf') }),
  tee: withSpec({ letters: 'ai', flags: ['--append'] }),
  du: withSpec({ letters: 'shackmbLd', flags: list('--summarize --human-readable --apparent-size'), texts: list('--max-depth --exclude') }, ['-L']),
  ls: withSpec(
    {
      letters: 'aAlhrtRS1dFgGiknopsCmxXUvLH',
      flags: list('--all --almost-all --recursive --human-readable --group-directories-first --reverse --size --directory'),
      optional: list('--color --sort --time --time-style --format'),
      texts: ['--ignore']
    },
    list('-L -H')
  ),
  realpath: withSpec({ letters: 'emsq' }),
  readlink: withSpec({ letters: 'efmn' }),
  md5sum: withSpec({ letters: 'b' }),
  sha1sum: withSpec({ letters: 'b' }),
  sha256sum: withSpec({ letters: 'b' }),
  chmod,
  date,
  command: commandWord,
  export: (args) => (args.length > 0 && args.every(({ text }) => PLAIN_VARIABLE.test(text)) ? { words: args.map(({ text }) => text.slice(text.indexOf('=') + 1)) } : null),
  grep,
  egrep: grep,
  fgrep: grep,
  rg: search('rg', ['-L', '--follow']),
  find,
  sed,
  curl
}
export const gitGrep = search('git grep', [])
