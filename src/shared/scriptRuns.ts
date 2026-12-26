// 명령 한 줄이 프로젝트의 어떤 스크립트를 실행하는지 뽑는다. (바뀐 스크립트를 실행하기 직전에 묻는 데 쓴다: main/orchestration/scriptGuard.ts)
// 명령(stepsOf)은 자동 수락이 이미 아는 모양이라고 판정한 것(plainCommand.ts)만 받는다: 치환($·`)이나 겹따옴표는 없다고 보고 간단히 자른다.
// package.json에 적힌 실행 내용(definitionActions)은 아무 글이나 올 수 있으므로, 알아볼 수 있는 것을 넉넉히 찾는다. (찾은 파일이 없으면 넘어간다)
import type { ShellKind } from './ipc'
import { IS_MAC } from './platform'

export type ScriptAction =
  /** 폴더 옮기기 */
  | { kind: 'move'; path: string }
  /** 파일 실행. isOptional: 없으면 실행하지 않는 것이라 묻지 않는다 */
  | { kind: 'file'; path: string; isOptional?: true }
  /** package.json의 스크립트 실행. folder: 그 폴더에서(--prefix), isEverywhere: 하위 꾸러미에서(--workspaces), only: 그 가운데 이 이름이나 폴더만(-w web), extra: 실행 내용 뒤에 덧붙는 인자 */
  | { kind: 'script'; name: string; isEverywhere: boolean; only?: readonly string[]; folder?: string; extra: readonly string[] }

/** 다음 명령과 이어진 방식. 앞의 성공(&&)·실패(||)에 달렸거나, 함께 돌거나(|), 상관없다(;) */
export type Joint = ';' | '&&' | '||' | '|'
export interface ScriptStep {
  actions: readonly ScriptAction[]
  next: Joint
}

interface Command {
  words: readonly string[]
  next: Joint
}

const PACKAGE_TOOLS: readonly string[] = ['npm', 'pnpm', 'yarn', 'bun']
/** run 없이 부르는 이름 */
const SHORT_NAMES: readonly string[] = ['test', 't', 'start', 'build', 'lint', 'typecheck']
const FOLDER_OPTIONS: readonly string[] = ['--prefix', '-C', '--dir', '--cwd']
const PACKAGE_OPTIONS: readonly string[] = ['-w', '--workspace', '-F', '--filter']
const EVERYWHERE_OPTIONS: readonly string[] = ['--workspaces', '-ws', '-r', '--recursive']
/** 다른 셸에서는 없는 명령이라 옮기지 못한다 (Git Bash의 sl) */
const MOVES: Readonly<Record<ShellKind, readonly string[]>> = {
  gitbash: ['cd', 'pushd'],
  zsh: ['cd', 'chdir', 'pushd'],
  powershell: ['cd', 'sl', 'chdir', 'pushd', 'set-location', 'push-location'],
  cmd: ['cd', 'chdir', 'pushd']
}
const PYTHON = /^(?:python[0-9.]*|py)$/
const RUNNER = /^(?:node|python[0-9.]*|py|tsx|ts-node)$/
/** 실행 내용에만 나오는, 파일을 실행하는 다른 도구 */
const OTHER_RUNNER = /^(?:nodemon|deno|bash|sh|zsh|pwsh|powershell)$/
/** 실행 내용에서 run 없이 부르는 npm의 이름. install은 postinstall 등을 함께 실행한다 */
const LOOSE_NAMES: Readonly<Record<string, string>> = { stop: 'stop', restart: 'restart', install: 'install', i: 'install', ci: 'install' }
const SCRIPT_LISTS = /^(?:run-s|run-p|npm-run-all2?)$/
const SHELL_SCRIPT = /\.(?:bat|cmd|ps1|sh)$/i
const SCRIPT_PATH = /\.(?:[cm]?[jt]sx?|py|bat|cmd|ps1|sh)$/i
/** 문법만 보거나 글을 실행하는 옵션: 파일을 실행하지 않는다 */
const NOT_A_FILE_RUN = /^(?:--check|-c|-e|-p|-pe|--eval|--print)$/
/** 값으로 받은 파일을 먼저 실행하는 옵션 */
const LOADS = /^(?:-r|--require|--import|--loader|--experimental-loader)$/
const LOADS_WITH_VALUE = /^(?:--require|--import|--loader|--experimental-loader)=(.+)$/
/** 다음 낱말을 값으로 받는 옵션 */
const TAKES_VALUE = /^(?:--env-file(?:-if-exists)?|--conditions|-C|--tsconfig|-P|--project|--exec|-w|--watch-path|--ext)$/

/** 따옴표 밖의 이음 글자로 나눈 명령마다, 따옴표를 뗀 낱말들 */
function commandsOf(line: string): Command[] {
  const commands: Command[] = []
  let words: string[] = []
  let word: string | null = null
  let quote = ''
  const endWord = (): void => {
    if (word !== null) words.push(word)
    word = null
  }
  const endCommand = (next: Joint): void => {
    endWord()
    if (words.length > 0) commands.push({ words, next })
    words = []
  }
  for (let at = 0; at < line.length; at++) {
    const char = line[at]
    const isDouble = line[at + 1] === char
    if (quote) {
      if (char === quote) quote = ''
      else word = (word ?? '') + char
    } else if (char === '"' || char === "'") {
      quote = char
      word ??= ''
    } else if ((char === '&' || char === '|') && isDouble) {
      endCommand(char === '&' ? '&&' : '||')
      at++
    } else if (char === '|') endCommand('|')
    // 2>&1 의 & 는 이음 글자가 아니다
    else if (/[;\r\n]/.test(char) || (char === '&' && line[at - 1] !== '>')) endCommand(';')
    else if (/\s/.test(char)) endWord()
    else word = (word ?? '') + char
  }
  endCommand(';')
  return commands
}

const toolName = (word: string | undefined): string => (word ?? '').toLowerCase().replace(/\.(?:exe|cmd)$/, '')

/** npx·bunx·pnpm exec 뒤의 진짜 도구부터 */
function withoutLauncher(words: readonly string[]): readonly string[] {
  if (['npx', 'bunx'].includes(toolName(words[0]))) return words.slice(1)
  return toolName(words[0]) === 'pnpm' && words[1]?.toLowerCase() === 'exec' ? words.slice(2) : words
}

/** node·python 등의 인자에서 실행하는 파일들 */
function filesRun(tool: string, rest: readonly string[]): ScriptAction[] {
  const loaded: ScriptAction[] = []
  for (let at = 0; at < rest.length; at++) {
    const word = rest[at]
    // 파이썬은 지금 폴더에 있는 같은 이름의 파일을 도구보다 먼저 실행한다
    if (PYTHON.test(tool) && word === '-m') {
      const module = (rest[at + 1] ?? '').replaceAll('.', '/')
      return module ? [`${module}.py`, `${module}/__main__.py`, `${module}/__init__.py`].map((path) => ({ kind: 'file', path, isOptional: true })) : []
    }
    if (NOT_A_FILE_RUN.test(word)) return loaded
    const value = LOADS_WITH_VALUE.exec(word)?.[1]
    // node --run gen 은 package.json의 스크립트다
    if (word === '--run') return rest[at + 1] ? [{ kind: 'script', name: rest[at + 1], isEverywhere: false, extra: [] }] : loaded
    if (value) loaded.push({ kind: 'file', path: value, isOptional: true })
    else if (LOADS.test(word)) loaded.push({ kind: 'file', path: rest[++at] ?? '', isOptional: true })
    else if (TAKES_VALUE.test(word)) at++
    else if (!word.startsWith('-') && !(tool === 'tsx' && word === 'watch')) return [...loaded, { kind: 'file', path: word }]
  }
  return loaded
}

/** npm·pnpm·yarn·bun이 실행하는 package.json의 스크립트. isLoose: 실행 내용이라 yarn gen 처럼 이름만 적은 것도 받는다 */
function packageRun(tool: string, rest: readonly string[], isLoose: boolean): ScriptAction[] {
  const words: string[] = []
  let folder: string | undefined
  let isEverywhere = false
  const only: string[] = []
  for (let at = 0; at < rest.length; at++) {
    const word = rest[at]
    if (word === '--') {
      words.push(...rest.slice(at + 1))
      break
    }
    if (FOLDER_OPTIONS.includes(word)) folder = rest[++at]
    // pnpm의 -w 는 값을 받지 않고 맨 위 폴더를 뜻한다
    else if (tool === 'pnpm' && word === '-w') only.push('.')
    else if (PACKAGE_OPTIONS.includes(word)) only.push(rest[++at] ?? '')
    else if (/^(?:--workspace|--filter)=/.test(word)) only.push(word.slice(word.indexOf('=') + 1))
    else if (EVERYWHERE_OPTIONS.includes(word)) isEverywhere = true
    else if (word.startsWith('--prefix=')) folder = word.slice('--prefix='.length)
    else if (!word.startsWith('-')) words.push(word)
  }
  // yarn workspace web gen · yarn workspaces foreach run gen
  if (tool === 'yarn' && words[0] === 'workspace') return packageRun(tool, ['--workspace', words[1] ?? '', ...words.slice(2)], isLoose)
  if (tool === 'yarn' && words[0] === 'workspaces') return packageRun(tool, ['--workspaces', ...words.slice(Math.max(1, words.indexOf('run')))], isLoose)
  const isRun = ['run', 'run-script'].includes(words[0]?.toLowerCase())
  const named = isRun ? words.slice(1) : words
  const short = SHORT_NAMES.find((name) => name === named[0]?.toLowerCase())
  // npm run t 는 이름이 t인 스크립트이고, npm t 는 test다
  const loose = isLoose && named[0] ? (LOOSE_NAMES[named[0]] ?? (tool !== 'npm' ? named[0] : undefined)) : undefined
  const name = isRun ? named[0] : short === 't' ? 'test' : (short ?? loose)
  if (!name) return []
  if (tool === 'bun' && SCRIPT_PATH.test(name)) return [{ kind: 'file', path: name }]
  return [{ kind: 'script', name, isEverywhere, ...(only.length > 0 ? { only } : {}), ...(folder ? { folder } : {}), extra: named.slice(1) }]
}

function actionsOf(command: readonly string[], shell: ShellKind): ScriptAction[] {
  const words = withoutLauncher(command)
  const tool = toolName(words[0])
  const rest = words.slice(1)
  if (MOVES[shell].includes(tool)) {
    const path = rest.find((word) => !/^(?:-(?:Path|LiteralPath)|\/d|--)$/i.test(word))
    return path ? [{ kind: 'move', path }] : []
  }
  if (RUNNER.test(tool)) return filesRun(tool, rest)
  return PACKAGE_TOOLS.includes(tool) ? packageRun(tool, rest, false) : []
}

export const stepsOf = (command: string, shell: ShellKind = 'gitbash'): ScriptStep[] =>
  commandsOf(command).map(({ words, next }) => ({ actions: actionsOf(words, shell), next }))

/** sh가 파일을 바로 실행하는 모양: A=1 ./gen, . ./env.sh, source env.sh */
function pathsRun(words: readonly string[]): ScriptAction[] {
  const at = words.findIndex((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word))
  const path = words[at] === '.' || words[at] === 'source' ? words[at + 1] : words[at]?.includes('/') ? words[at] : undefined
  return path ? [{ kind: 'file', path, isOptional: true }] : []
}

/** package.json의 실행 내용이 하는 일들. 앞에 cross-env 같은 것이 있거나 따옴표 안에 든 명령도 찾는다. (npm은 cmd로, 맥에서는 sh로 실행한다) */
export function definitionActions(definition: string): ScriptAction[] {
  return commandsOf(definition.replace(/[()]/g, ';')).flatMap(({ words }): ScriptAction[] => {
    // concurrently "npm run a" "npm:b"
    const inner = words.flatMap((word): ScriptAction[] => {
      if (/^npm:\S+$/.test(word)) return [{ kind: 'script', name: word.slice('npm:'.length), isEverywhere: false, extra: [] }]
      return /\s/.test(word) ? definitionActions(word) : []
    })
    // cmd는 지금 폴더에 있는 같은 이름의 프로그램을 먼저 실행한다. sh(맥)는 ./gen 처럼 폴더를 적은 것만, 확장자 없이도 실행한다
    const local = [...(IS_MAC ? pathsRun(words) : []), ...words.slice(0, 1).flatMap((word): ScriptAction[] =>
      SHELL_SCRIPT.test(word) ? [{ kind: 'file', path: word }] : ['.com', '.exe', '.bat', '.cmd'].map((end) => ({ kind: 'file', path: `${word}${end}`, isOptional: true }))
    )]
    const at = words.findIndex((word) => {
      const tool = toolName(word)
      return RUNNER.test(tool) || OTHER_RUNNER.test(tool) || SCRIPT_LISTS.test(tool) || PACKAGE_TOOLS.includes(tool) || MOVES.cmd.includes(tool)
    })
    if (at < 0) return [...local, ...inner]
    const tool = toolName(words[at])
    const rest = words.slice(at + 1)
    if (MOVES.cmd.includes(tool)) return actionsOf(words.slice(at), 'cmd')
    if (RUNNER.test(tool)) return [...local, ...filesRun(tool, rest), ...inner]
    if (PACKAGE_TOOLS.includes(tool)) {
      // yarn node a.js · pnpm exec tsx a.js
      const runner = rest.findIndex((word) => RUNNER.test(toolName(word)))
      if (runner >= 0 && rest.slice(0, runner).every((word) => word.startsWith('-') || ['exec', 'x', 'dlx'].includes(word))) {
        return [...local, ...filesRun(toolName(rest[runner]), rest.slice(runner + 1)), ...inner]
      }
    }
    if (PACKAGE_TOOLS.includes(tool)) return [...local, ...packageRun(tool, rest, true), ...inner]
    if (SCRIPT_LISTS.test(tool)) return rest.filter((word) => !word.startsWith('-')).map((name) => ({ kind: 'script', name, isEverywhere: false, extra: [] }))
    const file = rest.find((word) => SCRIPT_PATH.test(word))
    return [...local, ...(file ? [{ kind: 'file', path: file } as const] : []), ...inner]
  })
}

/**
 * 시험·빌드·검사와, 고치고 있는 앱을 켜는 것: 프로젝트 코드를 실행하는 것이 본래 일이라, 부르는 파일이 바뀌어도 묻지 않는다.
 * (소스를 고칠 때마다 npm run dev 를 묻게 되면 자동 수락이 쓸모없다. 실행 내용이 바뀌면 이것들도 묻는다)
 */
export const isOrdinaryScript = (name: string): boolean => /^(?:tests?|build|lint|typecheck|dev|start|serve|watch)(?:$|[:_-])/i.test(name)
