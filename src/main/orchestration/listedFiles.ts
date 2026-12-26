// 찾은 파일을 다른 명령에 넘길 때(find -exec, find … | xargs) 어떤 파일이 넘어갈 수 있는지.
import { existsSync } from 'node:fs'
import { hostPath } from '../hostPath'
import { first, gitParts, isOption, skipsOf, splitExcluded, textsOf, type EffectWord } from './commandWords'
import type { TreeRules } from './linkReach'

export interface Listing {
  /** 찾기 시작하는 곳들. 비었으면 지금 폴더 */
  tops: readonly EffectWord[]
  rules: Pick<TreeRules, 'names' | 'skips' | 'isHidingDots' | 'isShallow' | 'findsLinks'>
}

const isGlobText = (text: string): boolean => /[*?[]/.test(text)

const isNot = (text: string | undefined): boolean => text === '!' || text === '-not'
const isOr = (text: string): boolean => /^(?:-or?|,)$/.test(text)
const NAME_TEST = /^-i?name$/
const PATH_TEST = /^-i?(?:whole)?path$/

/** 괄호 밖에 적은 조건들 */
function outsideParens(texts: readonly string[]): string[] {
  let depth = 0
  return texts.filter((text) => {
    if (text === ')') depth -= 1
    const isOuter = depth === 0 && text !== ')'
    if (text === '(') depth += 1
    return isOuter && text !== '('
  })
}

/** -o 로 나눈 조건들 */
const branchesOf = (texts: readonly string[]): string[][] => texts.reduce<string[][]>((all, text) => (isOr(text) ? [...all, []] : [...all.slice(0, -1), [...(all.at(-1) ?? []), text]]), [[]])

/** find가 내놓을 이름과 들어가지 않는 폴더. 확실히 아는 모양만 받고, 나머지는 모든 이름이 나온다고 본다 */
function findRules(texts: readonly string[]): Listing['rules'] {
  const outer = outsideParens(texts)
  const hasOuterOr = outer.some(isOr)
  // -not -path './x/*' 만 그 속을 모두 뺀다. (-not -name x 는 x 라는 이름 하나만 뺀다) -o 가 있으면 한쪽에만 걸린다
  const denied = hasOuterOr ? [] : outer.filter((text, index) => PATH_TEST.test(outer[index - 1] ?? '') && isNot(outer[index - 2]) && text.endsWith('/*'))
  const isPlainOnly = !hasOuterOr && outer.some((text, index) => text === '-type' && /^[fd]$/.test(outer[index + 1] ?? '') && !isNot(outer[index - 1]))
  const branches = branchesOf(texts).map((branch) => ({
    names: branch.filter((_text, index) => NAME_TEST.test(branch[index - 1] ?? '') && !isNot(branch[index - 2])),
    pruned: branch.filter((_text, index) => NAME_TEST.test(branch[index - 1] ?? '') || PATH_TEST.test(branch[index - 1] ?? '')),
    // 이름만으로 빼는 것이라야 그 폴더를 늘 뺀다
    isPrune: /^\(?\n?-(?:i?name|i?(?:whole)?path)\n[^\n]+(?:\n-type\nd)?\n?\)?\n-prune$/.test(branch.join('\n')),
    hasPrune: branch.includes('-prune')
  }))
  const kept = branches.filter(({ isPrune }) => !isPrune)
  const isUnclear = texts.some((text, index) => text === '(' && isNot(texts[index - 1])) || kept.some(({ names, hasPrune }) => names.length === 0 || hasPrune)
  return { names: isUnclear ? null : kept.flatMap(({ names }) => names), skips: skipsOf([...denied, ...branches.filter(({ isPrune }) => isPrune).flatMap(({ pruned }) => pruned)]), findsLinks: !isPlainOnly }
}

function findListing(words: readonly EffectWord[]): Listing {
  const from = words.findIndex((word) => !/^-(?:[HLPEXsd]+|f)$/.test(first(word)))
  const rest = from < 0 ? [] : words.slice(from)
  const end = rest.findIndex((word) => /^[-(!)]/.test(first(word)))
  const texts = rest.slice(end < 0 ? rest.length : end).map(first)
  const actions = texts.flatMap((text, index) => (/^-(?:exec|execdir|ok|okdir|delete)$/.test(text) ? [index] : []))
  // 첫 실행 뒤에 -o 가 더 있으면 뒤의 실행은 다른 조건을 따른다
  const isOrLater = actions.length > 0 && texts.slice(actions[0]).some(isOr)
  return { tops: end < 0 ? rest : rest.slice(0, end), rules: isOrLater ? { names: null } : findRules(texts.slice(0, actions[0])) }
}

/** --include=*.ts, -g '*.ts', -g '!dist' */
function searchListing(name: string, words: readonly EffectWord[]): Listing {
  const { kept, excluded } = splitExcluded(name, words)
  const option = name === 'rg' ? /^(?:-g|--glob|--iglob)$/ : /^--include$/
  const isValue = (index: number): boolean => index > 0 && option.test(first(kept[index - 1]))
  const given = kept.flatMap((word, index) => (isValue(index) ? word.alts : /^--(?:include|i?glob)=/.test(first(word)) ? word.alts.map((alt) => alt.slice(alt.indexOf('=') + 1)) : []))
  const names = given.filter((text) => !text.startsWith('!')).map((text) => text.split('/').at(-1) ?? text)
  return {
    tops: kept.filter((word, index) => !isOption(word) && !isValue(index)),
    rules: {
      names: names.length > 0 ? names : null,
      skips: skipsOf([...excluded, ...given.filter((text) => text.startsWith('!'))]),
      isHidingDots: name !== 'grep' && !kept.some((word) => /^(?:--hidden|-\.|-uu+|--unrestricted)$/.test(first(word))),
      findsLinks: false
    }
  }
}

function gitListing(words: readonly EffectWord[], folders: readonly string[]): Listing | null {
  const { sub, rest } = gitParts(textsOf(words))
  const isNaming = /^(?:diff|show|log|whatchanged|diff-tree|diff-index|ls-tree)$/.test(sub) && rest.includes('--name-only')
  if (sub !== 'ls-files' && sub !== 'grep' && !isNaming) return null
  const plain = rest.filter((text) => !text.startsWith('-'))
  const patterns = plain.filter(isGlobText).map((text) => text.split('/').at(-1) ?? text)
  const tops = plain.filter((text) => !isGlobText(text) && folders.some((folder) => existsSync(hostPath.resolve(folder, text))))
  return { tops: tops.map((text) => ({ alts: [text], isGlob: false })), rules: { names: patterns.length > 0 && tops.length === 0 ? patterns : null } }
}

/** paths: 경로일 수 있는 인자 (찾을 글을 뺀 것). 이름을 내놓는 명령이 아니면 null */
export function listingOf(name: string, args: readonly EffectWord[], paths: readonly EffectWord[], folders: readonly string[]): Listing | null {
  if (name === 'find') return findListing(args)
  if (name === 'git') return gitListing(args, folders)
  if (name === 'grep' || name === 'rg') return searchListing(name, paths)
  if (name === 'ls') return { tops: paths.filter((word) => !isOption(word)), rules: { isShallow: !args.some((word) => /^-[A-Za-z]*R/.test(first(word))), isHidingDots: true } }
  if (name !== 'fd') return null
  const { kept, excluded } = splitExcluded(name, args)
  const isHidingDots = !args.some((word) => /^(?:-[A-Za-z]*[Hu]|--hidden|--unrestricted)/.test(first(word)))
  return { tops: kept.filter((word) => !isOption(word)).slice(1), rules: { skips: skipsOf(excluded), isHidingDots } }
}
