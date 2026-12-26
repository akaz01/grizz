// 같은 줄의 앞에서 새로 생긴 파일들. 판정할 때는 아직 없어서, 그 속의 링크가 어디를 가리키는지 볼 수 없다.
import { hostPath, nameForm } from '../hostPath'
import { COPIERS, copyParts, first, gitParts, textsOf, type EffectWord } from './commandWords'
import { SHELLS } from './outsideNames'

const FETCHERS = /^(?:degit|tiged|giget)(?:@.*)?$/
const RUNS_FETCH = /\b(?:clone|submodule|degit|tiged|giget|unzip|tar|bsdtar|ditto)\b/

/** 이름 그대로, 그리고 주소의 끝 이름으로 (git clone 주소) */
const placesNamed = (args: readonly string[]): string[] =>
  args.filter((arg) => !arg.startsWith('-')).flatMap((arg) => [arg, (arg.replace(/\/+$/, '').split(/[/:]/).at(-1) ?? '').replace(/\.git$/, '')]).filter(Boolean)

const valueOf = (args: readonly string[], option: string): string | null => {
  const at = args.findIndex((arg) => arg.startsWith(option) && !arg.startsWith('--'))
  return at < 0 ? null : args[at].length > option.length ? args[at].slice(option.length) : (args[at + 1] ?? null)
}

const extractsTar = (args: readonly string[]): boolean => /^[A-Za-z]*x/.test(args[0] ?? '') || args.some((arg) => /^-[A-Za-z]*x[A-Za-z]*$|^--(?:extract|get)$/.test(arg))

/** 밖에서 받은 파일을 풀거나 내려받아 놓는 곳들. 그런 명령이 아니면 null */
export function fetchedPlaces(name: string, args: readonly string[]): string[] | null {
  if (name === 'git') {
    const { sub, rest } = gitParts(args)
    if (sub === 'clone') return placesNamed(rest)
    return sub === 'submodule' && rest.includes('add') ? placesNamed(rest) : null
  }
  if (name === 'gh') return args.includes('clone') ? placesNamed(args.slice(args.indexOf('clone') + 1)) : null
  if (['tar', 'bsdtar', 'gtar'].includes(name)) {
    if (!extractsTar(args)) return null
    return [args.find((arg) => arg.startsWith('--directory='))?.slice('--directory='.length) ?? valueOf(args, '-C') ?? '.']
  }
  if (name === 'unzip') return args.some((arg) => /^-[^dP]*[ltpvZ]/.test(arg)) ? null : [valueOf(args, '-d') ?? '.']
  if (name === 'ditto') return args.some((arg) => /^-[A-Za-z]*x/.test(arg)) ? [args.at(-1) ?? '.'] : null
  const at = FETCHERS.test(name) ? 0 : args.findIndex((arg) => FETCHERS.test(arg)) + 1
  if (FETCHERS.test(name) || (at > 0 && /^(?:npx|bunx|pnpm|yarn|bun|npm)$/.test(name))) {
    const places = placesNamed(args.slice(at))
    // 받을 곳을 적지 않으면 지금 폴더에 푼다
    return args.slice(at).filter((arg) => !arg.startsWith('-')).length < 2 ? [...places, '.'] : places
  }
  return SHELLS.has(name) && args.some((arg) => RUNS_FETCH.test(arg)) ? ['.'] : null
}

/** 프로젝트 안의 것을 옮기거나 베껴 새 이름이 생기는 명령 */
export function movedParts(name: string, words: readonly EffectWord[]): { sources: readonly EffectWord[]; target: EffectWord } | null {
  if (!COPIERS.has(name) && name !== 'mv' && name !== 'ln') return null
  const { sources, target } = copyParts(words)
  return target && { sources, target }
}

export const isUnder = (path: string, base: string): boolean => {
  const relative = hostPath.relative(nameForm(base).toLowerCase(), nameForm(path).toLowerCase())
  return !hostPath.isAbsolute(relative) && relative.split(/[\\/]/)[0] !== '..'
}

/** 받은 파일의 속을 열지 않거나, 스스로 무엇을 열지 정하는 프로그램 (한계: docs/security-model.md) */
const LEAVES_CLOSED: ReadonlySet<string> = new Set('cd ls rm rmdir mkdir echo printf print true false : test [ pwd git gh npm npx pnpm yarn bun bunx make cargo go docker tree for'.split(' '))
export const opensArrived = (name: string, args: readonly EffectWord[]): boolean =>
  name === 'find' ? textsOf(args).some((arg) => /^-(?:exec|execdir|ok|okdir|fprint.*)$/.test(arg)) : !LEAVES_CLOSED.has(name) || (name === 'git' && ['apply', 'am'].includes(gitParts(args.map(first)).sub))
