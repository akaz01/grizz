// 프로젝트 안의 경로만 적었어도 물어야 하는 명령: 링크를 따라 밖을 베끼거나, 묻는 규칙을 정하는 설정을 고치거나, 방금 받아 온 파일을 여는 것.
import { readdirSync, statSync } from 'node:fs'
import { foldName, hostPath, realPathOf } from '../hostPath'
import { fetchedPlaces, isUnder, movedParts, opensArrived } from './arrivals'
import { COPIERS, copyParts, first, isOption, skipsOf, splitExcluded, textsOf, withoutProgram, type EffectWord } from './commandWords'
import { copiesTree, followsLinks, MAX_TREE_ENTRIES, treeLeaves, type TreeRules } from './linkReach'
import { listingOf } from './listedFiles'
import { expandGlob } from './macPlaces'
import { SHELLS, WRAPPERS } from './outsideNames'
import type { Budget } from './projectBounds'
import { onlyReads, usesOnlyNames } from './readingCommands'
import { appliesPatch, gitTouchesSettings, isSettingsName, isSettingsPath, patchNames, patchTouchesSettings, readPatch } from './settingsPlaces'

export interface Effect {
  name: string
  /** 명령의 모든 인자 */
  args: readonly EffectWord[]
  /** 경로일 수 있는 인자 (커밋 글과 찾을 글을 뺀 것) */
  paths: readonly EffectWord[]
  /** 읽고 쓰는 파일 (< > 뒤) */
  files: readonly EffectWord[]
  /** 코드로 실행하는 글 (python <<EOF) */
  code: readonly string[]
  /** 표준 입력으로 넣는 글 */
  input: string | null
}

/** 같은 줄의 앞에서 새로 생긴 곳. leaves: 그 속에 밖을 가리키는 링크가 있을 수 있는지 */
interface Arrival {
  path: string
  leaves: () => boolean
}

/** 앞에서 받은 글을 거르기만 하는 grep (… | grep -v test |) */
const isFilter = ({ name, args, paths }: Effect): boolean => /^(?:[ef]?grep|rg)$/.test(name) && !textsOf(args).some((arg) => /^-[A-Za-z]*[rR]|^--(?:recursive|dereference)/.test(arg)) && paths.every(isOption)

const HERE: EffectWord = { alts: ['.'], isGlob: false }
/** 글에 든 경로 조각들. (이름=값, a:b, 코드 속의 따옴표) */
const piecesOf = (text: string): string[] => [...new Set([text, ...text.split(/[\s"'`;|&(){}<>=,:]+/)])].filter((piece) => piece && piece.length < 1_024)

export class CommandEffects {
  private readonly budget: Budget = { left: MAX_TREE_ENTRIES }
  private readonly known = new Map<string, boolean>()
  private readonly listed = new Map<string, ReadonlySet<string>>()
  private arrivals: readonly Arrival[] = []
  /** 같은 줄의 앞에서 쓴 파일과 그 글 (모르면 null) */
  private readonly written = new Map<string, string | null>()

  constructor(private readonly projectPath: string) {}

  /** 한 줄의 명령을 차례로 넣는다. pipe: 이 명령에 글을 넘겨주는 앞의 명령들 */
  mustAsk(effects: readonly Effect[], files: readonly EffectWord[], folders: readonly string[], pipe: readonly Effect[]): boolean {
    if (this.changesSettings(files, folders) || this.opensNew(files, folders)) return true
    const isAsking = effects.some((effect, index) => !WRAPPERS.has(effect.name) && (this.effectAsks(effect, folders) || this.passedAsks(effect, effects.slice(0, index), pipe, folders)))
    if (!isAsking) this.remember(effects, files, folders)
    return isAsking
  }

  private effectAsks(effect: Effect, folders: readonly string[]): boolean {
    const { name, code } = effect
    const args = textsOf(effect.args)
    const { kept, excluded } = splitExcluded(name, effect.paths)
    if (opensArrived(name, effect.args) && this.opensArrivals(effect, kept, folders)) return true
    if (name === 'git' && gitTouchesSettings(args)) return true
    if (appliesPatch(name, args) && this.patchAsks(effect, folders)) return true
    // 맨 위 폴더에 바로 풀면 .claude 같은 설정이 함께 들어올 수 있다
    if (fetchedPlaces(name, args)?.some((place) => !SHELLS.has(name) && folders.some((folder) => this.isTop(hostPath.resolve(folder, place))))) return true
    if (this.treeAsks(name, args, kept, excluded, folders)) return true
    if (onlyReads(name, args)) return false
    // sh -c 의 속은 따로 본다 (outsideCommand.ts)
    if (SHELLS.has(name) && args.some((arg) => /^-[A-Za-z]*c$/.test(arg))) return false
    return folders.some((folder) => this.isSettings(folder, '.')) || this.changesSettings(this.changedWords(name, effect.args, kept, folders), folders) || code.some((text) => this.textNames(text, folders))
  }

  /** 그 명령이 고칠 수 있는 자리의 낱말들 */
  private changedWords(name: string, args: readonly EffectWord[], kept: readonly EffectWord[], folders: readonly string[]): readonly EffectWord[] {
    if (name === 'find') return args.filter((_word, index) => index > 0 && /^-(?:fprint.*|fls)$/.test(first(args[index - 1])))
    if (!COPIERS.has(name)) return withoutProgram(name, kept)
    const { sources, target } = copyParts(kept)
    if (!target) return []
    // 폴더에 넣으면 그 안에 같은 이름이 생긴다
    const isFolderTarget = textsOf([target]).some((text) => /(?:^|\/)\.{0,2}\/?$/.test(text) || folders.some((folder) => isFolder(hostPath.resolve(folder, text))))
    const made = isFolderTarget ? sources.map((word) => ({ ...word, alts: word.alts.map((alt) => hostPath.basename(alt)).filter((base) => base !== '.') })) : []
    return [target, ...made]
  }

  /** find -exec 나 xargs 로 넘겨받은 파일들을 열거나 고쳐도 되는지 */
  private passedAsks(effect: Effect, before: readonly Effect[], pipe: readonly Effect[], folders: readonly string[]): boolean {
    const args = textsOf(effect.args)
    if (effect.name === 'find' && args.includes('-delete')) {
      // 빈 폴더만 지운다
      if (/(?:^| )-type d -empty -delete$/.test(args.join(' ')) && !args.includes('-o')) return false
      return this.listsAny(effect, folders, { findsSettings: true, findsLinks: false })
    }
    const givers = [...before.filter(({ name }) => name === 'find'), ...(before.some(({ name }) => name === 'xargs') ? pipe.filter((giver, index) => index === 0 || !isFilter(giver)) : [])]
    if (givers.length === 0) return false
    const isOpening = !usesOnlyNames(effect.name)
    const needs = { findsSettings: !onlyReads(effect.name, args), findsLinks: isOpening }
    return (isOpening && givers.some((giver) => this.opensNew(giver.paths, folders))) || givers.some((giver) => this.listsAny(giver, folders, needs))
  }

  private listsAny(giver: Effect, folders: readonly string[], needs: { findsSettings: boolean; findsLinks: boolean }): boolean {
    const listing = listingOf(giver.name, giver.args, giver.paths, folders)
    if (!listing) return false
    const findsLinks = needs.findsLinks && listing.rules.findsLinks !== false
    return this.anyTree(listing.tops, folders, { ...listing.rules, findsSettings: needs.findsSettings, findsLinks, entersGit: true })
  }

  private treeAsks(name: string, args: readonly string[], kept: readonly EffectWord[], excluded: readonly string[], folders: readonly string[]): boolean {
    const rules = { isFollowing: followsLinks(name, args), findsSettings: copiesTree(name, args), skips: skipsOf(excluded) }
    if (!rules.isFollowing && !rules.findsSettings) return false
    return this.anyTree(COPIERS.has(name) ? copyParts(kept).sources : kept.filter((word) => !isOption(word)), folders, rules)
  }

  /** 찾는 명령은 폴더를 적지 않으면 지금 폴더를 본다 */
  private anyTree(words: readonly EffectWord[], folders: readonly string[], rules: Omit<TreeRules, 'projectPath' | 'folder'>): boolean {
    return folders.some((folder) =>
      (words.length > 0 ? words : [HERE]).some(({ alts, isGlob }) =>
        alts.some((alt) => {
          const tops = isGlob ? expandGlob(alt, folder) : [alt]
          return tops === null || tops.some((top) => treeLeaves(hostPath.resolve(folder, top), { ...rules, projectPath: this.projectPath, folder }, this.budget))
        })
      )
    )
  }

  /** 앞에서 새로 생긴 파일을 여는지: 적힌 경로, 코드 속의 글, 그 폴더에서 도는 것 */
  private opensArrivals(effect: Effect, kept: readonly EffectWord[], folders: readonly string[]): boolean {
    if (this.arrivals.length === 0) return false
    const words = withoutProgram(effect.name, kept)
    const isRecursive = followsLinks(effect.name, textsOf(effect.args)) || copiesTree(effect.name, textsOf(effect.args))
    const isIn = words.some((word) => !isOption(word)) && this.arrivals.some(({ path, leaves }) => folders.some((folder) => isUnder(folder, path)) && leaves())
    return isIn || this.opensNew([...words, ...effect.code.map((text) => ({ alts: [text], isGlob: false }))], folders, isRecursive)
  }

  private opensNew(words: readonly EffectWord[], folders: readonly string[], isRecursive = false): boolean {
    if (this.arrivals.length === 0) return false
    const targets = words.flatMap(({ alts, isGlob }) =>
      alts.flatMap(piecesOf).flatMap((piece) => folders.map((folder) => ({ path: hostPath.resolve(folder, isGlob ? piece.replace(/[^/]*[*?[].*$/, '') || '.' : piece), isWide: isGlob || isRecursive })))
    )
    return this.arrivals.some((arrival) => targets.some(({ path, isWide }) => isUnder(path, arrival.path) || (isWide && isUnder(arrival.path, path))) && arrival.leaves())
  }

  private remember(effects: readonly Effect[], files: readonly EffectWord[], folders: readonly string[]): void {
    const resolved = (texts: readonly string[]): string[] => texts.flatMap((text) => folders.map((folder) => hostPath.resolve(folder, text)))
    for (const { name, args, paths, input } of effects) {
      const texts = textsOf(args)
      const fetched = fetchedPlaces(name, texts)
      if (fetched) this.arrivals = [...this.arrivals, ...resolved(fetched).map((path) => ({ path, leaves: () => true }))]
      const moved = movedParts(name, splitExcluded(name, paths).kept)
      // 옮긴 뒤에는 원래 자리에 없지만, 판정할 때는 아직 그 자리에 있다
      if (moved) this.arrivals = [...this.arrivals, ...resolved(textsOf([moved.target])).map((path) => ({ path, leaves: () => this.anyTree(moved.sources, folders, { findsLinks: true }) }))]
      if (!onlyReads(name, texts) && !appliesPatch(name, texts)) for (const path of resolved(textsOf(paths).flatMap(piecesOf))) this.written.set(path, null)
      const isTyped = name === 'cat' && input !== null && paths.length === 0 && files.length === 1
      if (!appliesPatch(name, texts)) for (const path of resolved(textsOf(files))) this.written.set(path, isTyped ? input : null)
    }
  }

  /** 무엇을 고치는 패치인지 볼 수 없거나, 설정을 고치는 패치인지 */
  private patchAsks({ name, args, files, input }: Effect, folders: readonly string[]): boolean {
    const names = [...patchNames(name, textsOf(args)), ...textsOf(files)]
    const texts = names.map((text) => {
      const paths = folders.map((folder) => hostPath.resolve(folder, text))
      const fresh = paths.filter((path) => this.written.has(path)).map((path) => this.written.get(path) ?? null)
      if (fresh.includes(null)) return null
      const found = [...fresh, ...paths.map(readPatch)].filter((found) => found !== null)
      return found.length > 0 ? found.join('\n') : null
    })
    const all = input === null ? texts : [...texts, input]
    return all.length === 0 || all.some((text) => text === null || patchTouchesSettings(text))
  }

  private changesSettings(words: readonly EffectWord[], folders: readonly string[]): boolean {
    return words.some(({ alts, isGlob }) => alts.some((alt) => (isGlob ? this.globNames(alt, folders) : this.textNames(alt, folders))))
  }

  /** 점으로 시작하는 이름은 별표에 점을 적었을 때만 맞는다 */
  private globNames(pattern: string, folders: readonly string[]): boolean {
    if (!/(?:^|\/)\./.test(pattern.replace(/^(?:\.\/)+/, ''))) return false
    return /[[\]]/.test(pattern) || folders.some((folder) => expandGlob(pattern, folder)?.some((path) => this.isSettings(folder, path)) !== false)
  }

  private textNames(text: string, folders: readonly string[]): boolean {
    return piecesOf(text).some((piece) => folders.some((folder) => this.isSettings(folder, piece)))
  }

  /** 그 폴더에 없는 이름으로 시작하면 링크를 거칠 수 없으니 글자만 본다. (코드의 낱말마다 링크를 풀면 느리다) */
  private isPlainWord(folder: string, text: string): boolean {
    if (/[\\/.~:]/.test(text) || isSettingsName(text)) return false
    const names = this.listed.get(folder) ?? namesIn(folder)
    this.listed.set(folder, names)
    return !names.has(foldName(text))
  }

  private isSettings(folder: string, path: string): boolean {
    if (this.isPlainWord(folder, path) && !this.isInSettings(folder)) return false
    const key = `${folder}\0${path}`
    const known = this.known.get(key) ?? isSettingsPath(this.projectPath, folder, path)
    this.known.set(key, known)
    return known
  }

  private isInSettings(folder: string): boolean {
    const known = this.known.get(folder) ?? isSettingsPath(this.projectPath, folder, '.')
    this.known.set(folder, known)
    return known
  }

  private isTop(path: string): boolean {
    return isUnder(this.projectPath, realPathOf(path) ?? path) || isUnder(realPathOf(this.projectPath) ?? this.projectPath, realPathOf(path) ?? path)
  }
}

function namesIn(folder: string): ReadonlySet<string> {
  try {
    return new Set(readdirSync(folder).map(foldName))
  } catch {
    return new Set()
  }
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}
