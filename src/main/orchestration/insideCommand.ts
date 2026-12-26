// 명령 한 줄이 프로젝트 폴더 안의 일인지 본다. 밖의 일이거나, 어디로 가는지 확실히 알 수 없으면 "모두 자동 수락"에서도 사용자에게 묻는다.
// 셸처럼 낱말로 나누고(shellWords.ts), 셸이 있을 폴더를 따라가며, 프로그램마다 경로일 수 있는 낱말(programRules.ts)이 안을 가리키는지(projectPlace.ts) 본다.
// 시작할 때부터 셸이 밖에 있으면 무엇이든 밖의 일이다.
import { statSync } from 'node:fs'
import { win32 } from 'node:path'
import type { ShellKind } from '../../shared/ipc'
import { readShellCommands, type ShellCommand, type ShellWord } from '../../shared/shellWords'
import { canTakePiped, cmdletOf, hasAttachedText, isBatch, programRule, takesPaths, type ProgramUse } from './programRules'
import { expandBraces, isInsideProject, isPathInside, isRepositoryAbove, isWordInside, leadsOutside, realLocation, type Places, type Where } from './projectPlace'
import { lookablePath } from './optionSpec'
import { couldMatch } from './readOnlyCommand'

/** 이보다 긴 명령은 사람이 본다 */
const MAX_LENGTH = 10_000
/** 따라가는 폴더 수. 넘으면 어디 있는지 모르는 것으로 본다 */
const MAX_PLACES = 20
const MOVES: Readonly<Record<ShellKind, readonly string[]>> = {
  gitbash: ['cd', 'pushd'],
  powershell: ['cd', 'sl', 'chdir', 'pushd', 'set-location', 'push-location'],
  cmd: ['cd', 'chdir', 'pushd']
}
/** 이 이름으로 시작하는 명령은 셸이 있는 폴더를 바꿀 수 있다 (cd.. 과 D: 도 PowerShell의 명령이다) */
const MOVER = /^(?:cd|chdir|pushd|popd|sl|set-location|push-location|pop-location|eval|source|\.|&|iex|invoke-expression)$|^(?:cd|chdir|pushd)[^\w-]|^[A-Za-z]:|^[$({]/i
const MOVE_WORD = /^(?:cd|chdir|pushd|popd|sl|set-location|push-location|pop-location|eval|source|iex|invoke-expression)$/i
/** 셸이 있는 폴더를 바꿀 수 있는 말 (사용자가 허락한, 읽을 수 없는 명령에서 찾는다) */
const MAY_MOVE = /(?:^|[^\w-])(?:cd|chdir|pushd|popd|sl|set-location|push-location|pop-location|eval|source|iex|invoke-expression)(?:$|[^\w-])|(?:^|[;&|({\n])\s*[.&]\s/i
/** 앞에 붙여도 프로그램이 하는 일이 바뀌지 않는 환경 변수 */
const PLAIN_VARIABLE = /^(?:NODE_ENV|CI|DEBUG|FORCE_COLOR|NO_COLOR|PORT|TZ|LANG|LC_ALL|RUST_BACKTRACE|RUST_LOG|PYTHONUNBUFFERED|PYTHONIOENCODING|HUSKY|VITE_\w+|NEXT_PUBLIC_\w+|REACT_APP_\w+|TEST_\w+)=/

const unique = (items: readonly string[]): string[] => [...new Set(items)]

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** 옮겨 갈 폴더로 적은 낱말 하나 (옵션은 폴더를 뜻하는 것만). 아니면 null */
function targetOf(args: readonly ShellWord[], shell: ShellKind): string | null {
  const names = args.map(({ text }) => text)
  if (/^(?:-(?:Literal)?Path)$/i.test(names[0] ?? '') && shell === 'powershell') names.shift()
  if (shell === 'cmd' && /^\/d$/i.test(names[0] ?? '')) names.shift()
  if (names[0] === '--' && shell === 'gitbash') names.shift()
  // 따옴표 없는 여러 낱말, cd -, cd +, 별표
  if (names.length !== 1 || names[0] === '' || /^[-+/]$|^-|[*?[\]]/.test(names[0])) return null
  return names[0]
}

/** 명령 하나를 끝낸 뒤 셸이 있을 곳들 */
interface Track {
  /** 다음 명령이 돌 수 있는 곳들 */
  now: readonly string[]
  /** 지금까지 있었을 수 있는 곳들 (옮기지 못했을 수 있다) */
  seen: readonly string[]
  /** 시작부터 있었던 곳 전부 (|| 뒤: 옮기기에 실패했을 때) */
  ever: readonly string[]
  /** 옮기기 말고 다른 일을 했다: 그 사이 폴더가 없어졌을 수 있다 */
  hasRun: boolean
}

/** Claude의 허락 설정 파일이나, 그 폴더 자신 */
const PERMISSION_PLACE = /[\\/]\.claude(?:$|[\\/]settings[^\\/]*$)/i

/** 별표까지 치면 .claude 폴더나 그 안의 settings*.json이 될 수 있는 이름인지 */
function namesPermissions(piece: string): boolean {
  const parts = piece.split(/[\\/]+/).filter((part) => part !== '' && part !== '.')
  return parts.some((part, index) => {
    if (!couldMatch(part.replace(/[. ]+$/, '').replace(/\[[^\]]*\]/g, '*'), '.claude')) return false
    const inner = parts[index + 1]?.replace(/\[[^\]]*\]/g, '*')
    // * 하나는 보통의 별표다: 뒤에 설정 파일의 이름이 올 때만
    if (inner === undefined) return !/^\*+$/.test(part)
    return /^settings/i.test(inner) || (/[*?]/.test(inner) && !/^\*+$/.test(part) && ['settings.json', 'settings.local.json'].some((name) => couldMatch(inner, name)))
  })
}

class Inspection {
  constructor(
    private readonly project: string,
    private readonly shell: ShellKind,
    /** 뒤에서 도는 묶음(&)이 있다: 그 안에서 옮긴 것은 이 셸에 남지 않는다 */
    private readonly hasBackground: boolean
  ) {}

  private where(places: readonly string[]): Where {
    return { project: this.project, places, shell: this.shell }
  }

  /** 옮긴 뒤의 자취. 밖으로 가거나 어디인지 모르면 null */
  move(track: Track, command: ShellCommand, next: ShellCommand | undefined): Track | null {
    // cmd의 cd는 있는 곳만 보여 준다
    if (this.shell === 'cmd' && command.words.length === 1 && command.files.length === 0) return track
    const target = targetOf(command.words.slice(1), this.shell)
    if (target === null || command.files.length > 0 || !isWordInside(target, this.where(track.now)) || !isPathInside(target, this.where(track.now))) return null
    if (this.shell === 'gitbash' && process.env.CDPATH && !/^(?:\.|[\\/]|[A-Za-z]:)/.test(target)) return null
    const path = this.shell === 'gitbash' ? target.replace(/^\/([a-z])(?=\/|$)/i, '$1:/') : target
    const full = track.now.map((folder) => win32.resolve(folder, path))
    const moved = unique(full.flatMap((folder) => [folder, realLocation(folder) ?? folder]))
    // 다른 셸에서 돌거나(| &), 앞이 성공하면 건너뛰어(||) 옮기지 않았을 수도 있다
    const isMaybe = this.hasBackground || command.joint === '|' || command.joint === '||' || next?.joint === '|'
    const ever = unique([...track.ever, ...moved])
    if (isMaybe) return { ...track, now: ever, seen: ever, ever }
    const isSure = !track.hasRun && full.every(isFolder)
    return { now: moved, seen: isSure ? moved : unique([...track.seen, ...moved]), ever, hasRun: track.hasRun }
  }

  /**
   * Claude의 허락 설정(.claude/settings*.json)이나 그 폴더째를 건드리는지.
   * 고치면 밖의 일이 앱에 오지 않게 될 수 있어, 프로젝트 안에 있어도 묻는다.
   */
  private touchesPermissions(command: ShellCommand, places: readonly string[]): boolean {
    const texts = [...command.words.map(({ text }) => text), ...command.files]
    return texts.some((text) =>
      (expandBraces(text) ?? [text]).some((name) =>
        name.split(/[\s=,;:"'@]+/).some((piece) => {
          if (!/[\\/.~*?[]/.test(piece)) return false
          if (namesPermissions(piece)) return true
          // 짧은 이름(CLAUDE~1)과 링크를 푼 실제 위치로도 본다
          return places.some((folder) => {
            const path = lookablePath(folder, piece, this.shell)
            return path !== null && PERMISSION_PLACE.test(realLocation(path) ?? '')
          })
        })
      )
    )
  }

  /** 옮기는 것이 아닌 명령 하나가 안의 일인지 */
  isInside(command: ShellCommand, places: readonly string[], piped: readonly (readonly ShellWord[])[]): boolean {
    const where = this.where(places)
    if (this.touchesPermissions(command, places) || places.some((folder) => /[\\/]\.claude$/i.test(realLocation(folder) ?? folder))) return false
    if (!command.files.every((file) => isWordInside(file, where) && isPathInside(file, where))) return false
    const words = this.shell === 'gitbash' ? this.withoutVariables(command.words, where) : command.words
    if (words === null) return false
    const [head, ...args] = words
    // 파일로 잇기만 한 것 (> a.txt)
    if (head === undefined) return command.words.length === 0
    // PowerShell에서 따옴표로 시작하면 명령이 아니라 글이다
    if (this.shell === 'powershell' && head.isQuoted) return false
    if (!this.isPassedWhole(head.text, args)) return false
    // 감싸지 않은 별표는 글 자리에 있어도 파일 이름으로 바뀐다
    if (!words.every((word) => !word.isExpanded || (isWordInside(word.text, where) && !word.text.startsWith('-')) || /^--[\w-]+=/.test(word.text))) return false
    if (this.shell === 'powershell' && piped.length > 0 && !this.canTake(head.text, piped, places)) return false
    const use = this.useOf(head.text, args, places)
    // 이름: 으로 시작하는 것은 PowerShell의 다른 저장소다 (사용자가 만든 드라이브 포함)
    if (use && this.shell === 'powershell' && cmdletOf(head.text) && use.words.some((word) => /^\w{2,}:/.test(word) && !/^https?:\/\//i.test(word))) return false
    return use !== null && this.isUseInside(use, places)
  }

  /** 앞의 결과를 받아도 되는지. 경로로 받으면 앞의 폴더에 있는 링크를 따라갈 수 있다 (ls a | ls) */
  private canTake(name: string, piped: readonly (readonly ShellWord[])[], places: readonly string[]): boolean {
    if (!canTakePiped(name, piped)) return false
    if (!takesPaths(name)) return true
    const folders = piped[0].slice(1).flatMap(({ text }) => (text.startsWith('-') ? [] : [text]))
    return ['.', ...folders].slice(folders.length > 0 ? 1 : 0).every((folder) => places.every((base) => !leadsOutside(win32.resolve(base, beforeWildcard(folder)), this.project)))
  }

  /** 앞에 붙은 이름=값 을 뗀다. 모르는 이름이면 null */
  private withoutVariables(words: readonly ShellWord[], where: Where): readonly ShellWord[] | null {
    const at = words.findIndex(({ text }) => !/^[A-Za-z_]\w*\+?=/.test(text))
    const variables = at < 0 ? words : words.slice(0, at)
    if (!variables.every(({ text }) => PLAIN_VARIABLE.test(text) && isWordInside(text.slice(text.indexOf('=') + 1), where))) return null
    return at < 0 ? [] : words.slice(at)
  }

  /** 인자가 프로그램에 그대로 전해지는지: PowerShell은 " 를, cmd는 & % 등을 다시 읽는다 */
  private isPassedWhole(name: string, args: readonly ShellWord[]): boolean {
    if (isBatch(name, this.shell) && args.some(({ text }) => /[&|<>^%"\n]/.test(text))) return false
    if (this.shell !== 'powershell' || cmdletOf(name)) return true
    // 따옴표 없는 -k1..\\a 는 -k1 과 ..\\a 로 쪼개 넘긴다
    if (args.some(({ text, isQuoted }) => !isQuoted && /^-[A-Za-z].*\./.test(text))) return false
    // 5.1은 빈 글을 빼고 넘기고, 쉼표로 시작하는 낱말의 쉼표를 뗀다
    return !args.some(({ text }) => text === '' || text.startsWith(',') || text.includes('"') || (/\s/.test(text) && text.endsWith('\\')))
  }

  private useOf(name: string, args: readonly ShellWord[], places: readonly string[]): ProgramUse | null {
    const place = { shell: this.shell, project: this.project, places, isLocal: false }
    if (this.shell === 'cmd' && hasAttachedText(name)) return null
    if (!/[\\/]/.test(name)) return programRule(name, this.shell)?.(args, place) ?? null
    // 프로젝트 안의 실행 파일이나 스크립트. cmd는 / 를 옵션의 시작으로 읽는다
    if (this.shell === 'cmd' && name.includes('/')) return null
    const where = this.where(places)
    if (/[*?[\]]/.test(name) || !isWordInside(name, where) || !isPathInside(name, where)) return null
    const base = win32.basename(name).replace(/\.ps1$/i, '')
    const rule = programRule(base, this.shell === 'powershell' ? 'gitbash' : this.shell)
    if (rule) return rule(args, { ...place, isLocal: true })
    // 설치된 꾸러미 가운데 모르는 도구는 받은 명령을 실행해 줄 수도 있다
    if (places.some((folder) => /[\\/]node_modules[\\/]/i.test(win32.resolve(folder, name)))) return null
    const isThere = places.every((folder) => ['', '.exe', '.cmd', '.bat', '.ps1'].some((end) => isFile(win32.resolve(folder, this.shell === 'gitbash' ? name.replace(/^\/([a-z])\//i, '$1:/') : name) + end)))
    return isThere ? { words: args.map(({ text }) => text) } : null
  }

  private isUseInside(use: ProgramUse, places: readonly string[]): boolean {
    if (use.folder !== undefined && !isPathInside(use.folder, this.where(places))) return false
    const from = use.folder === undefined ? places : places.map((folder) => win32.resolve(folder, use.folder as string))
    const where = this.where(from)
    if (!use.words.every((word) => isWordInside(word, where)) || !this.isSafeTogether(use.words, from)) return false
    // npm run 은 스크립트를 package.json이 있는 폴더에서 돌린다: 거기에서 본 인자도 안이어야 한다
    if (use.alsoFrom && !use.words.every((word) => isWordInside(word, this.where(use.alsoFrom ?? [])))) return false
    // 저장소가 프로젝트보다 위 폴더에서 시작하면, git은 프로젝트 밖의 파일까지 다룬다
    if (use.repository === 'changes' && from.some((folder) => isRepositoryAbove(folder, this.project))) return false
    return (use.deep ?? []).every((folder) => from.every((base) => !leadsOutside(win32.resolve(base, beforeWildcard(folder)), this.project, use.skipsModules)))
  }

  /**
   * 위로 가는 인자(..)가 있으면, 다른 인자가 "여기서 실행하라"는 폴더일 수 있다 (make -C .. ../x, make -C C:/work/shop ../x).
   * 그 폴더에서 보아도 안이어야 한다.
   */
  private isSafeTogether(words: readonly string[], places: readonly string[]): boolean {
    const upward = words.filter((word) => /(?:^|[\\/=:])\.\.(?:[\\/]|$)/.test(word))
    if (upward.length === 0) return true
    const plain = (word: string): string => word.replace(/^--?[\w-]+[=:]/, '')
    const bases = words.filter((word) => upward.includes(word) || /^(?:[A-Za-z]:)?[\\/]/.test(plain(word)))
    return bases.every((word) => {
      const path = this.shell === 'gitbash' ? plain(word).replace(/^\/([a-z])(?=\/|$)/i, '$1:/') : plain(word)
      const folders = places.map((folder) => win32.resolve(folder, path)).filter(isFolder)
      return folders.length === 0 || upward.every((other) => other === word || isWordInside(other, this.where(folders)))
    })
  }
}

function beforeWildcard(path: string): string {
  const parts = path.split(/[\\/]/)
  const first = parts.findIndex((part) => /[*?[]/.test(part))
  return first < 0 ? path : parts.slice(0, first).join('/') || '.'
}

export interface CommandReading {
  isInside: boolean
  /** 명령이 끝난 뒤 셸이 있을 수 있는 곳들 (대화창의 셸은 다음 명령에도 거기에 남는다) */
  places: Places
  /** 옮기는 것을 뺀 명령들과, 저마다 돌 수 있는 곳들 (안의 일일 때만) */
  steps?: readonly CommandStep[]
}

export interface CommandStep {
  words: readonly ShellWord[]
  places: readonly string[]
}

/** 명령 한 줄을 읽는다. places: 지금 셸이 있을 수 있는 폴더들 */
export function readCommandPlace(command: string, shell: ShellKind, places: Places, project: string): CommandReading {
  if (places === null || places.length === 0 || !places.every((folder) => win32.isAbsolute(folder) && isInsideProject(project, folder))) return { isInside: false, places }
  const commands = command.length > MAX_LENGTH ? null : readShellCommands(command, shell)
  if (!commands || commands.length === 0) return { isInside: false, places }
  const inspection = new Inspection(project, shell, commands.some(({ isBackground }) => isBackground))
  let track: Track = { now: places, seen: places, ever: places, hasRun: false }
  let piped: (readonly ShellWord[])[] = []
  const steps: CommandStep[] = []
  for (const [index, current] of commands.entries()) {
    const { joint, words } = current
    if (joint !== '&&') track = { ...track, now: joint === '||' ? track.ever : track.seen }
    piped = joint === '|' ? [...piped, commands[index - 1].words] : []
    if (MOVES[shell].includes(words[0]?.text.toLowerCase())) {
      const moved = inspection.move(track, current, commands[index + 1])
      if (!moved) return { isInside: false, places }
      track = moved
      continue
    }
    if (!inspection.isInside(current, track.now, piped)) return { isInside: false, places }
    steps.push({ words, places: track.now })
    track = { ...track, hasRun: true }
  }
  // 명령이 실패하면 옮긴 것이 남지 않으므로 전에 있던 곳도 함께 본다. 옮기기만 한 명령은 옮긴 곳만
  const after = track.hasRun ? unique([...places, ...track.seen]) : track.seen
  return { isInside: true, places: after.length > MAX_PLACES ? null : after, steps }
}

function homeFrom(command: string, shell: ShellKind, project: string): Places {
  const reading = readCommandPlace(command, shell, [project], project)
  return reading.isInside ? reading.places : null
}

/** 사용자가 허락한 명령을 실행한 뒤 셸이 있을 수 있는 곳들. 밖으로 옮겼을 수 있으면 null(모른다) */
export function placesAfter(command: string, shell: ShellKind, places: Places, project: string): Places {
  const reading = readCommandPlace(command, shell, places, project)
  if (reading.isInside) return reading.places
  const commands = readShellCommands(command, shell)
  // 읽을 수 없으면 숨긴 글자(c\d, "c"d, c`d)를 벗기고, 변수로 시작하는 명령이 있는지까지 본다
  const bare = command.replace(/["'`\\^]/g, '')
  // 앞에 다른 말이 붙을 수 있다: command cd .., X=1 cd .., if …; then cd ..
  const canMove = commands ? commands.some(({ words }) => MOVER.test(words[0]?.text ?? '') || words.some(({ text }) => MOVE_WORD.test(text))) : MAY_MOVE.test(bare) || /(?:^|[;&|({\n])\s*(?:\$|[A-Za-z]:(?:[\s;&|]|$))/.test(bare)
  if (!canMove) return places
  // 전체 경로로 프로젝트 안에 돌아왔으면 어디 있었든 다시 안다
  const target = commands?.length === 1 && MOVES[shell].includes(commands[0].words[0]?.text.toLowerCase()) ? targetOf(commands[0].words.slice(1), shell) : null
  return target !== null && /^(?:[A-Za-z]:[\\/]|\/[A-Za-z](?:\/|$))/.test(target) ? homeFrom(command, shell, project) : null
}
