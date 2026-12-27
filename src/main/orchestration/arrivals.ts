// 같은 줄의 앞에서 새로 생긴 파일들. 판정할 때는 아직 없어서, 그 속의 링크가 어디를 가리키는지 볼 수 없다.
import { hostPath } from '../hostPath'
import { COPIERS, copyParts, first, gitParts, textsOf, type EffectWord } from './commandWords'
import { formOf, isFormUnder } from './lineHistory'
import { isSettingsName } from './settingsPlaces'

const FETCHERS = /^(?:degit|tiged|giget)(?:@.*)?$/

/** 이름 그대로, 그리고 주소의 끝 이름으로 (git clone 주소) */
const placesNamed = (args: readonly string[]): string[] =>
  args.filter((arg) => !arg.startsWith('-')).flatMap((arg) => [arg, (arg.trim().replace(/\/{1,9}$/, '').split(/[/:]/).at(-1) ?? '').trim().replace(/\.(?:git|bundle)$/, '')]).filter(Boolean)

const valueOf = (args: readonly string[], option: string): string | null => {
  const at = args.findIndex((arg) => arg.startsWith(option) && !arg.startsWith('--'))
  return at < 0 ? null : args[at].length > option.length ? args[at].slice(option.length) : (args[at + 1] ?? null)
}

/** 값이 붙는 글자(f, C …) 뒤의 x 는 이름의 일부다: -xzf- 는 풀고 -cfx.tgz 는 묶는다 */
const extractsTar = (args: readonly string[]): boolean => /^[A-Za-z]*x/.test(args[0] ?? '') || args.some((arg) => /^-[^-fCbTXIKNVgHFs]*x|^--(?:ext|ge)[a-z]*$/.test(arg))

/** tar는 -C 를 적을 때마다 앞에서 옮긴 폴더에서 다시 옮긴다 */
function tarFolders(args: readonly string[]): string[] {
  const moves = args.flatMap((arg, index) => {
    if (/^(?:-C|--directory|--cd)$/.test(args[index - 1] ?? '')) return [arg]
    return /^--(?:directory|cd)=/.test(arg) ? [arg.slice(arg.indexOf('=') + 1)] : /^-C./.test(arg) ? [arg.slice(2)] : []
  })
  const folders = moves.reduce<string[]>((all, move) => [...all, hostPath.isAbsolute(move) ? move : hostPath.join(all.at(-1) ?? '.', move)], [])
  return folders.length > 0 ? folders : ['.']
}

/** tar와 unzip이 아닌 풀기 */
function unpackedPlaces(name: string, args: readonly string[]): string[] | null {
  const has = (shape: RegExp): boolean => args.some((arg) => shape.test(arg))
  // -p 와 -rw 는 풀지 않고 폴더째 베낀다
  if (name === 'cpio' || name === 'bsdcpio') return has(/^-[A-Za-z]*p|^--pass/) ? [args.at(-1) ?? '.'] : has(/^-[A-Za-z]*i|^--extract/) ? ['.'] : null
  if (name === 'pax') return !has(/^-[A-Za-z]*r/) ? null : has(/^-[A-Za-z]*w/) ? [args.at(-1) ?? '.'] : ['.']
  if (name === 'jar') return /^-{0,2}(?:extract|[a-z]*x)/.test(args[0] ?? '') ? ['.'] : null
  if (/^7z[az]?$/.test(name)) return /^[xe]$/.test(args[0] ?? '') ? [valueOf(args, '-o') ?? '.'] : null
  if (!/^python[\d.]*$/.test(name)) return null
  const at = args.findIndex((arg, index) => /^(?:zipfile|tarfile)$/.test(arg) && args[index - 1] === '-m')
  return at >= 0 && /^(?:-e|--extract)$/.test(args[at + 1] ?? '') ? [args[at + 3] ?? '.'] : null
}

/** 밖에서 받은 파일을 풀거나 내려받아 놓는 곳들. 그런 명령이 아니면 null */
export function fetchedPlaces(name: string, args: readonly string[]): string[] | null {
  if (name === 'git') {
    const { sub, rest } = gitParts(args)
    if (sub === 'clone') return placesNamed(rest)
    if (sub === 'worktree' && rest[0] === 'add') return rest.slice(1).filter((arg, index) => !arg.startsWith('-') && !/^(?:-[bB]|--reason)$/.test(rest[index]))
    return sub === 'submodule' && rest.includes('add') ? placesNamed(rest) : null
  }
  if (name === 'gh' && /^(?:run|release) download$/.test(args.slice(0, 2).join(' '))) {
    const at = args.findIndex((arg) => /^(?:-D|--dir|-O|--output)$/.test(arg))
    return [at >= 0 ? (args[at + 1] ?? '.') : (args.find((arg) => /^--(?:dir|output)=/.test(arg))?.replace(/^[^=]*=/, '') ?? valueOf(args, '-D') ?? '.')]
  }
  if (name === 'gh') {
    // gh repo clone 이름, gh repo fork 이름 --clone, gh repo create(new) 이름 -c
    const isCloning = args.some((arg) => /^(?:--clone(?:=|$)|-[A-Za-z]*c)/.test(arg))
    const at = args.findIndex((arg) => arg === 'clone' || (isCloning && /^(?:fork|create|new)$/.test(arg)))
    return at < 0 ? null : placesNamed(args.slice(at + 1))
  }
  if (['tar', 'bsdtar', 'gtar'].includes(name)) {
    if (!extractsTar(args)) return null
    return tarFolders(args)
  }
  if (name === 'unzip') return args.some((arg) => /^-[^dP]*[ltpvZ]/.test(arg)) ? null : [valueOf(args, '-d') ?? '.']
  if (name === 'ditto') return args.some((arg) => /^-[A-Za-z]*x/.test(arg)) ? [args.at(-1) ?? '.'] : null
  const at = FETCHERS.test(name) ? 0 : args.findIndex((arg) => FETCHERS.test(arg)) + 1
  if (FETCHERS.test(name) || (at > 0 && /^(?:npx|bunx|pnpm|yarn|bun|npm)$/.test(name))) {
    const places = placesNamed(args.slice(at))
    // 받을 곳을 적지 않으면 지금 폴더에 푼다
    return args.slice(at).filter((arg) => !arg.startsWith('-')).length < 2 ? [...places, '.'] : places
  }
  return unpackedPlaces(name, args)
}

/** 주소의 끝 이름. ? 와 # 뒤는 이름이 되지 않고, wget은 %2E 를 푼다 */
function savedName(address: string): string {
  const name = address.replace(/[?#][\s\S]*$/, '').split('/').at(-1) ?? ''
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

/** 압축을 풀면 생기는 이름과, sed -i 가 남기는 옛 파일의 이름 */
export function namesMade(name: string, args: readonly string[]): string[] {
  const isUnpacking = /^(?:gunzip|unxz|unlzma|bunzip2|unzstd|uncompress)$/.test(name) || (/^(?:gzip|xz|bzip2|zstd|lz4)$/.test(name) && args.some((arg) => /^-[A-Za-z]*d|^--(?:de|un)compress/.test(arg)))
  if (isUnpacking) return args.map((arg) => arg.replace(/\.(?:gz|xz|bz2|zst|z|lzma|lz4)$/i, ''))
  if (name !== 'sed') return []
  const endings = args.flatMap((arg, index) => (/^-[A-Za-z]*i$/.test(arg) ? [args[index + 1] ?? ''] : /^-[A-Za-z]*?i./.test(arg) ? [arg.replace(/^-[A-Za-z]*?i/, '')] : []))
  return endings.filter(Boolean).flatMap((ending) => args.map((arg) => arg + ending))
}

/** 내려받는 파일의 이름을 서버나 다른 파일이 정하거나, 묶음으로 만들어 내는지 */
export function savesUnknownName(name: string, args: readonly string[]): boolean {
  const has = (shape: RegExp): boolean => args.some((arg) => shape.test(arg))
  // 나눈 조각의 이름은 적은 이름에 글자를 붙인 것이다
  if (name === 'split' || name === 'csplit') return args.some((arg) => /^\.[^./]/.test(arg.split('/').at(-1) ?? ''))
  if (name !== 'curl' && name !== 'wget') return false
  if (args.some((arg) => !arg.startsWith('-') && isSettingsName(savedName(arg)))) return true
  if (name === 'wget') return has(/^--(?:content-disposition|trust-server-names|input-file|config|execute|recursive|mirror|no-host)|^-[qcNpkE]*[eimrx]|^-nH/)
  if (has(/^-[A-Za-z#]*J|^--remote-header-name$|^-[A-Za-z#]*K|^--config/)) return true
  // -O 나 -o '#1' 은 주소의 [a-z] 를 이름에 넣는다
  return has(/^-[A-Za-z#]*O|^--remote-name/) ? has(/:\/\/.*[[{]/) : has(/#\d/) && has(/^-[A-Za-z#]*o|^--output/)
}

/** 프로젝트 안의 것을 옮기거나 베껴 새 이름이 생기는 명령 */
export function movedParts(name: string, given: readonly EffectWord[]): { sources: readonly EffectWord[]; target: EffectWord } | null {
  const at = given.findIndex((word) => first(word) === 'mv')
  if (name === 'git' && (at < 0 || gitParts(given.map(first)).sub !== 'mv')) return null
  const words = name === 'git' ? given.slice(at + 1) : given
  if (!COPIERS.has(name) && !['mv', 'ln', 'git'].includes(name)) return null
  const { sources, target } = copyParts(words)
  return target && { sources, target }
}

export const isUnder = (path: string, base: string): boolean => isFormUnder(formOf(path), formOf(base))

/** 이름만 보여 주거나 글만 쓰는 명령: 받은 폴더 속에서 돌아도 묻지 않는다 */
const LOOKS_ONLY: ReadonlySet<string> = new Set('cd ls echo printf print true false : test [ pwd tree for'.split(' '))
export const looksOnly = (name: string): boolean => LOOKS_ONLY.has(name)

/** 받은 파일의 속을 열지 않거나, 스스로 무엇을 열지 정하는 프로그램 (한계: docs/security-model.md) */
const LEAVES_CLOSED: ReadonlySet<string> = new Set('cd ls rm rimraf trash rmdir mkdir echo printf print true false : test [ pwd git gh npm npx pnpm yarn bun bunx make cargo go docker tree for'.split(' '))
/** 받을 곳이나 읽을 곳을 옵션으로 받는 도구: npx vite build --outDir=t/l */
export const takesPlaces = (name: string): boolean => /^(?:gh|npm|npx|pnpm|yarn|bun|bunx|g?make|cargo|go|docker)$/.test(name)
export const opensArrived = (name: string, args: readonly EffectWord[]): boolean =>
  name === 'find' ? textsOf(args).some((arg) => /^-(?:exec|execdir|ok|okdir|fprint.*)$/.test(arg)) : !LEAVES_CLOSED.has(name) || (name === 'git' && ['apply', 'am'].includes(gitParts(args.map(first)).sub))
