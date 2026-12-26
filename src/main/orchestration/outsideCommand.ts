// zsh·bash 명령이 프로젝트 폴더 밖을 건드리는지: 낱말로 나눠(shellLine.ts) 폴더 이동을 따라가며 하나씩 본다. 모르면 밖으로 본다.
import { existsSync, statSync } from 'node:fs'
import type { ShellKind } from '../../shared/ipc'
import { IS_MAC } from '../../shared/platform'
import { hostPath } from '../hostPath'
import { CommandEffects, type Effect } from './commandEffects'
import { FolderNames } from './folderNames'
import { runsInput, shellProgram } from './commandWords'
import { hidesCommands, innerCommands, sqlitePlaces, variableCommands } from './innerCommands'
import type { LineHistory } from './lineHistory'
import { BRANCHES, givesOnlyNames, isInterpreter, isOutsideCall, LEADS, REMOVERS, runnerPlaces, SHELLS, WRAPPERS } from './outsideNames'
import { globLeaves, isInsideProject, landsInside, MAX_ENTRIES, pathOf, type Budget } from './projectBounds'
import { readShellLine, type Doubt, type Simple, type Step, type Word } from './shellLine'

/** 이보다 긴 명령은 보지 않고 묻는다 (판정하는 동안 앱이 멈추지 않게) */
export const MAX_COMMAND = 20_000
const MAX_WORDS = 2_000
const MAX_FOLDERS = 16
/** sh -c 안의 sh -c */
const MAX_DEPTH = 3
const MOVES: ReadonlySet<string> = new Set(['cd', 'chdir', 'pushd'])
const ASSIGNMENT = /^[A-Za-z_]\w*=/
const LOOPS: ReadonlySet<string> = new Set(['for', 'foreach', 'while', 'until', 'repeat', 'select'])
/** 셸을 옮기지 않거나, 옮기는지 셸마다 다르다 */
const APART: readonly string[] = ['|', '|&', '&', '&|', '&!']
/** 글을 나누고 잇는 데 쓰는 '/' */
const SLASH_JOINS = /(?:split|join)\(\s*(['"`])\/\1\s*\)|(['"])\/\2\.join/g
/** 코드가 경로를 만들어 내거나 홈 폴더를 찾거나 다른 명령을 부르는 모양 */
const BLIND_CODE = /homedir|expanduser|Path\.home|environ|getenv|process\.env\.(?:HOME|USERPROFILE|TE?MP)|\$ENV|fromCharCode|b64|base64|atob|\\x|\\u|\\[0-7]{2}|child_process|subprocess|system\s*\(|popen|getline/i
/** 뒤의 값이 글인 옵션: 커밋 글, 제목, 찾을 글 */
const TEXT_OPTIONS: Readonly<Record<string, RegExp>> = {
  git: /^(?:-[a-z]*m|--message|--grep|--author|--format|--pretty|-S|-G)$/,
  gh: /^(?:-b|--body|-t|--title|-n|--notes|-m)$/,
  cut: /^-d$/,
  awk: /^-F$/,
  sort: /^-t$/
}
/** 인자가 모두 글인 명령 */
const TALKERS: ReadonlySet<string> = new Set(['echo', 'printf', 'expr', 'tr', 'print', ':', 'true', 'false'])
const SEARCHERS: ReadonlySet<string> = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag'])
/** 첫 인자가 짧은 프로그램인 명령 */
const PROGRAMS: ReadonlySet<string> = new Set(['awk', 'gawk', 'sed', 'jq', 'yq'])

export interface Reach {
  isOutside: boolean
  /** 명령이 끝난 뒤 셸이 있을 수 있는 폴더들 */
  folders: readonly string[]
}
interface Call {
  name: string
  args: readonly Word[]
}
interface Place {
  projectPath: string
  shell: ShellKind
}

const first = (word: Word): string => word.alts[0]
const unique = (items: readonly string[]): string[] => [...new Set(items)]
const nameOf = (text: string): string => (text.split(/[\\/]/).at(-1) ?? '').toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '')

/** 실행되는 명령들: 앞의 이름=값과 if·then을 건너뛰고, env·xargs·find -exec 뒤의 것도 찾는다 */
function callsIn(words: readonly Word[]): Call[] {
  let at = 0
  while (at < words.length) {
    const text = first(words[at])
    // function 이름 {, repeat 3
    if (text === 'function') at = Math.max(at + 1, words.findIndex((word) => first(word) === '{') + 1)
    else if (text === 'repeat') at += 2
    else if (LEADS.has(text) || ASSIGNMENT.test(text)) at += 1
    else break
  }
  // [[ 조건 ]] 명령
  const test = words.findLastIndex((word) => first(word) === ']]')
  if (test >= 0 && test < words.length - 1) return callsIn(words.slice(test + 1))
  if (at >= words.length) return []
  const calls: Call[] = words[at].alts.map((alt) => ({ name: nameOf(alt), args: words.slice(at + 1) }))
  const args = words.slice(at + 1)
  // command -v 는 있는지 알아볼 뿐이다
  if (calls[0].name === 'command' && /^-[vV]$/.test(args[0] ? first(args[0]) : '')) return [{ name: ':', args: [] }]
  if (calls.some(({ name }) => WRAPPERS.has(name))) {
    for (const [index, word] of args.entries()) {
      const text = first(word)
      if (text.startsWith('-') || ASSIGNMENT.test(text)) continue
      calls.push(...callsIn(args.slice(index)))
      // 옵션의 값일 수도 있으면 뒤의 것도 본다
      if (!(index > 0 && first(args[index - 1]).startsWith('-')) && !/^\d+[smh]?$/.test(text)) break
    }
  }
  calls.push(...ranCalls(calls[0].name, args))
  if (calls[0].name !== 'find') return calls
  return [...calls, ...args.flatMap((word, index) => (/^-(?:exec|execdir|ok|okdir)$/.test(first(word)) ? callsIn(args.slice(index + 1)) : []))]
}

/** uv run python -, npx tsx -e 처럼 실행기를 거쳐 도는 코드와 셸, 지우는 도구 */
function ranCalls(name: string, args: readonly Word[]): Call[] {
  return runnerPlaces(name, args.map(first)).flatMap((at) => {
    // uv run - 는 표준 입력을 python으로 돌린다
    if (first(args[at]) === '-') return [{ name: 'python', args: args.slice(at) }]
    const ran = nameOf(first(args[at])).replace(/@.*$/, '')
    return isInterpreter(ran) || SHELLS.has(ran) || REMOVERS.has(ran) ? [{ name: ran, args: args.slice(at + 1) }] : []
  })
}

/** 글 속에 섞인 경로 조각. 나눗셈(/)과 주석(//)은 뺀다 */
const bitsOf = (text: string): string[] => text.split(/[\s"'`;|&(){}<>=,]+/).filter((bit) => bit && !/^\/{1,2}$/.test(bit))

export class CommandWalk {
  private readonly seen = new Map<string, boolean>()
  private readonly effects: CommandEffects
  private readonly names = new FolderNames()
  private readonly insides = new Map<string, boolean>()

  constructor(
    private readonly place: Place,
    private readonly depth = 0,
    private readonly budget: Budget = { left: MAX_ENTRIES },
    /** 바깥 셸에서 앞에 일어난 일 */
    history?: LineHistory
  ) {
    this.effects = new CommandEffects(place.projectPath, history)
  }

  run(command: string, start: readonly string[]): Reach {
    const outside: Reach = { isOutside: true, folders: start }
    if (command.length > MAX_COMMAND || this.depth > MAX_DEPTH) return outside
    // 옮겨 다니는 명령에서는 $PWD가 어디인지 하나로 말할 수 없다
    const here = start.length === 1 && !/\b(?:cd|chdir|pushd|popd)\b/.test(command) ? start[0] : null
    const steps = readShellLine(command, here)
    if (!steps || steps.reduce((sum, step) => sum + (step.kind === 'run' ? step.command.words.length : 0), 0) > MAX_WORDS) return outside
    const { left } = this.budget
    const reach = this.walk(steps, start)
    if (reach.isOutside || this.effects.history.isEmpty || !steps.some((step, index) => loopsAt(steps, step, index))) return reach
    // 반복과 함수는 두 번째 바퀴도 본다: 뒤에 적은 일이 앞에 적은 것보다 먼저 일어난다
    // (속 명령은 한도를 다시 채우지 않는다: 되풀이해 적으면 끝없이 늘어난다)
    if (this.depth === 0) {
      this.budget.left = left
      this.effects.history.startAgain()
    }
    return { ...reach, isOutside: this.walk(steps, start).isOutside }
  }

  private walk(steps: readonly Step[], start: readonly string[]): Reach {
    let now = [...start]
    /** && 와 || 로 이은 줄이 시작될 때의 폴더: bash는 줄 끝에 &가 있으면 줄 전체를 따로 돌린다 */
    let begin = now
    /** && 로 이은 줄이 중간에 멈추면 남아 있을 폴더 */
    let left: string[] = []
    let pipe: Call[] = []
    let effects: Effect[] = []
    let [mark, hasRun, isOutside] = [';', false, false]
    const outer: string[][] = []
    // 이름() { ... } 은 언제 몇 번 불릴지 모른다
    const isLooping = steps.some((step, index) => loopsAt(steps, step, index))
    const isBranching = isLooping || steps.some((step) => step.kind === 'run' && step.command.words.some((word) => BRANCHES.has(first(word))))
    for (const [index, step] of steps.entries()) {
      if (step.kind === 'mark') {
        mark = step.mark
        if (mark === '(') outer.push([...now, ...left])
        if (mark === ')') now = outer.pop() ?? now
        if (mark !== '&&' && mark !== '(') [now, left] = [unique([...now, ...left]), []]
        if (['&', '&|', '&!'].includes(mark)) now = unique([...now, ...begin])
        if (mark !== '&&' && mark !== '||') begin = now
        if (!mark.startsWith('|') || mark === '||') [pipe, effects] = [[], []]
        continue
      }
      const calls = callsIn(step.command.words)
      const doing = this.effectsOf(step.command, calls)
      const moveAt = calls.findIndex(({ name }) => MOVES.has(name))
      if (moveAt >= 0) {
        const move = calls[moveAt]
        const isPlain = moveAt === 0 || (moveAt === 1 && calls[0].name === 'builtin')
        const isUphill = isLooping && move.args.some((arg) => arg.alts.some((alt) => alt.includes('..')))
        const next = isPlain && calls.length === moveAt + 1 && !isUphill ? this.moved(move.args, now) : null
        if (!next || step.command.files.some((file) => this.wordLeaves(file, now))) return { isOutside: true, folders: unique([...now, ...left]) }
        const isSure = !isBranching && !hasRun && !['&&', '||', '|', '&'].includes(mark) && next.every(isFolder)
        const after = steps[index + 1]
        const isApart = APART.includes(mark) || (after?.kind === 'mark' && APART.includes(after.mark))
        if (isBranching || isApart || mark === '||') now = unique([...now, ...next])
        else [now, left] = [next, isSure ? left : [...left, ...now]]
      } else {
        isOutside ||= now.some((folder) => !isInsideProject(this.place.projectPath, folder)) || this.commandLeaves(step.command, calls, now, pipe) || this.effects.mustAsk(doing, step.command.files, now, effects)
        hasRun = true
      }
      if (now.length + left.length > MAX_FOLDERS) return { isOutside: true, folders: now }
      if (calls[0]) [pipe, effects] = [[...pipe, calls[0]], [...effects, doing[0]]]
    }
    return { isOutside, folders: unique([...now, ...left]) }
  }

  /** cd가 옮겨 갈 폴더들. 프로젝트 밖이거나 알 수 없으면 null (인자가 없으면 홈 폴더, -는 앞의 폴더) */
  private moved(args: readonly Word[], folders: readonly string[]): string[] | null {
    const targets = args.filter((arg) => !/^-(?:-|[Lq]+)$/.test(first(arg)))
    if (targets.length !== 1 || targets[0].isGlob) return null
    const found = targets[0].alts.flatMap((alt) => {
      const path = /^$|^[-+]/.test(alt) ? null : pathOf(alt, this.place.shell)
      return path === null ? [null] : folders.map((folder) => (landsInside(this.place.projectPath, folder, path) ? hostPath.resolve(folder, path) : null))
    })
    return found.includes(null) ? null : unique(found as string[])
  }

  private commandLeaves({ words, files, input, doubt }: Simple, calls: readonly Call[], folders: readonly string[], pipe: readonly Call[]): boolean {
    if (files.some((file) => this.wordLeaves(file, folders))) return true
    if (words.some((word) => word.alts.some((alt) => /^(?:npm_config_|(?:HOME|CDPATH|ZDOTDIR|BASH_ENV|ENV)=)/i.test(alt)))) return true
    if (this.innerLeaves(variableCommands(words.flatMap((word) => word.alts)), folders)) return true
    if (calls.some(({ name }) => name.startsWith('{')) || words.some((word) => word.alts.length > 1 && calls[0]?.name === nameOf(first(word)))) return true
    const isVenvPip = /^pip[\d.]*$/.test(calls[0]?.name ?? '') && this.isVenvProgram(words[words.length - calls[0].args.length - 1], folders)
    if (!isVenvPip && calls.some(({ name, args }) => this.callLeaves(name, args, input, folders, pipe, doubt))) return true
    const [main] = calls
    const at = main ? words.length - main.args.length - 1 : words.length
    if (words.slice(0, at).some((word) => this.wordLeaves(word, folders))) return true
    if (!main) return false
    if (words[at].alts.some((alt) => /[\\/~]/.test(alt)) && !this.isVenvProgram(words[at], folders) && this.wordLeaves(words[at], folders)) return true
    return this.pathArgs(calls.length > 1 ? '' : main.name, main.args).some((word) => this.wordLeaves(word, folders))
  }

  /** 프로젝트 안의 경로만 적었어도 물어야 하는지 볼 것들 (commandEffects.ts) */
  private effectsOf({ files, input, doubt }: Simple, calls: readonly Call[]): Effect[] {
    const codeOf = (name: string): string[] => (input === null ? [] : isInterpreter(name) ? [input] : name === 'sqlite3' ? [sqlitePlaces(input)] : [])
    return calls.map(({ name, args }) => ({ name, args, paths: this.pathArgs(name, args), files, code: codeOf(name), input, isUnsure: doubt === 'unknown' }))
  }

  private callLeaves(name: string, args: readonly Word[], input: string | null, folders: readonly string[], pipe: readonly Call[], doubt?: Doubt): boolean {
    const texts = args.flatMap((arg) => arg.alts)
    // 코드나 명령으로 읽는 글에 값을 모르는 변수가 있다
    if (doubt && (SHELLS.has(name) || (doubt === 'unknown' && (isInterpreter(name) || name === 'sqlite3')))) return true
    if (isOutsideCall(name, texts) || hidesCommands(name, texts, input) || this.innerLeaves(innerCommands(name, texts), folders)) return true
    if (name === 'sqlite3' && input !== null && this.textLeaves(sqlitePlaces(input), folders)) return true
    if (name === 'xargs') {
      const isStopping = callsIn(args).some((call) => call.name === 'kill')
      return !isStopping && !givesOnlyNames(pipe.map((call) => ({ name: call.name, args: call.args.map(first) })))
    }
    if (SHELLS.has(name)) return this.shellLeaves(name, args, input, folders)
    if (PROGRAMS.has(name)) return texts.some((text) => BLIND_CODE.test(text) || (name.endsWith('awk') && /\|&?\s*"/.test(text)))
    if (!isInterpreter(name)) return false
    const code = args.findIndex((arg) => /^(?:-[A-Za-z]*[ecpr]|--eval|--print)$/.test(first(arg)))
    if (texts.some((text) => code >= 0 && this.codeIsBlind(text))) return true
    if (input !== null && (this.codeIsBlind(input) || this.textLeaves(input, folders))) return true
    if (code >= 0) return false
    if (runsInput(name, texts)) return input === null
    const hasFile = texts.some((text) => !text.startsWith('-')) || texts.includes('-m') || /^-(?:v|V|h)$|^--(?:version|help|test)$/.test(texts[0] ?? '')
    if (hasFile) return false
    // 표준 입력을 코드로 실행한다
    return input === null
  }

  /** 코드가 어디를 여는지 알 수 없거나 맨 위 폴더를 여는지 */
  private codeIsBlind(code: string): boolean {
    return BLIND_CODE.test(code) || /(['"`])\/+\1/.test(code.replace(SLASH_JOINS, ''))
  }

  private inner(): CommandWalk {
    return new CommandWalk(this.place, this.depth + 1, this.budget, this.effects.history)
  }

  /** 글로 넘겨 다른 셸이 돌리는 명령들. 무엇을 돌릴지 모르면(null) 밖으로 본다 */
  private innerLeaves(commands: readonly (string | null)[], folders: readonly string[]): boolean {
    return commands.some((command) => command === null || this.inner().run(command, folders).isOutside)
  }

  /** sh -c '...' 와 sh <<EOF 는 그 안의 명령을 본다 */
  private shellLeaves(name: string, args: readonly Word[], input: string | null, folders: readonly string[]): boolean {
    if (!/^(?:ba|z|da|k)?sh$/.test(name)) return true
    const inner = this.inner()
    const { at, isText } = shellProgram(args.map(first))
    if (isText) return at < 0 || args[at].alts.some((alt) => inner.run(alt, folders).isOutside)
    if (!runsInput(name, args.map(first)) && at >= 0) return false
    return input === null || inner.run(input, folders).isOutside
  }

  /** 경로일 수 있는 인자들: 글임을 아는 것(커밋 글, 찾을 글)은 뺀다 */
  private pathArgs(name: string, args: readonly Word[]): readonly Word[] {
    // 별표는 밖의 파일 이름을 보여 준다
    if (TALKERS.has(name)) return args.filter((arg) => arg.isGlob)
    const option = TEXT_OPTIONS[name === 'gawk' ? 'awk' : name]
    const isText = (arg: Word, index: number): boolean =>
      !!option && ((index > 0 && option.test(first(args[index - 1]))) || /^(?:--(?:message|grep|author|format|pretty|body|title|notes)=|-[dFt][^A-Za-z]$)/.test(first(arg)))
    const kept = args.filter((arg, index) => !isText(arg, index))
    if (!SEARCHERS.has(name)) return kept
    // 찾을 글은 옵션이 아닌 첫 인자이거나 -e 뒤의 것이다
    const own = kept.findIndex((arg) => /^-[A-Za-z]*[ef]|^--(?:regexp|file)/.test(first(arg)))
    if (own >= 0) return kept.filter((_, index) => !(index === own + 1 && /^(?:-[A-Za-z]*e|--regexp)$/.test(first(kept[own]))))
    const pattern = kept.findIndex((arg) => !first(arg).startsWith('-'))
    return kept.filter((_, index) => index !== pattern)
  }

  /** 가상 환경의 python은 프로젝트 밖을 가리키는 링크지만, 쓰는 곳은 프로젝트 안이다 */
  private isVenvProgram(word: Word, folders: readonly string[]): boolean {
    return folders.every((folder) => {
      const bin = hostPath.dirname(hostPath.resolve(folder, first(word)))
      return word.alts.length === 1 && landsInside(this.place.projectPath, folder, hostPath.dirname(first(word))) && existsSync(hostPath.join(bin, '..', 'pyvenv.cfg'))
    })
  }

  /** 프로젝트의 전체 경로에 빈칸이 있어도 나뉘지 않게, 지금 폴더에서 가는 길로 줄인다 */
  private shorten(text: string, folders: readonly string[]): string {
    const { projectPath } = this.place
    if (folders.length !== 1 || !text.startsWith(projectPath) || !/^(?:[\\/:]|$)/.test(text.slice(projectPath.length))) return text
    return (hostPath.relative(folders[0], projectPath) || '.') + text.slice(projectPath.length)
  }

  private wordLeaves(word: Word, folders: readonly string[]): boolean {
    return word.alts.some((given) => {
      const alt = this.shorten(given, folders)
      if (word.isGlob) {
        const path = pathOf(alt, this.place.shell)
        if (path !== null && folders.some((folder) => globLeaves(this.place.projectPath, folder, path, this.budget))) return true
      }
      // 빈칸이 든 이름은 그 폴더가 있으면 경로 하나로 본다
      const isMixed = /[\s"'`;|&(){}<>]/.test(alt)
      if (isMixed && !(/^[~/.]/.test(alt) && folders.every((folder) => isFolder(hostPath.dirname(hostPath.resolve(folder, alt)))))) return this.textLeaves(alt, folders)
      return this.bitLeaves(alt, folders) || (!isMixed && alt.split(/[=,]/).some((bit) => this.bitLeaves(bit, folders)))
    })
  }

  textLeaves(text: string, folders: readonly string[]): boolean {
    return bitsOf(text).some((bit) => this.bitLeaves(bit, folders))
  }

  private bitLeaves(bit: string, folders: readonly string[]): boolean {
    const isUrl = /^[a-z][\w+.-]*:\/\//i.test(bit)
    // 맥에서는 : 로도 경로를 잇는다 (-v /a:/b)
    const parts = IS_MAC && !isUrl && !/^file:/i.test(bit) ? bit.split(':') : [bit]
    const pieces = parts.length > 1 && parts[0].startsWith('/') ? parts : [bit, ...parts]
    return pieces.some((piece) => folders.some((folder) => this.pieceLeaves(piece, folder)))
  }

  private isInside(folder: string): boolean {
    const known = this.insides.get(folder) ?? isInsideProject(this.place.projectPath, folder)
    this.insides.set(folder, known)
    return known
  }

  /** 같은 글은 한 번만 확인하고, 확인할 것이 너무 많으면 묻는다 (판정하는 동안 앱이 멈춘다) */
  private pieceLeaves(piece: string, folder: string): boolean {
    const key = `${folder}\0${piece}`
    const known = this.seen.get(key)
    if (known !== undefined) return known
    this.budget.left -= 1
    if (this.budget.left < 0) return true
    const path = pathOf(piece, this.place.shell)
    // 그 폴더에 없는 이름은 그 폴더에 새로 생길 이름이다
    const isOutside = path !== null && !(this.isInside(folder) && this.names.lacks(folder, path)) && !landsInside(this.place.projectPath, folder, path)
    this.seen.set(key, isOutside)
    return isOutside
  }
}

/** for 같은 반복이나 이름() 함수가 있는 자리인지 */
const loopsAt = (steps: readonly Step[], step: Step, index: number): boolean =>
  step.kind === 'run' ? step.command.words.some((word) => LOOPS.has(first(word)) || first(word) === 'function') : step.mark === '(' && isMark(steps[index + 1], ')')

const isMark = (step: Step | undefined, mark: string): boolean => step?.kind === 'mark' && step.mark === mark

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}
