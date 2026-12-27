// 명령의 낱말에서 "무엇을 하는 자리인지"를 가려낸다: 빼라고 적은 것, 베끼는 것과 받는 곳, 실행할 프로그램 파일.
import { isInterpreter, SHELLS } from './outsideNames'

export interface EffectWord {
  alts: readonly string[]
  isGlob: boolean
  isAppended?: boolean
}

export const first = ({ alts }: EffectWord): string => alts[0]
export const textsOf = (words: readonly EffectWord[]): string[] => words.flatMap(({ alts }) => alts)
export const isOption = (word: EffectWord): boolean => first(word).startsWith('-')

/** git의 하위 명령과 그 뒤의 인자 */
export function gitParts(args: readonly string[]): { sub: string; rest: readonly string[] } {
  const at = args.findIndex((arg, index) => !arg.startsWith('-') && !/^(?:-c|-C|--git-dir|--work-tree|--namespace)$/.test(args[index - 1] ?? ''))
  return at < 0 ? { sub: '', rest: [] } : { sub: args[at], rest: args.slice(at + 1) }
}

/** -- 앞의 것과, -- 뒤의 경로들 (-- 뒤의 것은 --staged 라도 경로다) */
export function splitPaths(rest: readonly string[]): { options: readonly string[]; paths: readonly string[] } {
  const end = rest.indexOf('--')
  return end < 0 ? { options: rest, paths: [] } : { options: rest.slice(0, end), paths: rest.slice(end + 1) }
}

/** git rm 과 git restore 가 파일은 두고 커밋할 목록만 바꾸는지. git은 줄여 쓴 이름(--work)도 듣는다 */
export function changesIndexOnly(sub: string, rest: readonly string[]): boolean {
  const { options } = splitPaths(rest)
  if (sub === 'rm') return options.includes('--cached') && !options.some((arg) => arg.startsWith('--no-c'))
  // -s 뒤의 것은 어느 커밋에서 가져올지다
  const own = options.filter((_arg, index) => !/^(?:-[A-Za-z]*s|--so[a-z]*)$/.test(options[index - 1] ?? ''))
  const has = (shape: RegExp): boolean => own.some((arg) => shape.test(arg))
  return sub === 'restore' && has(/^(?:--staged|-S)$/) && !has(/^(?:--w|--no-st|-[A-Za-z]*W)/)
}

const EXCLUDES = /^--(?:exclude|exclude-dir|ignore|ignore-pattern)$/
const EXCLUDES_INLINE = /^--(?:exclude|exclude-dir|ignore|ignore-pattern)=/
/** 그 명령에서만 "빼라"는 뜻인 짧은 옵션 */
const SHORT_EXCLUDES: Readonly<Record<string, string>> = { zip: '-x', tree: '-I', fd: '-E' }

/** 빼라고 적은 이름은 건드리는 이름이 아니다 */
export function splitExcluded(name: string, words: readonly EffectWord[]): { kept: EffectWord[]; excluded: string[] } {
  const kept: EffectWord[] = []
  const excluded: string[] = []
  /** 폴더째 빼는 것만: grep --exclude 는 파일 이름만, zip -x 이름 은 맨 위의 그것만 뺀다 */
  const isWhole = (option: string, text: string): boolean => (name === 'zip' ? text.endsWith('/*') : !/^[ef]?grep$/.test(name) || option.startsWith('--exclude-dir'))
  let option = ''
  let isExcluding = false
  for (const word of words) {
    const text = first(word)
    if (isExcluding && !isOption(word)) {
      excluded.push(...word.alts.filter((alt) => isWhole(option, alt)))
      // zip -x 는 뒤의 여러 개를 뺀다
      isExcluding = name === 'zip'
      continue
    }
    option = text
    isExcluding = EXCLUDES.test(text) || text === SHORT_EXCLUDES[name]
    if (EXCLUDES_INLINE.test(text)) excluded.push(...word.alts.map((alt) => alt.slice(alt.indexOf('=') + 1)).filter((alt) => isWhole(text, alt)))
    else if (!isExcluding) kept.push(word)
  }
  return { kept, excluded }
}

/** 빼라고 적은 무늬로, 그 이름(또는 지금 폴더에서 가는 길)을 빼는지 정하는 함수. 뜻을 다 알 수 없는 무늬는 빼지 않은 것으로 본다 */
export function skipsOf(patterns: readonly string[]): (name: string, path: string) => boolean {
  const names = new Set<string>()
  const paths = new Set<string>()
  for (const pattern of patterns) {
    const plain = pattern.replace(/^!/, '').replace(/^\.\//, '').replace(/\/\*{0,2}$/, '')
    const anywhere = plain.replace(/^\*{1,2}\//, '')
    if (!anywhere || /[*?[\]{}]/.test(anywhere)) continue
    if (!anywhere.includes('/') && (plain !== anywhere || !pattern.replace(/^!?(?:\.\/)?/, '').includes('/'))) names.add(anywhere)
    else if (plain === anywhere) paths.add(plain)
  }
  return (name, path) => names.has(name) || paths.has(path)
}

export const COPIERS: ReadonlySet<string> = new Set(['cp', 'rsync', 'ditto'])

/** 베끼는 것들과 받는 곳. 받는 곳은 마지막 인자이거나 -t 뒤의 것이다 */
export function copyParts(words: readonly EffectWord[]): { sources: readonly EffectWord[]; target: EffectWord | null } {
  const inline = words.find((word) => first(word).startsWith('--target-directory='))
  const plain = words.filter((word) => !isOption(word))
  if (inline) return { sources: plain, target: { ...inline, alts: inline.alts.map((alt) => alt.slice(alt.indexOf('=') + 1)) } }
  const option = words.findIndex((word) => /^(?:-[A-Za-z]*t|--target-directory)$/.test(first(word)))
  const given = option < 0 ? undefined : words[option + 1]
  // rsync -t 는 시각을 지키라는 뜻이라 뒤의 것이 받는 곳이 아닐 수 있다: 뒤에 더 있으면 둘 다 본다
  if (given && !isOption(given)) return { sources: plain, target: given }
  return { sources: plain.slice(0, -1), target: plain.at(-1) ?? null }
}

/** 프로그램 파일 대신 표준 입력을 실행하는지: python3 - 값, bash -s 값, bash /dev/stdin */
export function runsInput(name: string, args: readonly string[]): boolean {
  if (SHELLS.has(name) && args.some((arg) => /^-[A-Za-z]*s$/.test(arg))) return true
  return /^(?:-|\/dev\/(?:stdin|fd\/0))$/.test(args.find((arg) => arg === '-' || !arg.startsWith('-')) ?? '')
}

/** sh의 옵션을 읽고 난 첫 낱말의 자리(없으면 -1)와, 그것이 -c 로 받은 명령인지. (bash 스크립트 -c 값 의 -c 는 스크립트의 것이다) */
export function shellProgram(args: readonly string[]): { at: number; isText: boolean } {
  let isText = false
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at]
    if (arg === '--' || arg === '-') return { at: at + 1 < args.length ? at + 1 : -1, isText }
    if (!/^[-+]./.test(arg)) return { at, isText }
    if (arg.startsWith('--')) {
      if (/^--(?:rcfile|init-file)$/.test(arg)) at += 1
      continue
    }
    isText ||= /^-[A-Za-z]*c/.test(arg)
    // -o pipefail
    if (/[oO]$/.test(arg)) at += 1
  }
  return { at: -1, isText }
}

/** 실행할 프로그램 파일의 자리를 뺀 낱말들. (python3 .claude/skills/x/run.py 는 그 파일을 고치지 않는다) */
export function withoutProgram(name: string, words: readonly EffectWord[]): readonly EffectWord[] {
  if (SHELLS.has(name)) {
    const program = shellProgram(textsOf(words))
    return program.isText || runsInput(name, textsOf(words)) ? words : words.filter((_word, index) => index !== program.at)
  }
  if (!isInterpreter(name)) return words
  if (words.some((word) => /^(?:-[A-Za-z]*[ecp]|--eval|--print|-m)$/.test(first(word)))) return words
  if (runsInput(name, textsOf(words))) return words
  const at = words.findIndex((word, index) => !isOption(word) && !/^-[rWX]$/.test(words[index - 1] ? first(words[index - 1]) : ''))
  return words.filter((_word, index) => index !== at)
}
