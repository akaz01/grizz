// 같은 줄의 앞에서 새로 생기거나 바뀐 파일들. 판정할 때는 아직 없어서, 링크인지, 무엇이 적혔는지 볼 수 없다. (insideCommand.ts가 쓴다)
// 맥용 가지의 arrivals.ts와 같은 뜻이다. tar·unzip·degit은 이쪽에서 늘 묻는 명령이라 여기서 보지 않는다.
import { lstatSync } from 'node:fs'
import { win32 } from 'node:path'
import type { ShellCommand } from '../../shared/shellWords'
import { rememberedAnswer, spendLook } from './lookLimit'
import { lookablePath, type ProgramUse } from './optionSpec'
import { repositoryName } from './gitRules'
import { isSameOrInside } from './readOnlyCommand'
import { gitParts, isReader, programOf, type Program, type Scene } from './settingsTouch'

/** 받은 파일의 속을 열지 않거나, 스스로 무엇을 열지 정하는 프로그램 (한계: docs/security-model.md) */
const LEAVES_CLOSED: ReadonlySet<string> = new Set(
  `ls dir echo printf true false test [ pwd git gh npm npx pnpm yarn bun bunx make cargo go dotnet exit sleep mterm
   vitest jest mocha tsc eslint oxlint stylelint prettier playwright vite next nuxt astro turbo nx
   get-childitem gci write-output write-host test-path get-location start-sleep`.split(/\s+/)
)
/** 적은 이름을 새로 만들거나 지우는 것: 아직 없어도 되지만, 그 위의 폴더는 지금 있는 것이어야 한다 (받아 온 링크일 수 있다) */
const MAKES_OR_REMOVES: ReadonlySet<string> = new Set('rm rmdir rd del erase remove-item ri mkdir md touch tee new-item ni find'.split(' '))
const FOLDER_MAKERS: ReadonlySet<string> = new Set(['mkdir', 'md'])
/** 이미 있는 파일의 글을 바꾸지 않는 것 (git, gh, 스크립트는 바꿀 수 있다) */
const KEEPS_CONTENTS: ReadonlySet<string> = new Set([...LEAVES_CLOSED, ...'rm rmdir rd del erase remove-item ri mkdir md'.split(' ')].filter((name) => name !== 'git' && name !== 'gh'))
/** 다른 가지나 다른 사람의 파일이 지금 폴더에 들어오는 git 명령 */
const BRINGS_FILES: ReadonlySet<string> = new Set('clone submodule pull merge rebase cherry-pick revert checkout switch restore bisect worktree'.split(' '))

function bringsFiles({ name, args }: Program): boolean {
  if (name === 'gh') return args[1] === 'clone' || args[1] === 'checkout'
  if (name !== 'git') return false
  const { sub, rest } = gitParts(args)
  if (sub === 'stash') return ['pop', 'apply', 'branch'].includes(rest[0])
  if (sub === 'reset') return rest.some((arg) => /^--(?:hard|merge|keep)$/.test(arg))
  return BRINGS_FILES.has(sub) && !isMakingBranch(rest)
}

/** 지금 있는 곳에서 새 가지를 만들면 파일은 그대로다 */
const isMakingBranch = (rest: readonly string[]): boolean => rest.some((arg) => /^(?:-[bBcC]|--(?:create|force-create|orphan))$/.test(arg)) && rest.filter((arg) => !arg.startsWith('-')).length === 1

/** 이미 있는 파일의 글이 이 명령 뒤에 달라졌을 수 있는지 */
function mayChangeFiles(program: Program): boolean {
  if (isReader(program) || KEEPS_CONTENTS.has(program.name)) return false
  if (program.name !== 'git') return true
  const { sub, rest } = gitParts(program.args)
  if (sub === 'apply') return !rest.some((arg) => /^--(?:check|stat|numstat|summary)$/.test(arg))
  return !(['checkout', 'switch'].includes(sub) && isMakingBranch(rest))
}

/** 새로 받은 저장소가 놓이는 이름들: 적은 이름 그대로, 그리고 주소의 끝 이름 */
function clonedNames({ name, args }: Program): string[] {
  const { sub, rest } = name === 'gh' ? { sub: args[1], rest: args.slice(2) } : gitParts(args)
  if (sub !== 'clone' && sub !== 'submodule') return []
  return rest.filter((arg) => !arg.startsWith('-')).flatMap((arg) => [arg, repositoryName(arg)]).filter(Boolean)
}

const isThere = (path: string): boolean =>
  rememberedAnswer(`there\0${path}`, () => {
    spendLook(path)
    try {
      lstatSync(path)
      return true
    } catch {
      return false
    }
  })

export class NewArrivals {
  private readonly cloned: string[] = []
  private readonly written = new Set<string>()
  /** 이 줄에서 만든 폴더들 */
  private readonly made: string[] = []
  private hasBrought = false
  private hasChanged = false

  constructor(private readonly shell: Scene['shell']) {}

  private pathsOf(words: readonly string[], folders: readonly string[]): string[] {
    return words.flatMap((word) => folders.flatMap((folder) => lookablePath(folder, word.replace(/[\\/]?[^\\/]*[*?[{].*$/, '') || '.', this.shell) ?? []))
  }

  private isInCloned(path: string): boolean {
    return this.cloned.some((place) => isSameOrInside(place, path))
  }

  private isKnown(path: string): boolean {
    return isThere(path) || this.made.some((folder) => isSameOrInside(folder, path))
  }

  /** 그 이름을 만들거나 지우면 받아 온 링크 너머일 수 있는지. 받은 폴더째 지우는 것은 괜찮다 */
  private isUnsafeSpot(word: string, folders: readonly string[]): boolean {
    const isWild = /[*?[{]/.test(word)
    return this.pathsOf([word], folders).some((path) => (this.isInCloned(path) && (isWild || !this.cloned.includes(path))) || !this.isKnown(isWild ? path : win32.dirname(path)))
  }

  /** 앞에서 새로 생긴 것을 여는지 */
  isOpening(command: ShellCommand, use: ProgramUse | null, places: readonly string[]): boolean {
    const program = programOf(command.words)
    const folders = use?.folder === undefined ? places : places.map((folder) => win32.resolve(folder, use.folder ?? '.'))
    if (program.name === 'git' && gitParts(program.args).sub === 'apply' && (this.hasBrought || this.hasChanged || this.pathsOf(use?.words ?? [], folders).some((path) => this.written.has(path.toLowerCase())))) return true
    if (!this.hasBrought) return false
    if (command.files.some((file) => this.isUnsafeSpot(file, places))) return true
    if (!use || LEAVES_CLOSED.has(program.name) || (program.name === 'find' && isReader(program))) return false
    const isIn = folders.some((folder) => this.isInCloned(folder))
    if (MAKES_OR_REMOVES.has(program.name)) return use.words.some((word) => !word.startsWith('-') && (isIn || this.isUnsafeSpot(word, folders)))
    if (use.copies && this.isUnsafeSpot(use.copies.target, folders)) return true
    // 스크립트에 넘기는 말(migrate)은 파일이 아닐 수 있다
    const words = (use.copies?.sources ?? use.words).filter((word) => word !== '' && !word.startsWith('-') && (use.script === undefined || word === use.script || /[\\/]/.test(word)))
    return (use.deep?.length ?? 0) > 0 || (words.length > 0 && isIn) || this.pathsOf(words, folders).some((path) => this.isInCloned(path) || !this.isKnown(path))
  }

  /** 안의 일로 받아들인 명령이 남기는 것을 적어 둔다 */
  remember(command: ShellCommand, use: ProgramUse | null, places: readonly string[]): void {
    const program = programOf(command.words)
    const folders = use?.folder === undefined ? places : places.map((folder) => win32.resolve(folder, use.folder ?? '.'))
    if (bringsFiles(program)) {
      this.hasBrought = true
      this.cloned.push(...this.pathsOf(clonedNames(program), folders))
    }
    if (FOLDER_MAKERS.has(program.name)) this.made.push(...this.pathsOf(use?.words ?? [], folders))
    this.hasChanged ||= mayChangeFiles(program)
    const words = isReader(program) || program.name === 'git' ? [] : (use?.words ?? []).flatMap((word) => word.split(','))
    for (const path of [...this.pathsOf(command.files, places), ...this.pathsOf(words, folders)]) this.written.add(path.toLowerCase())
  }
}
