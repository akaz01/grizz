// 같은 줄의 앞에서 새로 생기거나 바뀐 파일들. 판정할 때는 아직 없어서, 링크인지, 무엇이 적혔는지 볼 수 없다. (insideCommand.ts가 쓴다)
// 맥용 가지의 arrivals.ts와 같은 뜻이다. tar·unzip·degit은 이쪽에서 늘 묻는 명령이라 여기서 보지 않는다.
import { lstatSync, readFileSync } from 'node:fs'
import { win32 } from 'node:path'
import type { ShellCommand, ShellWord } from '../../shared/shellWords'
import { rememberedAnswer, spendLook } from './lookLimit'
import { lookablePath, type ProgramUse } from './optionSpec'
import { repositoryName } from './gitRules'
import { looser, splitList } from './projectPlace'
import { couldMatch, isSameOrInside } from './readOnlyCommand'
import { gitParts, isReader, programOf, type Program, type Scene } from './settingsTouch'
import { cmdletOf, takesPaths } from './windowsRules'

/** 받은 파일의 속을 열지 않거나, 스스로 무엇을 열지 정하는 프로그램 (한계: docs/security-model.md) */
const LEAVES_CLOSED: ReadonlySet<string> = new Set(
  `ls dir echo printf true false test [ pwd git gh npm npx pnpm yarn bun bunx make cargo go dotnet exit sleep mterm
   vitest jest mocha tsc eslint oxlint stylelint prettier playwright vite next nuxt astro turbo nx
   get-childitem gci write-output write-host test-path get-location start-sleep`.split(/\s+/)
)
const REMOVES: ReadonlySet<string> = new Set('rm rmdir rd del erase remove-item ri find'.split(' '))
const MAKES: ReadonlySet<string> = new Set('mkdir md touch tee new-item ni set-content sc add-content ac out-file tee-object'.split(' '))
const FOLDER_MAKERS: ReadonlySet<string> = new Set(['mkdir', 'md'])
/** 이미 있는 파일의 글을 바꾸지 않는 것 (git, gh, 스크립트는 바꿀 수 있다) */
const KEEPS_CONTENTS: ReadonlySet<string> = new Set([...LEAVES_CLOSED, ...'rm rmdir rd del erase remove-item ri mkdir md'.split(' ')].filter((name) => name !== 'git' && name !== 'gh'))
/** 화면에 보여 주기만 하는 것: 받은 폴더 속을 가리켜도 묻지 않는다 */
const ONLY_SHOWS: ReadonlySet<string> = new Set('ls dir echo printf true false test [ pwd exit sleep mterm get-childitem gci write-output write-host test-path get-location start-sleep'.split(' '))
/** 다른 가지나 다른 사람의 파일이 지금 폴더에 들어오는 git 명령 */
const BRINGS_FILES: ReadonlySet<string> = new Set('clone submodule pull merge rebase cherry-pick revert checkout switch restore bisect worktree'.split(' '))

/** 지금 있는 파일들만 적었는지: 되돌려도 새 이름이 생기지 않는다 (없는 이름이나 폴더는 색인에서 새로 꺼내질 수 있다) */
const areFilesThere = (names: readonly string[], folders: readonly string[]): boolean => names.length > 0 && names.every((name) => folders.every((folder) => isFileThere(win32.resolve(folder, name))))

function bringsFiles({ name, args }: Program, folders: readonly string[]): boolean {
  if (name === 'gh') return args[1] === 'clone' || args[1] === 'checkout' || (args[0] === 'repo' && args.some((arg) => /^(?:--clone|-[A-Za-z]*c)/.test(arg)))
  if (name !== 'git') return false
  const { sub, rest } = gitParts(args)
  if (sub === 'stash') return ['pop', 'apply', 'branch'].includes(rest[0])
  if (sub === 'reset') return rest.some((arg) => /^--(?:hard|merge|keep)$/.test(arg))
  const end = rest.indexOf('--')
  if (sub === 'checkout' && end >= 0 && !rest.slice(0, end).some((arg) => !arg.startsWith('-')) && areFilesThere(rest.slice(end + 1), folders)) return false
  if (sub === 'restore' && !rest.some((arg) => /^(?:-[A-Za-z]*s|--source)/.test(arg)) && areFilesThere(rest.filter((arg) => !arg.startsWith('-')), folders)) return false
  return BRINGS_FILES.has(sub) && !isMakingBranch(rest)
}

/**
 * git이 이 저장소에 링크를 만들 수 없는지. Windows의 git은 저장소를 만들 때 이 값을 적어 두고(보통 false), 링크를 글 파일로 꺼낸다.
 * 다른 설정이 뒤집을 수 있거나(include, worktreeConfig) 읽지 못하면 만들 수 있다고 본다. 이 값을 바꾸는 명령은 늘 묻는다 (gitRules.ts)
 */
const cannotMakeLinks = (folder: string): boolean =>
  rememberedAnswer(`symlinks\0${folder}`, () => {
    for (let current = win32.resolve(folder); ; current = win32.dirname(current)) {
      spendLook(current)
      try {
        const config = readFileSync(win32.join(current, '.git', 'config'), 'utf8')
        return forbidsLinks(config)
      } catch {
        if (isThere(win32.join(current, '.git')) || win32.dirname(current) === current) return false
      }
    }
  })

/** [core] 아래에 symlinks = false 가 꼭 한 번 있을 때만 믿는다: 값 없이 적거나(true), 설명을 붙이거나, 줄을 이은 것은 git이 다르게 읽을 수 있다 */
function forbidsLinks(config: string): boolean {
  if (/\[\s*include|worktreeconfig|\\\s*$/im.test(config)) return false
  const lines = config.split(/\r?\n/)
  const at = lines.flatMap((line, index) => (/symlinks/i.test(line) ? [index] : []))
  if (at.length !== 1 || !/^\s*symlinks\s*=\s*false\s*$/i.test(lines[at[0]])) return false
  const section = lines.slice(0, at[0]).filter((line) => /^\s*\[/.test(line)).pop() ?? ''
  return /^\s*\[core\]\s*$/i.test(section)
}

/** 지금 있는 곳에서 새 가지를 만들면 파일은 그대로다. (-- 가 있으면 그 뒤의 -b 는 파일 이름이고, 가지를 만드는 것이 아니다) */
const isMakingBranch = (rest: readonly string[]): boolean => !rest.includes('--') && rest.some((arg) => /^(?:-[bBcC]|--(?:create|force-create|orphan))$/.test(arg)) && rest.filter((arg) => !arg.startsWith('-')).length === 1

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
  const { sub, rest } = name === 'gh' ? { sub: args[1] === 'checkout' ? '' : 'clone', rest: args.slice(2) } : gitParts(args)
  if (sub !== 'clone' && !(sub === 'submodule' && rest[0] === 'add')) return []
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

const isFileThere = (path: string): boolean => {
  spendLook(path)
  try {
    return lstatSync(path).isFile()
  } catch {
    return false
  }
}

const WILDCARD = /[*?[{]/

export class NewArrivals {
  private readonly cloned: string[] = []
  private readonly written = new Set<string>()
  /** 이 줄에서 만든 폴더들 */
  private readonly made: string[] = []
  /** 다른 가지의 파일이 들어왔고, 그 가운데 링크가 있을 수 있다 */
  private mayHaveLinks = false
  private hasChanged = false
  /** 이 줄에서 저장소를 새로 만들었다: 그 설정은 아직 볼 수 없다 */
  private hasMadeRepository = false

  constructor(private readonly shell: Scene['shell']) {}

  private pathsOf(words: readonly string[], folders: readonly string[]): string[] {
    return words.flatMap((given) => splitList(given, this.shell) ?? [given]).flatMap((word) => folders.flatMap((folder) => lookablePath(folder, word.replace(/[\\/]?[^\\/]*[*?[{].*$/, '') || '.', this.shell) ?? []))
  }

  private isInCloned(path: string): boolean {
    return this.cloned.some((place) => isSameOrInside(place, path))
  }

  private isKnown(path: string): boolean {
    return isThere(path) || this.made.some((folder) => isSameOrInside(folder, path))
  }

  /** 받은 폴더의 속인지 (받은 폴더 자신은 아니다: 그 자리는 이 줄이 정했다) */
  private isPastCloned(path: string): boolean {
    return this.isInCloned(path) && !this.cloned.some((place) => win32.relative(place, path) === '')
  }

  /** 짧은 이름(LONGRE~1)으로 부르면 받은 폴더인지 알 수 없다 */
  private isShortName(word: string, folders: readonly string[]): boolean {
    return this.cloned.length > 0 && /~[0-9]/.test(word) && this.pathsOf([word], folders).some((path) => !isThere(path))
  }

  /** 별표가 받은 폴더나, 받아 온 링크의 이름에 맞을 수 있는지. isRemoving: 별표에 맞은 것 자신을 지우는 것은 괜찮다 */
  private isWildOpening(word: string, folders: readonly string[], isRemoving: boolean): boolean {
    return (splitList(word, this.shell) ?? [word]).some((path) => {
      const parts = path.split(/[\\/]+/).filter(Boolean)
      const at = parts.findIndex((part) => WILDCARD.test(part))
      if (at < 0 || (isRemoving && at === parts.length - 1)) return false
      if (this.mayHaveLinks) return true
      return this.pathsOf([path], folders).some((base) => this.cloned.some((place) => isSameOrInside(base, place) && couldMatch(looser(parts[at]), win32.relative(base, place).split('\\')[0])))
    })
  }

  /** 지금 없어서, 받아 온 링크일 수 있는지 */
  private isMissing(path: string): boolean {
    return this.mayHaveLinks && !this.isInCloned(path) && !this.isKnown(path)
  }

  /** 그 이름을 지우면 받아 온 링크 너머일 수 있는지. 링크나 받은 폴더 자신을 지우는 것은 괜찮다 */
  private isUnsafeRemoval(word: string, folders: readonly string[]): boolean {
    const isWild = WILDCARD.test(word)
    return this.pathsOf([word], folders).some((path) => (this.isInCloned(path) && (isWild || this.isPastCloned(path))) || this.isMissing(isWild ? path : win32.dirname(path)))
  }

  /** 그 이름에 쓰거나 만들면 받아 온 링크 너머일 수 있는지 */
  private isUnsafeWrite(word: string, folders: readonly string[]): boolean {
    return this.pathsOf([word], folders).some((path) => this.isInCloned(path) || this.isMissing(path))
  }

  /** 앞에서 새로 생긴 것을 여는지 */
  isOpening(command: ShellCommand, use: ProgramUse | null, places: readonly string[], piped: readonly (readonly ShellWord[])[]): boolean {
    const program = programOf(command.words)
    const folders = use?.folder === undefined ? places : places.map((folder) => win32.resolve(folder, use.folder ?? '.'))
    if (program.name === 'git' && gitParts(program.args).sub === 'apply' && (this.hasChanged || this.pathsOf(use?.words ?? [], folders).some((path) => this.written.has(path.toLowerCase())))) return true
    if (!this.mayHaveLinks && this.cloned.length === 0) return false
    if (command.files.some((file) => this.isUnsafeWrite(file, places))) return true
    if (!use || ONLY_SHOWS.has(program.name) || (program.name === 'find' && isReader(program))) return false
    // 스크립트에 넘기는 말(migrate)은 파일이 아닐 수 있다
    // 옵션에 붙인 값(--outDir=t/l)과, 파이프로 넘겨받은 목록의 폴더도 경로다
    const listed = this.shell === 'powershell' && piped.length > 0 && cmdletOf(program.name) && takesPaths(program.name, piped) ? piped[0].slice(1).map(({ text }) => text) : []
    const values = [...(use.copies?.sources ?? use.words), ...listed].map((word) => /^--?[\w-]+=(.*)$/s.exec(word)?.[1] ?? word)
    const words = values.filter((word) => word !== '' && !word.startsWith('-') && (use.script === undefined || word === use.script || /[\\/]/.test(word)))
    // 받은 폴더 속의 폴더나 지금 없는 폴더에서 도는 것: 링크 너머의 스크립트를 실행할 수 있다
    if (folders.some((folder) => this.isPastCloned(folder) || this.isMissing(folder)) || words.some((word) => this.isShortName(word, folders))) return true
    if (words.some((word) => this.isWildOpening(word, folders, REMOVES.has(program.name) || LEAVES_CLOSED.has(program.name)))) return true
    if (LEAVES_CLOSED.has(program.name)) {
      // git이 아닌 것은 적은 폴더의 스크립트를 실행할 수 있다 (make -C sub/l)
      const runsThere = program.name !== 'git' && program.name !== 'gh'
      return this.pathsOf(words, folders).some((path) => this.isPastCloned(path)) || (runsThere && this.pathsOf(words.filter((word) => /[\\/]/.test(word)), folders).some((path) => this.isMissing(path)))
    }
    const isIn = folders.some((folder) => this.isInCloned(folder))
    if (REMOVES.has(program.name)) return words.some((word) => isIn || this.isUnsafeRemoval(word, folders))
    if (MAKES.has(program.name)) return words.some((word) => isIn || this.isUnsafeWrite(word, folders))
    if (use.copies && this.isUnsafeWrite(use.copies.target, folders)) return true
    if ((use.deep ?? []).length > 0 && (this.mayHaveLinks || this.pathsOf(use.deep ?? [], folders).some((path) => this.cloned.some((place) => isSameOrInside(path, place) || isSameOrInside(place, path))))) return true
    return (words.length > 0 && isIn) || this.pathsOf(words, folders).some((path) => this.isInCloned(path) || this.isMissing(path))
  }

  /** 안의 일로 받아들인 명령이 남기는 것을 적어 둔다 */
  remember(command: ShellCommand, use: ProgramUse | null, places: readonly string[]): void {
    const program = programOf(command.words)
    const folders = use?.folder === undefined ? places : places.map((folder) => win32.resolve(folder, use.folder ?? '.'))
    if (program.name === 'git' && gitParts(program.args).sub === 'init') this.hasMadeRepository = true
    if (bringsFiles(program, folders)) {
      const cloned = this.pathsOf(clonedNames(program), folders)
      this.cloned.push(...cloned)
      // 하위 저장소는 저마다 설정이 따로다
      const isOther = this.hasMadeRepository || (program.name === 'git' && gitParts(program.args).sub === 'submodule')
      this.mayHaveLinks ||= cloned.length === 0 && (isOther || !folders.every(cannotMakeLinks))
    }
    if (FOLDER_MAKERS.has(program.name)) this.made.push(...this.pathsOf(use?.words ?? [], folders))
    this.hasChanged ||= mayChangeFiles(program)
    const words = isReader(program) || program.name === 'git' ? [] : (use?.words ?? []).flatMap((word) => word.split(','))
    for (const path of [...this.pathsOf(command.files, places), ...this.pathsOf(words, folders)]) this.written.add(path.toLowerCase())
  }
}
