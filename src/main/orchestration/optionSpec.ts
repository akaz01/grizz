// 프로그램의 인자를 옵션과 이름으로 나눈다. 적어 둔 옵션만 받는다: 모르는 옵션이 하나라도 있으면 null(묻는다).
// 막을 것을 적지 않는 까닭: 프로그램은 긴 옵션을 줄여 쓰거나(--upl), 값을 붙이거나(-u'…'), 줄표를 하나만 써도 알아듣는다.
import { win32 } from 'node:path'
import type { ShellKind } from '../../shared/ipc'
import type { ShellWord } from '../../shared/shellWords'
import { plainPath } from './projectPlace'

export interface OptionSpec {
  /** 값이 없는 한 글자 옵션들 */
  letters?: string
  /** 값이 없는 긴 옵션 */
  flags?: readonly string[]
  /** 이 가운데 - 를 표준 입력의 글로 읽는 것 (git commit -F -) */
  readsInput?: readonly string[]
  /** 수를 붙여서만 받는 한 글자 옵션들 (-U3) */
  joined?: string
  /** 값을 = 로만 받는 긴 옵션 (없어도 된다) */
  optional?: readonly string[]
  /** 값을 = 로만 받고, 그 값이 글인 긴 옵션 (--format="%h %s") */
  joinedTexts?: readonly string[]
  /** 값을 경로로 보고 확인할 옵션 */
  paths?: readonly string[]
  /** 값이 글이나 수라서 경로가 아닌 옵션 */
  texts?: readonly string[]
  /** -5 처럼 수만 적는 것 */
  hasNumbers?: boolean
  /** - (표준 입력)를 이름으로 받는다 */
  takesInput?: boolean
}

export interface ReadOptions {
  given: ReadonlySet<string>
  /** 옵션마다 받은 값 */
  values: ReadonlyMap<string, readonly string[]>
  /** 경로로 확인할 옵션 값들 */
  checked: readonly string[]
  /** 옵션이 아닌 낱말들 */
  names: readonly string[]
  /** 이름을 정해진 수만큼 읽은 뒤에 남은 인자 */
  tail: readonly ShellWord[]
}

/** 빈칸으로 적은 목록 */
export const list = (text: string): readonly string[] => text.split(/\s+/).filter(Boolean)

export const joinSpecs = (...specs: readonly OptionSpec[]): OptionSpec => ({
  letters: specs.map(({ letters }) => letters ?? '').join(''),
  joined: specs.map(({ joined }) => joined ?? '').join(''),
  flags: specs.flatMap(({ flags }) => flags ?? []),
  optional: specs.flatMap(({ optional }) => optional ?? []),
  joinedTexts: specs.flatMap(({ joinedTexts }) => joinedTexts ?? []),
  readsInput: specs.flatMap(({ readsInput }) => readsInput ?? []),
  paths: specs.flatMap(({ paths }) => paths ?? []),
  texts: specs.flatMap(({ texts }) => texts ?? []),
  hasNumbers: specs.some(({ hasNumbers }) => hasNumbers),
  takesInput: specs.some(({ takesInput }) => takesInput)
})

/** maxNames: 이름을 이만큼 읽으면 멈추고 나머지를 tail로 남긴다 (뒤의 인자는 다른 프로그램의 것일 때) */
export function readOptions(args: readonly ShellWord[], spec: OptionSpec, maxNames = Infinity): ReadOptions | null {
  const given = new Set<string>()
  const values = new Map<string, string[]>()
  const checked: string[] = []
  const names: string[] = []
  let isEnded = false
  let at = 0
  /** 다음 낱말을 값으로. 옵션처럼 생겼으면 값이 아니라 다음 옵션일 수 있다 (그 도구가 이 옵션에 값을 받지 않으면) */
  const next = (): string | undefined => {
    const value = args[++at]?.text
    return value !== undefined && value.startsWith('-') && !/^-[0-9]*$/.test(value) ? undefined : value
  }
  const take = (name: string, value: string | undefined): boolean => {
    // 경로 자리의 - 는 표준 입력을 설정이나 코드로 읽으라는 뜻이다 (make -f -)
    if (value === undefined || (value === '-' && spec.paths?.includes(name) && !spec.readsInput?.includes(name))) return false
    given.add(name)
    values.set(name, [...(values.get(name) ?? []), value])
    if (spec.paths?.includes(name) && value !== '-') checked.push(value)
    return true
  }
  const readLong = (word: string): boolean => {
    const equals = word.indexOf('=')
    const name = equals < 0 ? word : word.slice(0, equals)
    const hasValue = spec.paths?.includes(name) || spec.texts?.includes(name)
    if (equals >= 0) {
      if (hasValue || spec.joinedTexts?.includes(name)) return take(name, word.slice(equals + 1))
      if (!spec.optional?.includes(name)) return false
      checked.push(word.slice(equals + 1))
      return take(name, word.slice(equals + 1))
    }
    if (hasValue) return take(name, next())
    if (!spec.flags?.includes(name) && !spec.optional?.includes(name) && !spec.joinedTexts?.includes(name)) return false
    given.add(name)
    return true
  }
  const readLetters = (word: string): boolean => {
    for (let index = 1; index < word.length; index++) {
      const name = `-${word[index]}`
      if (spec.paths?.includes(name) || spec.texts?.includes(name)) return take(name, index + 1 < word.length ? word.slice(index + 1) : next())
      if (spec.joined?.includes(word[index])) return /^[0-9]*%?$/.test(word.slice(index + 1)) && given.add(name) !== undefined
      if (!spec.letters?.includes(word[index])) return false
      given.add(name)
    }
    return true
  }
  for (; at < args.length && names.length < maxNames; at++) {
    const { text } = args[at]
    if (text === '-') {
      if (!spec.takesInput) return null
      names.push(text)
    } else if (isEnded || !text.startsWith('-')) names.push(text)
    else if (text === '--') isEnded = true
    else if (spec.hasNumbers && /^-[0-9]+$/.test(text)) given.add(text)
    else if (!(text.startsWith('--') ? readLong(text) : readLetters(text))) return null
  }
  return { given, values, checked, names, tail: args.slice(at) }
}

/** 프로그램이 실행될 곳 */
export interface ProgramPlace {
  shell: ShellKind
  project: string
  /** 셸이 있을 수 있는 폴더들 */
  places: readonly string[]
  /** 프로젝트 안에 있는 실행 파일을 경로로 불렀다 (.venv/Scripts/pip.exe 등) */
  isLocal: boolean
}

export interface ProgramUse {
  /** 경로일 수 있는 낱말들 */
  words: readonly string[]
  /** 링크를 따라 속까지 들어가거나, 링크째 옮기는 폴더들 */
  deep?: readonly string[]
  /** 속까지 들어가지만 node_modules는 건너뛴다 (git add: 거의 늘 무시 목록에 있다) */
  skipsModules?: boolean
  /** 이 폴더들에서 보아도 안이어야 한다 (전체 경로) */
  alsoFrom?: readonly string[]
  /** 베끼거나 옮기는 명령: 원래 있던 것들과 받는 곳 */
  copies?: { sources: readonly string[]; target: string }
  /** words 가운데 실행할 스크립트 (고치지 않는다) */
  script?: string
  /** git -C 폴더: 이 폴더에서 실행한다 */
  folder?: string
  /** git 저장소를 건드린다. reads: 상태와 이름만 본다 */
  repository?: 'reads' | 'changes'
}

/** 묻지 않아도 되는 인자면 무엇을 확인할지, 아니면 null */
export type ProgramRule = (args: readonly ShellWord[], place: ProgramPlace) => ProgramUse | null

export const textsOf = (args: readonly ShellWord[]): string[] => args.map(({ text }) => text)
export const isOption = (word: string): boolean => word.startsWith('-') && word.length > 1
/**
 * 규칙이 파일을 들여다보기 전에 쓰는 전체 경로. 네트워크 폴더(\\\\서버)나 다른 드라이브면 null:
 * 있는지 보기만 해도 그 서버에 접속하고, 답이 없으면 앱이 오래 멈춘다.
 */
export function lookablePath(folder: string, name: string, shell: ShellKind): string | null {
  const path = plainPath(win32.resolve(folder, shell === 'gitbash' ? name.replace(/^\/([a-z])(?=\/|$)/i, '$1:/') : name))
  // 다른 드라이브도 네트워크에 연결된 것일 수 있다
  return win32.parse(path).root.toLowerCase() === win32.parse(win32.resolve(folder)).root.toLowerCase() ? path : null
}

/** 주소의 끝 이름: 저장할 이름을 적지 않으면 이 이름의 파일이 생긴다 */
export const addressName = (address: string): string =>
  address
    .replace(/[?#].*$/s, '')
    .split(/[\\/]/)
    .pop() ?? ''

/** 앞에 붙여도 프로그램이 하는 일이 바뀌지 않는 환경 변수 */
export const PLAIN_VARIABLE = /^(?:NODE_ENV|CI|DEBUG|FORCE_COLOR|NO_COLOR|PORT|TZ|LANG|LC_ALL|RUST_BACKTRACE|RUST_LOG|PYTHONUNBUFFERED|PYTHONIOENCODING|HUSKY|VITE_\w+|NEXT_PUBLIC_\w+|REACT_APP_\w+|TEST_\w+)=/

/** 받은 글을 보여 주기만 하거나 경로를 받지 않는다 (감싸지 않은 별표는 insideCommand.ts가 따로 본다) */
export const nothing: ProgramRule = () => ({ words: [] })
/** 어떤 인자든 경로로 확인하면 되는 것 */
export const everyWord: ProgramRule = (args) => ({ words: textsOf(args) })

/** 적은 옵션만 받고, 나머지 이름은 모두 경로로 확인한다. deepWith: 이 옵션이 있으면 폴더 속까지 본다 */
export const withSpec =
  (spec: OptionSpec, deepWith: readonly string[] | 'always' = []): ProgramRule =>
  (args) => {
    const read = readOptions(args, spec)
    if (!read) return null
    const words = [...read.checked, ...read.names]
    const isDeep = deepWith === 'always' || deepWith.some((name) => read.given.has(name))
    return { words, ...(isDeep ? { deep: read.names.length > 0 ? read.names : ['.'] } : {}) }
  }
