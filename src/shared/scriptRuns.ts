// 명령 한 줄이 프로젝트의 어떤 스크립트를 실행하는지 뽑는다. (바뀐 스크립트를 실행하기 직전에 묻는 데 쓴다: main/orchestration/scriptGuard.ts)
// 자동 수락이 이미 아는 모양이라고 판정한 명령(plainCommand.ts)만 받는다: 치환($·`)이나 겹따옴표는 없다고 보고 간단히 자른다.
// package.json에 적힌 실행 내용은 아무 글이나 올 수 있으므로, 알아볼 수 있는 것만 찾는다.

/** 차례대로 하는 일: 폴더 옮기기, 스크립트 파일 실행, package.json의 스크립트 실행 */
export type ScriptStep =
  | { kind: 'move'; path: string }
  | { kind: 'file'; path: string }
  /** isEverywhere: 모든 하위 꾸러미에서 (--workspaces) */
  | { kind: 'script'; name: string; isEverywhere: boolean }

const PACKAGE_TOOLS: readonly string[] = ['npm', 'pnpm', 'yarn', 'bun']
/** run 없이 부르는 이름 */
const SHORT_NAMES: readonly string[] = ['test', 't', 'start', 'build', 'lint', 'typecheck']
const MOVES: readonly string[] = ['cd', 'sl', 'set-location']
const RUNNER = /^(?:node|python3?|py|tsx|ts-node)$/
/** 파일을 실행하지 않는 옵션: 문법만 보기, 모듈 실행 */
const NOT_A_FILE_RUN = /^(?:--check|-c|-m)$/

/** 따옴표 밖의 이음 글자(; | & 줄바꿈)로 나눈 조각마다, 따옴표를 뗀 낱말들 */
function commandsOf(line: string): string[][] {
  const commands: string[][] = [[]]
  let word: string | null = null
  let quote = ''
  const endWord = (): void => {
    if (word !== null) commands[commands.length - 1].push(word)
    word = null
  }
  for (const char of line) {
    if (quote) {
      if (char === quote) quote = ''
      else word += char
    } else if (char === '"' || char === "'") {
      quote = char
      word ??= ''
    } else if (/[;|&\r\n]/.test(char)) {
      endWord()
      commands.push([])
    } else if (/\s/.test(char)) endWord()
    else word = (word ?? '') + char
  }
  endWord()
  return commands.filter((words) => words.length > 0)
}

const toolName = (word: string | undefined): string => (word ?? '').toLowerCase().replace(/\.(?:exe|cmd)$/, '')

/** npx·bunx·pnpm exec 뒤의 진짜 도구부터 */
function withoutLauncher(words: readonly string[]): readonly string[] {
  if (['npx', 'bunx'].includes(toolName(words[0]))) return words.slice(1)
  return toolName(words[0]) === 'pnpm' && words[1]?.toLowerCase() === 'exec' ? words.slice(2) : words
}

function stepOf(command: readonly string[]): ScriptStep | null {
  const words = withoutLauncher(command)
  const tool = toolName(words[0])
  const rest = words.slice(1)
  if (MOVES.includes(tool)) return rest[0] ? { kind: 'move', path: rest[0] } : null
  if (RUNNER.test(tool)) {
    const at = rest.findIndex((word) => !word.startsWith('-'))
    return at < 0 || rest.slice(0, at).some((word) => NOT_A_FILE_RUN.test(word)) ? null : { kind: 'file', path: rest[at] }
  }
  if (!PACKAGE_TOOLS.includes(tool)) return null
  const isRun = ['run', 'run-script'].includes(rest[0]?.toLowerCase())
  const name = isRun ? rest.slice(1).find((word) => !word.startsWith('-')) : SHORT_NAMES.find((short) => short === rest[0]?.toLowerCase())
  return name ? { kind: 'script', name: name === 't' ? 'test' : name, isEverywhere: rest.includes('--workspaces') } : null
}

export const stepsOf = (command: string): ScriptStep[] => commandsOf(command).flatMap((words) => stepOf(words) ?? [])

const isScript = (step: ScriptStep): step is Extract<ScriptStep, { kind: 'script' }> => step.kind === 'script'

/** package.json의 실행 내용이 부르는 다른 스크립트들 */
export const scriptsInDefinition = (definition: string): string[] => stepsOf(definition).filter(isScript).map((step) => step.name)

/** package.json의 실행 내용이 직접 실행하는 파일들 (앞에 cross-env 같은 것이 있어도 찾는다) */
export function filesInDefinition(definition: string): string[] {
  return commandsOf(definition).flatMap((words) => {
    const at = words.findIndex((word) => RUNNER.test(toolName(word)))
    const rest = at < 0 ? [] : words.slice(at + 1)
    const file = rest.findIndex((word) => !word.startsWith('-'))
    const hasCode = rest.slice(0, Math.max(0, file)).some((word) => NOT_A_FILE_RUN.test(word) || /^(?:-e|-p|--eval|--print)$/.test(word))
    return file < 0 || hasCode ? [] : [rest[file]]
  })
}

/** 시험·빌드·검사: 프로젝트 코드를 실행하는 것이 본래 일이라, 부르는 파일이 바뀌어도 묻지 않는다 */
export const isOrdinaryScript = (name: string): boolean => /^(?:tests?|build|lint|typecheck)(?:$|[:_-])/i.test(name)
