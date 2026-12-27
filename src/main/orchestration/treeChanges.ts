// 같은 줄의 앞에서 git이 파일들을 바꿔 놓을 수 있는지와, 그때 경로가 "아직 모르는 폴더"를 지나는지.
// 맥의 git은 저장소에 든 링크를 진짜 링크로 만든다: 판정할 때 없던 폴더가 실행할 때는 프로젝트 밖을 가리키는 링크일 수 있다.
import { lstatSync } from 'node:fs'
import { IS_MAC } from '../../shared/platform'
import { hostPath } from '../hostPath'
import { gitParts, shellProgram } from './commandWords'
import { isFormUnder } from './lineHistory'
import { isInterpreter, SHELLS } from './outsideNames'
import { matches } from './projectBounds'

/** 작업 폴더의 파일을 새로 만들지 않는 git 명령. 여기에 없으면 바꾼다고 본다 */
const KEEPS_TREE: ReadonlySet<string> = new Set(
  'status diff log show add commit ls-files ls-tree grep blame rev-parse rev-list check-ignore shortlog describe push fetch branch tag config init remote gc rm mv clean notes reflog clone apply fsck help version cat-file show-ref for-each-ref symbolic-ref merge-base count-objects prune var'.split(' ')
)

/** git(과 gh)이 작업 폴더에 새 파일이나 링크를 만들 수 있는 명령인지. isFile: 지금 있는 보통 파일인지 */
export function changesTree(name: string, args: readonly string[], isFile: (path: string) => boolean = () => false): boolean {
  // gh pr merge -d 는 가지를 지우고 기본 가지로 옮겨 새로 받는다
  if (name === 'gh') return /(?:^| )(?:pr (?:checkout|merge)|co|repo sync)(?: |$)/.test(args.join(' '))
  if (name !== 'git') return false
  const { sub, rest } = gitParts(args)
  const plain = rest.filter((arg) => !arg.startsWith('-'))
  switch (sub) {
    case 'checkout':
    case 'switch':
      // 있는 파일만 되돌리면 새 이름은 생기지 않는다
      if (rest[0] === '--' && rest.length > 1 && rest.slice(1).every(isFile)) return false
      // 새 가지를 지금 자리에서 만들면 파일은 그대로다
      return !(rest.some((arg) => /^-[bBcC]$|^--create$/.test(arg)) && plain.length === 1)
    case 'restore':
      return !(rest.some((arg) => /^(?:--staged|-S)$/.test(arg)) && !rest.some((arg) => /^(?:--worktree|-W)$/.test(arg)))
    case 'reset':
      return rest.some((arg) => /^--(?:hard|merge|keep)$/.test(arg))
    case 'stash':
      return !/^(?:list|show|drop|clear|create|store)$/.test(plain[0] ?? '')
    case 'worktree':
      // 새로 만든 작업 폴더는 받은 폴더로 본다 (arrivals.ts)
      return plain[0] === 'move'
    case 'submodule':
      return !/^(?:add|status|summary|foreach|init|deinit|sync)$/.test(plain[0] ?? 'status')
    default:
      return sub !== '' && !KEEPS_TREE.has(sub)
  }
}

/** git -C 로 옮긴 뒤의 폴더 */
export function gitFolder(args: readonly string[], folder: string): string {
  const at = args.findIndex((arg, index) => !arg.startsWith('-') && !/^(?:-c|-C|--git-dir|--work-tree|--namespace)$/.test(args[index - 1] ?? ''))
  return args.slice(0, at < 0 ? args.length : at).reduce((from, arg, index) => (args[index - 1] === '-C' ? hostPath.resolve(from, arg) : from), folder)
}

/** 일할 폴더를 정하는 옵션 */
const FOLDER_OPTION = /^(?:-C|--prefix|--cwd|--dir|--directory|--project|--manifest-path)$/

/** 그 명령이 일하는 폴더: git -C, npm --prefix, make -C */
export function workFolder(name: string, args: readonly string[], folder: string): string {
  if (name === 'git') return gitFolder(args, folder)
  if (!/^(?:npm|npx|pnpm|yarn|bun|bunx|g?make|cargo|go|uv|poetry)$/.test(name)) return folder
  const end = args.indexOf('--')
  return (end < 0 ? args : args.slice(0, end)).reduce((from, arg, index) => {
    const given = FOLDER_OPTION.test(args[index - 1] ?? '') ? arg : FOLDER_OPTION.test(arg.split('=', 1)[0]) && arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : /^-C./.test(arg) ? arg.slice(2) : null
    return given === null ? from : hostPath.resolve(from, given)
  }, folder)
}

function isThere(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/** 코드나 글이 아니라 경로로 보이는 조각. (// 로 시작하는 것은 주소의 뒷부분이다) */
const PATH_LIKE = /^(?!\/\/)[^\n:*?"'<>|;$\\^()[\]{}]{1,1024}$/
/** sed의 s/a/b/ */
const SED_LIKE = /^[sy]\/.*\/[a-zA-Z\d]*$/

/** 드라이브부터 적은 Windows 경로의 : 는 글이 아니다 */
const isPathLike = (text: string): boolean => PATH_LIKE.test(text.replace(/^[A-Za-z]:(?=[\\/])/, '').replaceAll('\\', IS_MAC ? '\\' : '/'))

/** 코드 속에서 따옴표로 묶은 경로 */
const QUOTED_PATH = /(["'`])([\w.@~+-][^\s:*?"'<>|;$\\^()[\]{}`,]{0,500})\1/g

/** 낱말이나 코드에서 경로일 수 있는 것: 낱말 전체, 이름=값 의 값, 코드 속의 따옴표로 묶은 것. (무늬와 문서 글 속의 / 는 경로가 아니다) */
export function pathsIn(text: string): string[] {
  if (!isPathLike(text)) return [...text.matchAll(QUOTED_PATH)].map((found) => found[2]).filter((path) => path.includes('/'))
  return text.includes('=') ? [text, text.slice(text.indexOf('=') + 1)] : [text]
}

/** 지금 없는 폴더를 지나는 경로인지. isLast: 마지막 이름이 없는 것까지 */
export function passesMissing(projectPath: string, folder: string, text: string, isLast = false): boolean {
  // /a/p 같은 sed 글은 전체 경로로 읽어도 프로젝트 밖이라 아래에서 걸러진다
  if (!isPathLike(text) || (!hostPath.isAbsolute(text) && SED_LIKE.test(text))) return false
  const full = hostPath.resolve(folder, text)
  const relative = hostPath.relative(projectPath, full)
  if (!relative || relative.startsWith('..') || hostPath.isAbsolute(relative)) return false
  return !isThere(isLast || /[\\/]$/.test(text) ? full : hostPath.dirname(full))
}

/** 별표가 든 경로가 지금 모르는 폴더를 지나는지: 폴더 자리의 별표는 새로 생긴 링크에도 맞을 수 있다 */
export function globPassesMissing(projectPath: string, folder: string, pattern: string): boolean {
  const parent = pattern.slice(0, Math.max(pattern.lastIndexOf('/'), 0))
  return /[*?[]/.test(parent) || (parent !== '' && passesMissing(projectPath, folder, parent, true))
}

/** 받은 폴더(base) 속의 폴더를 하나라도 지나는 경로인지. base/x 는 아니고 base/x/y 와 base/x/ 는 그렇다 */
export const passesInside = (base: string, form: string, isSlashed: boolean): boolean => form !== base && isFormUnder(form, base) && (isSlashed || form.slice(base.length + 1).includes(hostPath.sep))

/** 별표가 든 경로가 받은 폴더(base) 속의 폴더를 지날 수 있는지: t 를 받은 뒤의 t*\/l/x. (t* 와 t*\/x 는 링크를 지나지 않고, 끝에 / 를 붙이면 지난다) */
export function globPassesInside(base: string, form: string): boolean {
  const [parts, names] = [form.split(hostPath.sep), base.split(hostPath.sep)]
  // ** 는 폴더 몇 개에든 맞는다
  const deep = parts.findIndex((part) => part.includes('**'))
  const isMatching = (deep < 0 ? names : names.slice(0, deep)).every((name, index) => matches(parts[index] ?? '', name))
  return isMatching && parts.length >= names.length + 2
}

/** 인자가 모두 읽거나 베끼거나 옮길 파일인 명령 */
const OPENS_ALL: ReadonlySet<string> = new Set('cat head tail less more nl bat cp mv rsync ditto strings xxd hexdump base64 wc tee touch truncate'.split(' '))
/** 뒤의 값이 쓰거나 옮겨 갈 자리인 옵션 */
const PLACE_OPTIONS: Readonly<Record<string, RegExp>> = { tar: /^(?:-C|--directory)$/, bsdtar: /^(?:-C|--directory)$/, unzip: /^-d$/, curl: /^(?:-[A-Za-z]*o|--output|--output-dir)$/, wget: /^(?:-[A-Za-z]*[OP]|--output-document|--directory-prefix)$/ }
/** 뒤에 값이 오는 찾기 옵션 */
const SEARCH_VALUES = /^(?:-[ABCmtTgefd]|--(?:type|glob|iglob|include|exclude|exclude-dir|regexp|file|max-count))$/

/** 그 명령이 여는 이름들 가운데, 아직 없으면 새로 생긴 링크일 수 있는 것. paths: 옵션이 아닌 경로들 */
export function openedNames(name: string, args: readonly string[], paths: readonly string[]): string[] {
  const isNumber = (text: string): boolean => /^[+-]?\d+[a-z]?$/i.test(text)
  if (OPENS_ALL.has(name)) return paths.filter((path) => !isNumber(path))
  if (/^(?:[ef]?grep|rg|ag)$/.test(name)) {
    const plain = args.filter((arg, index) => !arg.startsWith('-') && !SEARCH_VALUES.test(args[index - 1] ?? ''))
    return args.some((arg) => /^(?:-[A-Za-z]*[ef]|--regexp|--file)$/.test(arg)) ? plain : plain.slice(1)
  }
  if (name === 'jq' || name === 'yq') return args.some((arg) => arg.startsWith('--')) ? [] : args.filter((arg) => !arg.startsWith('-')).slice(1)
  if (name === 'sort') return args.filter((arg, index) => !arg.startsWith('-') && !isNumber(arg) && !/^-[kStT]$/.test(args[index - 1] ?? ''))
  if (/^(?:sed|g?awk)$/.test(name)) {
    const plain = args.filter((arg, index) => arg !== '' && !arg.startsWith('-') && !/^-[Fvef]$/.test(args[index - 1] ?? ''))
    return args.some((arg) => /^-[ef]$/.test(arg)) ? plain : plain.slice(1)
  }
  // 실행할 프로그램 파일. 그 뒤의 것은 프로그램에 넘기는 글이다
  if (SHELLS.has(name)) {
    const program = shellProgram(args)
    return program.isText || program.at < 0 ? [] : [args[program.at]]
  }
  if (isInterpreter(name)) return args.some((arg) => /^(?:-[A-Za-z]*[ecpm]|--eval|--print|-)$/.test(arg)) ? [] : args.filter((arg) => !arg.startsWith('-') && !/^(?:run|test)$/.test(arg)).slice(0, 1)
  const option = PLACE_OPTIONS[name]
  return option ? args.filter((_arg, index) => option.test(args[index - 1] ?? '')) : []
}
