// zsh·bash 명령이 프로젝트 폴더 밖을 건드리는지: 낱말로 나눠(shellLine.ts) 폴더 이동을 따라가며 하나씩 본다. 모르면 밖으로 본다.
import { existsSync, statSync } from 'node:fs'
import type { ShellKind } from '../../shared/ipc'
import { IS_MAC } from '../../shared/platform'
import { hostPath } from '../hostPath'
import { BRANCHES, givesOnlyNames, isInterpreter, isOutsideCall, LEADS, SHELLS, WRAPPERS } from './outsideNames'
import { globLeaves, isInsideProject, landsInside, pathOf } from './projectBounds'
import { readShellLine, type Simple, type Step, type Word } from './shellLine'

/** 이보다 긴 명령은 보지 않고 묻는다 (판정하는 동안 앱이 멈추지 않게) */
export const MAX_COMMAND = 20_000
const MAX_WORDS = 2_000
const MAX_FOLDERS = 16
/** sh -c 안의 sh -c */
const MAX_DEPTH = 3
const MOVES: ReadonlySet<string> = new Set(['cd', 'chdir', 'pushd'])
const ASSIGNMENT = /^[A-Za-z_]\w*=/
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
  while (at < words.length && (LEADS.has(first(words[at])) || ASSIGNMENT.test(first(words[at])))) at += 1
  if (at >= words.length) return []
  const calls: Call[] = words[at].alts.map((alt) => ({ name: nameOf(alt), args: words.slice(at + 1) }))
  const args = words.slice(at + 1)
  if (calls.some(({ name }) => WRAPPERS.has(name))) {
    for (const [index, word] of args.entries()) {
      const text = first(word)
      if (text.startsWith('-') || ASSIGNMENT.test(text)) continue
      calls.push(...callsIn(args.slice(index)))
      // 옵션의 값일 수도 있으면 뒤의 것도 본다
      if (!(index > 0 && first(args[index - 1]).startsWith('-')) && !/^\d+[smh]?$/.test(text)) break
    }
  }
  const runs = args.findIndex((word) => /^-(?:exec|execdir|ok|okdir)$/.test(first(word)))
  return runs >= 0 && calls[0].name === 'find' ? [...calls, ...callsIn(args.slice(runs + 1))] : calls
}

/** 글 속에 섞인 경로 조각. 나눗셈(/)과 주석(//)은 뺀다 */
const bitsOf = (text: string): string[] => text.split(/[\s"'`;|&(){}<>=,]+/).filter((bit) => bit && !/^\/{1,2}$/.test(bit))

export class CommandWalk {
  constructor(
    private readonly place: Place,
    private readonly depth = 0
  ) {}

  run(command: string, start: readonly string[]): Reach {
    const outside: Reach = { isOutside: true, folders: start }
    if (command.length > MAX_COMMAND || this.depth > MAX_DEPTH) return outside
    // 옮겨 다니는 명령에서는 $PWD가 어디인지 하나로 말할 수 없다
    const here = start.length === 1 && !/\b(?:cd|chdir|pushd|popd)\b/.test(command) ? start[0] : null
    const steps = readShellLine(command, here)
    if (!steps || steps.reduce((sum, step) => sum + (step.kind === 'run' ? step.command.words.length : 0), 0) > MAX_WORDS) return outside
    return this.walk(steps, start)
  }

  private walk(steps: readonly Step[], start: readonly string[]): Reach {
    let now = [...start]
    /** && 로 이은 줄이 중간에 멈추면 남아 있을 폴더 */
    let left: string[] = []
    let pipe: Call[] = []
    let [mark, hasRun, isOutside] = [';', false, false]
    const outer: string[][] = []
    const isBranching = steps.some((step) => step.kind === 'run' && step.command.words.some((word) => BRANCHES.has(first(word))))
    for (const step of steps) {
      if (step.kind === 'mark') {
        mark = step.mark
        if (mark === '(') outer.push([...now, ...left])
        if (mark === ')') now = outer.pop() ?? now
        if (mark !== '&&' && mark !== '(') [now, left] = [unique([...now, ...left]), []]
        if (!mark.startsWith('|') || mark === '||') pipe = []
        continue
      }
      const calls = callsIn(step.command.words)
      const move = calls.find(({ name }) => MOVES.has(name))
      if (move) {
        const next = this.moved(move.args, now)
        if (!next || step.command.files.some((file) => this.wordLeaves(file, now))) return { isOutside: true, folders: unique([...now, ...left]) }
        const isSure = !isBranching && !hasRun && !['&&', '||', '|', '&'].includes(mark) && next.every(isFolder)
        if (isBranching || mark === '||') now = unique([...now, ...next])
        else [now, left] = [next, isSure ? left : [...left, ...now]]
      } else {
        isOutside ||= now.some((folder) => !isInsideProject(this.place.projectPath, folder)) || this.commandLeaves(step.command, calls, now, pipe)
        hasRun = true
      }
      if (now.length + left.length > MAX_FOLDERS) isOutside = true
      if (calls[0]) pipe = [...pipe, calls[0]]
    }
    return { isOutside, folders: unique([...now, ...left]) }
  }

  /** cd가 옮겨 갈 폴더들. 프로젝트 밖이거나 알 수 없으면 null (인자가 없으면 홈 폴더, -는 앞의 폴더) */
  private moved(args: readonly Word[], folders: readonly string[]): string[] | null {
    const targets = args.filter((arg) => !/^-(?:-|[A-Za-z]+)$/.test(first(arg)))
    if (targets.length !== 1 || targets[0].isGlob) return null
    const found = targets[0].alts.flatMap((alt) => {
      const path = /^$|^[-+]\d*$/.test(alt) ? null : pathOf(alt, this.place.shell)
      return path === null ? [null] : folders.map((folder) => (landsInside(this.place.projectPath, folder, path) ? hostPath.resolve(folder, path) : null))
    })
    return found.includes(null) ? null : unique(found as string[])
  }

  private commandLeaves({ words, files, input }: Simple, calls: readonly Call[], folders: readonly string[], pipe: readonly Call[]): boolean {
    if (files.some((file) => this.wordLeaves(file, folders))) return true
    if (words.some((word) => word.alts.some((alt) => /^(?:npm_config_|(?:HOME|CDPATH|ZDOTDIR|BASH_ENV|ENV)=)/i.test(alt)))) return true
    if (calls.some(({ name, args }) => this.callLeaves(name, args, input, folders, pipe))) return true
    const [main] = calls
    const at = main ? words.length - main.args.length - 1 : words.length
    if (words.slice(0, at).some((word) => this.wordLeaves(word, folders))) return true
    if (!main) return false
    if (words[at].alts.some((alt) => /[\\/~]/.test(alt)) && !this.isVenvProgram(words[at], folders) && this.wordLeaves(words[at], folders)) return true
    return this.pathArgs(calls.length > 1 ? '' : main.name, main.args).some((word) => this.wordLeaves(word, folders))
  }

  private callLeaves(name: string, args: readonly Word[], input: string | null, folders: readonly string[], pipe: readonly Call[]): boolean {
    const texts = args.flatMap((arg) => arg.alts)
    if (isOutsideCall(name, texts)) return true
    if (name === 'xargs') {
      const isStopping = callsIn(args).some((call) => call.name === 'kill')
      return !isStopping && !givesOnlyNames(pipe.map((call) => ({ name: call.name, args: call.args.map(first) })))
    }
    if (SHELLS.has(name)) return this.shellLeaves(name, args, input, folders)
    if (PROGRAMS.has(name)) return texts.some((text) => BLIND_CODE.test(text))
    if (!isInterpreter(name)) return false
    const code = args.findIndex((arg) => /^(?:-[A-Za-z]*[ecpr]|--eval|--print)$/.test(first(arg)))
    if (code >= 0) return texts.some((text) => BLIND_CODE.test(text))
    const hasFile = texts.some((text) => !text.startsWith('-')) || texts.includes('-m') || /^-(?:v|V|h)$|^--(?:version|help)$/.test(texts[0] ?? '')
    if (hasFile) return false
    // 표준 입력을 코드로 실행한다
    return input === null || BLIND_CODE.test(input) || this.textLeaves(input, folders)
  }

  /** sh -c '...' 와 sh <<EOF 는 그 안의 명령을 본다 */
  private shellLeaves(name: string, args: readonly Word[], input: string | null, folders: readonly string[]): boolean {
    if (!/^(?:ba|z|da|k)?sh$/.test(name)) return true
    const inner = new CommandWalk(this.place, this.depth + 1)
    const code = args.findIndex((arg) => /^-[A-Za-z]*c$/.test(first(arg)))
    if (code >= 0) return !args[code + 1] || args[code + 1].alts.some((alt) => inner.run(alt, folders).isOutside)
    if (args.some((arg) => !first(arg).startsWith('-'))) return false
    return input === null || inner.run(input, folders).isOutside
  }

  /** 경로일 수 있는 인자들: 글임을 아는 것(커밋 글, 찾을 글)은 뺀다 */
  private pathArgs(name: string, args: readonly Word[]): readonly Word[] {
    if (TALKERS.has(name)) return []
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
        if (path !== null && folders.some((folder) => globLeaves(this.place.projectPath, folder, path))) return true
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
    return pieces.some((piece) => {
      const path = pathOf(piece, this.place.shell)
      return path !== null && folders.some((folder) => !landsInside(this.place.projectPath, folder, path))
    })
  }
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}
