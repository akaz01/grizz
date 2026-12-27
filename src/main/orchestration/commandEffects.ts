// 프로젝트 안의 경로만 적었어도 물어야 하는 명령: 링크를 따라 밖을 베끼거나, 묻는 규칙을 정하는 설정을 고치거나, 방금 받아 온 파일을 여는 것.
import { lstatSync, statSync } from 'node:fs'
import { hostPath, realPathOf } from '../hostPath'
import { fetchedPlaces, isUnder, looksOnly, movedParts, namesMade, opensArrived, savesUnknownName, takesPlaces } from './arrivals'
import { COPIERS, copyParts, first, isOption, shellProgram, skipsOf, splitExcluded, textsOf, withoutProgram, type EffectWord } from './commandWords'
import { FolderNames } from './folderNames'
import { formOf, isFormUnder, LineHistory } from './lineHistory'
import { copiesTree, followsLinks, treeLeaves, type TreeRules } from './linkReach'
import { listingOf } from './listedFiles'
import { expandGlob } from './macPlaces'
import { isInterpreter, REMOVERS, SHELLS, WRAPPERS } from './outsideNames'
import { patchLeaves } from './patchReach'
import { landsInside } from './projectBounds'
import { onlyReads, usesOnlyNames } from './readingCommands'
import { appliesPatch, gitTouchesSettings, isInGit, isSettingsName, isSettingsPath, patchNames, patchTouchesSettings, readPatch } from './settingsPlaces'
import { removalsOf } from './settingsRemoval'
import { changesTree, globPassesInside, globPassesMissing, openedNames, passesInside, passesMissing, pathsIn, workFolder } from './treeChanges'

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
  /** 그 글에 값을 모르는 변수가 있는지 */
  isUnsure?: boolean
}

/** 파일의 내용을 바꾸지 않거나, 무엇을 바꾸는지 따로 보는 명령: 뒤의 패치 파일은 그대로다 */
const KEEPS_FILES: ReadonlySet<string> = new Set('cd mkdir rm rmdir rimraf trash echo printf print export sleep : true false done fi esac'.split(' '))
/** 프로젝트에 적힌 일을 돌리는 도구. 그 일이 어떤 파일을 고치는지는 볼 수 없다 (한계: docs/security-model.md) */
const RUNS_PROJECT: ReadonlySet<string> = new Set('npm npx pnpm yarn bun bunx make cargo go'.split(' '))

/** 앞에서 받은 글을 거르기만 하는 grep (… | grep -v test |) */
const isFilter = ({ name, args, paths }: Effect): boolean => /^(?:[ef]?grep|rg)$/.test(name) && !textsOf(args).some((arg) => /^-[A-Za-z]*[rR]|^--(?:recursive|dereference)/.test(arg)) && paths.every(isOption)

/** sh -c 의 속은 따로 보고, 거기서 일어난 일은 같은 기록에 남는다 (outsideCommand.ts) */
const runsText = (name: string, args: readonly string[]): boolean => SHELLS.has(name) && shellProgram(args).isText
const isFindDelete = (name: string, args: readonly string[]): boolean => name === 'find' && args.includes('-delete')

const HERE: EffectWord = { alts: ['.'], isGlob: false }
/** 붙여 쓴 짧은 옵션의 값: -o.npmrc, -Ct/l */
const bareValue = (piece: string): string[] => (/^-[A-Za-z]+\./.test(piece) ? [piece.replace(/^-[A-Za-z]+/, '')] : /^-[A-Za-z][^/]*\//.test(piece) ? [piece.slice(2)] : [])
/** 글에 든 경로 조각들. (이름=값, a:b, 코드 속의 따옴표) */
const piecesOf = (text: string): string[] =>
  [...new Set([text, ...text.split(/[\s"'`;|&(){}<>=,:]+/)].flatMap((piece) => [piece, ...bareValue(piece)]))].filter((piece) => piece && piece.length < 1_024)

export class CommandEffects {
  private readonly known = new Map<string, boolean>()
  private readonly names = new FolderNames()

  constructor(
    private readonly projectPath: string,
    readonly history: LineHistory = new LineHistory()
  ) {}

  /** 한 줄의 명령을 차례로 넣는다. pipe: 이 명령에 글을 넘겨주는 앞의 명령들 */
  mustAsk(effects: readonly Effect[], files: readonly EffectWord[], folders: readonly string[], pipe: readonly Effect[]): boolean {
    if (this.changesSettings(files, folders) || this.opensNew(files, folders) || this.missesAny(files, folders, true)) return true
    const isAsking = effects.some((effect, index) => (WRAPPERS.has(effect.name) ? this.changesSettings(wrapperFiles(effect), folders) : this.effectAsks(effect, folders) || this.passedAsks(effect, effects.slice(0, index), pipe, folders)))
    if (!isAsking) this.remember(effects, files, folders)
    return isAsking
  }

  private effectAsks(effect: Effect, folders: readonly string[]): boolean {
    const { name, code } = effect
    const args = textsOf(effect.args)
    if (runsText(name, args)) return false
    const { kept, excluded } = splitExcluded(name, effect.paths)
    if (opensArrived(name, effect.args) && this.opensArrivals(effect, kept, folders)) return true
    if (this.passesUnseen(effect, kept, folders)) return true
    if (savesUnknownName(name, args) || this.removesSettings(name, effect.args, folders)) return true
    if (this.namesAny(namesMade(name, args), folders) || this.linksOut(name, args, kept, folders)) return true
    if (name === 'git' && gitTouchesSettings(args)) return true
    if (appliesPatch(name, args) && this.patchAsks(effect, folders)) return true
    // 맨 위 폴더에 바로 풀면 .claude 같은 설정이 함께 들어올 수 있고, .claude.git 을 받으면 .claude 라는 폴더가 된다
    if (fetchedPlaces(name, args)?.some((place) => folders.some((folder) => this.isTop(hostPath.resolve(folder, place)) || this.isSettings(folder, place)))) return true
    if (this.treeAsks(name, args, kept, excluded, folders)) return true
    if (onlyReads(name, args)) return false
    return folders.some((folder) => this.isSettings(folder, '.')) || this.changesSettings(this.changedWords(name, effect.args, kept, folders), folders) || code.some((text) => this.textNames(text, folders))
  }

  private namesAny(names: readonly string[], folders: readonly string[]): boolean {
    return names.some((name) => folders.some((folder) => this.isSettings(folder, name)))
  }

  /** 링크나 파일을 .git 속에 넣거나, 놓이는 자리에서 풀면 밖을 가리키는 상대 링크를 만드는지 */
  private linksOut(name: string, args: readonly string[], kept: readonly EffectWord[], folders: readonly string[]): boolean {
    const moved = movedParts(name, kept)
    if (!moved) return false
    const targets = textsOf([moved.target]).flatMap((text) => folders.map((folder) => ({ folder, full: hostPath.resolve(folder, text), isInto: text.endsWith('/') })))
    if (targets.some(({ full }) => isInGit(this.projectPath, full))) return true
    if (name !== 'ln' || !args.some((arg) => /^-[A-Za-z]*s|^--symbolic$/.test(arg))) return false
    // ln -s 하나 는 지금 폴더에 만든다
    const places = moved.sources.length === 0 ? folders : targets.map(({ full, isInto }) => (isInto || isFolder(full) ? full : hostPath.dirname(full)))
    const sources = textsOf(moved.sources.length === 0 ? [moved.target] : moved.sources)
    return sources.some((source) => !hostPath.isAbsolute(source) && places.some((place) => !landsInside(this.projectPath, place, source)))
  }

  /** 그 명령이 고칠 수 있는 자리의 낱말들 */
  private changedWords(name: string, args: readonly EffectWord[], kept: readonly EffectWord[], folders: readonly string[]): readonly EffectWord[] {
    if (name === 'find') return args.filter((_word, index) => index > 0 && /^-(?:fprint.*|fls)$/.test(first(args[index - 1])))
    // sed의 w파일 은 붙여 쓸 수 있다
    if (name === 'sed') return [...kept, { isGlob: false, alts: textsOf(args).flatMap((text) => [...text.matchAll(/[wW](\.[^\s;}]+)/g)].map((found) => found[1])) }]
    if (!COPIERS.has(name)) return withoutProgram(name, kept)
    const { sources, target } = copyParts(kept)
    if (!target) return []
    // 폴더에 넣으면 그 안에 같은 이름이 생긴다
    const isFolderTarget = textsOf([target]).some((text) => /(?:^|\/)\.{0,2}\/?$/.test(text) || folders.some((folder) => isFolder(hostPath.resolve(folder, text))))
    const keepsParents = textsOf(args).some((arg) => /^--parents?$/.test(arg))
    // 점으로 시작하는 별표(.m*)는 베낄 것이 있는 곳에서 펼친다
    const namesOf = ({ alts, isGlob }: EffectWord): readonly string[] => (isGlob ? alts.flatMap((alt) => (/(?:^|\/)\.[^/]*$/.test(alt) ? folders.flatMap((folder) => expandGlob(alt, folder) ?? ['.claude']) : [])) : alts)
    const made = isFolderTarget ? sources.map((word) => ({ isGlob: false, alts: namesOf(word).map((alt) => (keepsParents ? alt : hostPath.basename(alt))).filter((base) => base !== '.') })) : []
    return [target, ...made]
  }

  /** find -exec 나 xargs 로 넘겨받은 파일들을 열거나 고쳐도 되는지 */
  private passedAsks(effect: Effect, before: readonly Effect[], pipe: readonly Effect[], folders: readonly string[]): boolean {
    const args = textsOf(effect.args)
    if (isFindDelete(effect.name, args)) {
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
    // 찾을 것이 없으면 훑지 않는다: 큰 폴더에서는 다 보지 못해 괜히 묻게 된다
    if (!needs.findsSettings && !findsLinks) return false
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
          return tops === null || tops.some((top) => treeLeaves(hostPath.resolve(folder, top), { ...rules, projectPath: this.projectPath, folder }, this.history.budget))
        })
      )
    )
  }

  /** 폴더째 지우거나 옮기는 것 속에 설정이 있는지 */
  private removesSettings(name: string, words: readonly EffectWord[], folders: readonly string[]): boolean {
    return folders.some((folder) => {
      const removals = removalsOf(name, words, folder, this.projectPath, (pattern) => expandGlob(pattern, folder))
      return removals === null || removals.some(({ top, ...rules }) => treeLeaves(top, { ...rules, projectPath: this.projectPath, folder, findsSettings: true }, this.history.budget))
    })
  }

  /** 아직 볼 수 없는 폴더(방금 받은 것의 속, git이 새로 만들 수 있는 폴더)를 지나는지: 밖을 가리키는 링크일 수 있다 */
  private passesUnseen({ name, args, code }: Effect, kept: readonly EffectWord[], folders: readonly string[]): boolean {
    const { arrivals, hasNewTree } = this.history
    if ((arrivals.length === 0 && !hasNewTree) || (looksOnly(name) && name !== 'ls')) return false
    const texts = textsOf(args)
    const places = folders.map((folder) => workFolder(name, texts, folder))
    const isRemoving = /^(?:rm|rmdir|mkdir)$/.test(name) || REMOVERS.has(name) || isFindDelete(name, texts)
    const words = kept.filter((word) => !isOption(word))
    const formsOf = (list: readonly string[], from = folders): string[] => list.flatMap((text) => from.map((folder) => formOf(hostPath.resolve(folder, text))))
    const globs = isRemoving ? textsOf(words.filter((word) => word.isGlob)).flatMap((text) => formsOf([text]).map((form) => (text.endsWith('/') ? form + hostPath.sep : form))) : []
    // gh 의 --body 같은 글 속의 낱말은 경로가 아니다
    const pieces = !takesPlaces(name) ? [] : texts.flatMap((text) => (name === 'gh' && /\s/.test(text) ? [text, text.slice(text.indexOf('=') + 1)] : piecesOf(text)))
    // 받은 폴더로 들어가 도구를 돌리는 것(cd t && npm install)은 묻지 않는다. 위로 올라가거나 전체 경로로 적은 것은 본다
    const isInArrival = (folder: string): boolean => arrivals.some(({ form }) => isFormUnder(formOf(folder), form))
    const namedForms = [...formsOf(pieces, folders.filter((folder) => !isInArrival(folder))), ...formsOf(pieces.filter((piece) => piece.split(/[\\/]/).includes('..') || hostPath.isAbsolute(piece)), folders.filter(isInArrival))]
    const targets = [
      ...namedForms.map((form) => ({ form, isSlashed: true })),
      ...(looksOnly(name) ? [] : places.map((place) => ({ form: formOf(place), isSlashed: true }))),
      ...(isRemoving ? textsOf(words).flatMap((text) => folders.map((folder) => ({ form: formOf(hostPath.resolve(folder, text)), isSlashed: /[\\/]$/.test(text) }))) : [])
    ]
    const isInside = arrivals.some(({ form, leaves }) => (targets.some((target) => passesInside(form, target.form, target.isSlashed)) || globs.some((glob) => globPassesInside(form, glob))) && leaves())
    if (isInside || !hasNewTree) return isInside
    if (places.some((place) => passesMissing(this.projectPath, place, '.', true))) return true
    if (!isRemoving && !opensArrived(name, args) && name !== 'ls' && name !== 'find') return false
    const opened = openedNames(name, texts, textsOf(words)).map((text) => ({ alts: [text], isGlob: false }))
    return this.missesAny([...kept, ...code.map((text) => ({ alts: [text], isGlob: false }))], folders) || this.missesAny(opened, folders, true)
  }

  /** 지금 없는 폴더를 지나는 낱말이 있는지. isLast: 마지막 이름이 없는 것까지 */
  private missesAny(words: readonly EffectWord[], folders: readonly string[], isLast = false): boolean {
    if (!this.history.hasNewTree) return false
    const misses = (text: string, isGlob: boolean, folder: string): boolean =>
      isGlob ? globPassesMissing(this.projectPath, folder, text) : pathsIn(text).some((path) => passesMissing(this.projectPath, folder, path, isLast && path === text))
    return words.filter((word) => !isOption(word) || first(word).includes('=')).some(({ alts, isGlob }) => alts.some((text) => folders.some((folder) => misses(text, isGlob, folder))))
  }

  /** 앞에서 새로 생긴 파일을 여는지: 적힌 경로, 코드 속의 글, 그 폴더에서 도는 것 */
  private opensArrivals(effect: Effect, kept: readonly EffectWord[], folders: readonly string[]): boolean {
    const { arrivals } = this.history
    if (arrivals.length === 0) return false
    const words = withoutProgram(effect.name, kept)
    const isRecursive = followsLinks(effect.name, textsOf(effect.args)) || copiesTree(effect.name, textsOf(effect.args))
    const isIn = words.some((word) => !isOption(word)) && arrivals.some(({ form, leaves }) => folders.some((folder) => isFormUnder(formOf(folder), form)) && leaves())
    return isIn || this.opensNew([...words, ...effect.code.map((text) => ({ alts: [text], isGlob: false }))], folders, isRecursive)
  }

  private opensNew(words: readonly EffectWord[], folders: readonly string[], isRecursive = false): boolean {
    const { arrivals } = this.history
    if (arrivals.length === 0) return false
    const targets = words.flatMap(({ alts, isGlob }) =>
      alts.flatMap(piecesOf).flatMap((piece) => folders.map((folder) => ({ form: formOf(hostPath.resolve(folder, isGlob ? piece.replace(/[^/]*[*?[].*$/, '') || '.' : piece)), isWide: isGlob || isRecursive })))
    )
    return arrivals.some((arrival) => targets.some(({ form, isWide }) => isFormUnder(form, arrival.form) || (isWide && isFormUnder(arrival.form, form))) && arrival.leaves())
  }

  private remember(effects: readonly Effect[], files: readonly EffectWord[], folders: readonly string[]): void {
    const { history } = this
    const resolved = (texts: readonly string[]): string[] => texts.flatMap((text) => folders.map((folder) => hostPath.resolve(folder, text)))
    for (const { name, args, paths, input, isUnsure } of effects) {
      const texts = textsOf(args)
      const fetched = fetchedPlaces(name, texts)
      if (fetched) history.addArrivals(resolved(fetched), () => true)
      const moved = movedParts(name, name === 'git' ? args : splitExcluded(name, paths).kept)
      // 옮긴 뒤에는 원래 자리에 없지만, 판정할 때는 아직 그 자리에 있다
      if (moved) history.addArrivals(resolved(textsOf([moved.target])), () => this.anyTree(moved.sources, folders, { findsLinks: true, movesLinks: name !== 'ln' }))
      history.hasNewTree ||= changesTree(name, texts, (path) => folders.every((folder) => isFile(hostPath.resolve(folder, path))))
      if (runsText(name, texts) || appliesPatch(name, texts)) continue
      if (!onlyReads(name, texts)) {
        if (!KEEPS_FILES.has(name) && !WRAPPERS.has(name) && (fetched || !RUNS_PROJECT.has(name) || (isInterpreter(name) && input !== null))) history.changeFiles()
        for (const path of resolved(textsOf(paths).flatMap(piecesOf))) history.write(path, null)
      }
      const isTyped = name === 'cat' && input !== null && !isUnsure && paths.length === 0 && files.length === 1
      for (const file of files) for (const path of resolved(file.alts)) history.write(path, isTyped ? input : null, file.isAppended)
    }
    // 별표로 적은 파일은 어느 것에 쓰는지 모른다
    if (files.some((file) => file.isGlob)) history.changeFiles()
  }

  /** 무엇을 고치는 패치인지 볼 수 없거나, 설정이나 프로젝트 밖을 고치는 패치인지 */
  private patchAsks({ name, args, files, input, isUnsure }: Effect, folders: readonly string[]): boolean {
    const options = textsOf(args)
    if (options.includes('--unsafe-paths') || isUnsure) return true
    const names = [...new Set([...patchNames(name, options), ...textsOf(files)])]
    const texts = names.map((text) => {
      const paths = folders.map((folder) => hostPath.resolve(folder, text))
      const fresh = paths.map((path) => this.history.textAt(path)).filter((found) => found !== undefined)
      if (fresh.includes(null) || this.history.patchText < 0) return null
      const found = [...fresh, ...paths.map(readPatch)].filter((found) => found !== null)
      this.history.patchText -= found.reduce((sum, text) => sum + text.length, 0)
      return found.length > 0 ? found.join('\n') : null
    })
    const all = input === null ? texts : [...texts, input]
    // patch -d 폴더
    const given = options.flatMap((arg, index) => (/^(?:-d|--directory)$/.test(options[index - 1] ?? '') ? [arg] : /^(?:-d.|--directory=)/.test(arg) ? [arg.replace(/^(?:-d|--directory=)/, '')] : []))
    const places = [...folders, ...folders.flatMap((folder) => given.map((path) => hostPath.resolve(folder, path)))]
    if (all.length === 0 || all.some((text) => text === null || patchTouchesSettings(text) || patchLeaves(text, this.projectPath, places, name === 'patch'))) return true
    for (const text of all) this.history.apply(text ?? '')
    return false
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

  private isSettings(folder: string, path: string): boolean {
    // 그 폴더에 없는 이름은 링크를 거칠 수 없으니 글자만 본다
    if (!isSettingsName(path) && this.names.lacks(folder, path) && !this.isInSettings(folder)) return false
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

/** 감싸는 명령이 스스로 쓰는 파일: script 파일, time -o 파일 */
function wrapperFiles({ name, args }: Effect): readonly EffectWord[] {
  if (name === 'script') return args.filter((word) => !isOption(word)).slice(0, 2)
  return name === 'time' ? args.filter((word, index) => /^(?:-[A-Za-z]*o|--output)$/.test(args[index - 1] ? first(args[index - 1]) : '') || /^(?:-[A-Za-z]*o.|--output=)/.test(first(word))) : []
}

function isFile(path: string): boolean {
  try {
    return lstatSync(path).isFile()
  } catch {
    return false
  }
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}
