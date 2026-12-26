// 프로그램마다 "묻지 않아도 되는 인자인지, 그 가운데 무엇이 경로인지"를 정하는 규칙을 모은다. (insideCommand.ts가 쓴다)
// 아는 프로그램의 아는 옵션만 받는다: 모르면 null이고, 부르는 쪽은 사용자에게 묻는다. 넓힐 때는 tests/main/outsideSamples.ts의 표본부터 늘릴 것.
import { win32 } from 'node:path'
import type { ShellKind } from '../../shared/ipc'
import { cargo, dotnetSafe, go, gradle, java, make, maven, nodeScript, pip, powershellFile, pytest, python, pythonTool, shellScript } from './codeRules'
import { gh, git } from './gitRules'
import { everyWord, list, nothing, textsOf, type ProgramRule } from './optionSpec'
import { KNOWN_TOOL_NAMES, launch, packageTool, toolRule } from './packageRules'
import { UNIX_RULES } from './unixRules'
import { CMD_RULES, cmdletOf, cmdletRule, whereIs } from './windowsRules'

export { canTakePiped, cmdletOf, hasAttachedText, takesPaths } from './windowsRules'
export { readSearch, type SearchTool } from './unixRules'
export type { ProgramUse } from './optionSpec'

const PROGRAMS: Readonly<Record<string, ProgramRule>> = {
  git,
  gh,
  npm: packageTool('npm'),
  pnpm: packageTool('pnpm'),
  yarn: packageTool('yarn'),
  bun: packageTool('bun'),
  npx: launch,
  bunx: launch,
  node: nodeScript,
  ...Object.fromEntries(KNOWN_TOOL_NAMES.map((name) => [name, toolRule(name) as ProgramRule])),
  ...Object.fromEntries(list('python python3 py').map((name) => [name, python])),
  ...Object.fromEntries(list('pip pip3').map((name) => [name, pip])),
  pytest,
  ...Object.fromEntries(list('mypy flake8 black isort ruff').map((name) => [name, pythonTool])),
  bash: shellScript,
  sh: shellScript,
  powershell: powershellFile,
  pwsh: powershellFile,
  cargo,
  go,
  dotnet: dotnetSafe,
  mvn: maven,
  mvnw: maven,
  gradle,
  gradlew: gradle,
  make,
  java,
  where: whereIs,
  exit: nothing,
  // 앱이 스스로 다시 확인한다
  mterm: nothing
}

/** 셸이 펼치지 않은 별표를 Git의 도구는 스스로 펼친다: 글 자리에 있어도 파일 이름이 된다 (rg는 펼치지 않는다) */
const withoutGlobs =
  (rule: ProgramRule): ProgramRule =>
  (args, place) => {
    // @파일 은 그 파일에 적힌 이름들로 바뀐다
    if (textsOf(args).some((text) => text.startsWith('@'))) return null
    const use = rule(args, place)
    return use && { ...use, words: [...use.words, ...textsOf(args).filter((text) => /[*?[{]/.test(text))] }
  }
/** Git의 유닉스 도구가 아니라서, 받은 별표와 @파일 을 스스로 바꾸지 않는 것 */
const READS_AS_GIVEN: readonly string[] = ['rg', 'curl']
/** PowerShell 5.1의 curl은 Invoke-WebRequest이고 7의 curl은 진짜 curl이다: 진짜 curl로 읽히면서, 모든 낱말이 안이어야 한다 */
const eitherCurl: ProgramRule = (args, place) => {
  const use = UNIX_RULES.curl(args, place)
  return use && { ...use, words: [...use.words, ...textsOf(args)] }
}
/** Windows의 find.exe는 파일 속을 찾고, Git의 find는 이름을 찾는다. 어느 것인지 모르면 모든 낱말이 안이어야 한다 */
const eitherFind: ProgramRule = (args, place) => (args.some(({ text }) => text === '-delete') || (args.some(({ text }) => text.startsWith('-')) && !UNIX_RULES.find(args, place)) ? null : everyWord(args, place))

/** 셸에 따라 그 이름으로 실행되는 것의 규칙. 모르는 이름이면 undefined */
export function programRule(name: string, shell: ShellKind): ProgramRule | undefined {
  const cmdlet = shell === 'powershell' ? cmdletOf(name) : undefined
  if (cmdlet) return cmdletRule(cmdlet)
  if (shell === 'powershell' && name.toLowerCase() === 'curl') return eitherCurl
  const key = name.toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '')
  for (const table of shell === 'cmd' ? [CMD_RULES, PROGRAMS, UNIX_RULES] : [PROGRAMS, UNIX_RULES]) if (Object.hasOwn(table, key)) return shell === 'gitbash' || table !== UNIX_RULES ? table[key] : key === 'find' ? eitherFind : READS_AS_GIVEN.includes(key) ? table[key] : withoutGlobs(table[key])
  return undefined
}

const BATCH_NAMES = [...list('npm npx pnpm yarn mvn mvnw gradle gradlew'), ...KNOWN_TOOL_NAMES]
/** cmd가 다시 읽는 프로그램(.cmd): 인자 속의 & 나 % 가 살아난다 */
export function isBatch(name: string, shell: ShellKind): boolean {
  if (/\.(?:cmd|bat)$/i.test(name)) return true
  return shell !== 'gitbash' && BATCH_NAMES.includes(win32.basename(name).toLowerCase())
}
