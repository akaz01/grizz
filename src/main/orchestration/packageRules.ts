// npm·pnpm·yarn·bun과, 프로젝트에 설치된 개발 도구가 받을 수 있는 인자. (programRules.ts가 모은다)
// 컴퓨터 전체에 설치하기(-g), 다른 설정·셸 쓰기, 묻지 않고 내려받아 실행하기는 적지 않았으므로 묻는다.
import { existsSync, readFileSync } from 'node:fs'
import { win32 } from 'node:path'
import { isOrdinaryScript } from '../../shared/scriptRuns'
import type { ShellWord } from '../../shared/shellWords'
import { nodeScript } from './codeRules'
import { everyWord, isOption, joinSpecs, list, lookablePath, readOptions, textsOf, type OptionSpec, type ProgramPlace, type ProgramRule, type ProgramUse } from './optionSpec'

const PACKAGE: OptionSpec = {
  letters: 'DESOPByfsqdrRv',
  flags: list(`--save --save-dev --save-exact --save-optional --save-peer --save-prod --no-save --legacy-peer-deps --strict-peer-deps --force --silent --quiet --verbose --if-present --ignore-scripts
    --production --prod --dev --exact --optional --peer --no-optional --audit --no-audit --fund --no-fund --prefer-offline --prefer-online --offline --dry-run --json --long --parseable --all --workspaces
    --include-workspace-root --workspace-root --frozen-lockfile --no-frozen-lockfile --immutable --recursive --parallel --stream --no-progress --yes --latest --interactive --package-lock-only
    --no-package-lock --lockfile-only --no-lockfile --allow-same-version --no-git-tag-version --version --help --no-color --color --no-cache --no-update-notifier --bun`),
  optional: list('--color --watch')
}
type PackageTool = 'npm' | 'pnpm' | 'yarn' | 'bun'
/** 값을 받는 옵션은 도구마다 다르다: 받지 않는 도구에서는 값이 하위 명령이 된다 (yarn --filter global add x) */
const PACKAGE_VALUES: Readonly<Record<PackageTool, OptionSpec>> = {
  npm: {
    texts: list('--omit --include --depth --loglevel --tag --access --otp --message -m --preid --audit-level --before'),
    paths: list('--prefix -C --workspace -w --registry --pack-destination')
  },
  pnpm: { letters: 'w', texts: list('--filter -F --reporter --depth --tag --access --otp --loglevel'), paths: list('--dir -C --registry --pack-destination') },
  yarn: { texts: list('--tag --access --otp'), paths: list('--cwd --registry') },
  bun: { texts: list('--filter -F --tag --access --otp'), paths: list('--cwd --registry') }
}
export const packageSpec = (tool: PackageTool): OptionSpec => joinSpecs(PACKAGE, PACKAGE_VALUES[tool])
/** npm이 모르는 옵션이라 뜻이 없지만, 스크립트의 인자로 잘못 적는 일이 잦은 것 */
const SCRIPT_FLAGS: OptionSpec = joinSpecs(packageSpec('npm'), { flags: list('--run --coverage --fix --runInBand --ci --headed --watch --no-watch') })

const PACKAGE_COMMANDS = list(`test t tst start stop restart build lint typecheck install i in add ci clean-install it cit remove rm uninstall un r update up
  ls list ll la outdated view info show why explain audit fund dedupe ddp prune pack publish unpublish deprecate dist-tag version rebuild rb pkg root bin ping whoami search diff query sbom`)
const SCRIPT_FILE = /\.(?:[cm]?[jt]sx?|py)$/i
/** .npmrc에 적으면 옵션 없이도 다른 곳에 설치하거나 다른 프로그램을 부르는 것 */
const REDIRECTS = /^\s*(?:global|location|prefix|globalconfig|userconfig|script-shell|shell|node-options|git|global-dir|global-bin-dir|store-dir|cache|modules-dir|virtual-store-dir)\s*=/im

/** 폴더에서 프로젝트 폴더까지 거슬러 올라가며 */
function* upward(from: string, project: string): Generator<string> {
  for (let folder = win32.resolve(from); ; folder = win32.dirname(folder)) {
    yield folder
    if (folder.toLowerCase() === win32.resolve(project).toLowerCase() || win32.dirname(folder) === folder) return
  }
}

/** 가장 가까운 package.json이 있는 폴더. 없으면 프로젝트 폴더 (더 위의 것을 쓸 수도 있으므로 가장 바깥으로 본다) */
const packageFolder = (from: string, project: string): string => [...upward(from, project)].find((folder) => existsSync(win32.join(folder, 'package.json'))) ?? project

/** 프로젝트에 설치된 도구인지 */
function isInstalled(name: string, { places, project }: ProgramPlace): boolean {
  if (!/^[A-Za-z0-9][\w.-]*$/.test(name)) return false
  const isIn = (folder: string): boolean => [name, `${name}.cmd`].some((file) => existsSync(win32.join(folder, 'node_modules', '.bin', file)))
  return places.length > 0 && places.every((from) => [...upward(from, project)].some(isIn))
}

/** 가장 가까운 package.json에 적힌 스크립트인지 */
function isScript(name: string, { places, project }: ProgramPlace): boolean {
  return places.every((from) => {
    const file = [...upward(from, project)].map((folder) => win32.join(folder, 'package.json')).find((path) => existsSync(path))
    try {
      const scripts = file && (JSON.parse(readFileSync(file, 'utf8')) as { scripts?: unknown }).scripts
      return typeof scripts === 'object' && scripts !== null && Object.hasOwn(scripts, name)
    } catch {
      return false
    }
  })
}

/** 프로젝트의 .npmrc가 설치할 곳이나 실행할 프로그램을 바꾸는지. 읽지 못하면 그렇다고 본다 */
function isRedirected({ places, project, shell }: ProgramPlace, extra: readonly string[]): boolean {
  const starts = places.flatMap((folder) => [folder, ...extra.map((path) => lookablePath(folder, path, shell))])
  if (starts.includes(null)) return true
  const files = new Set(starts.flatMap((from) => [...upward(from ?? project, project)].map((folder) => win32.join(folder, '.npmrc'))))
  return [...files].some((file) => {
    if (!existsSync(file)) return false
    try {
      return REDIRECTS.test(readFileSync(file, 'utf8'))
    } catch {
      return true
    }
  })
}

/** run 없이 적으면 스크립트가 아니라 도구 자신의 일이 되는 이름: 컴퓨터의 설정을 바꾸거나 새것을 받아 실행한다 */
const OWN_COMMANDS: Readonly<Record<Exclude<PackageTool, 'npm'>, readonly string[]>> = {
  pnpm: list('setup link ln unlink global config c set env store login logout self-update cache create init dlx import patch patch-commit server deploy approve-builds'),
  yarn: list('link unlink global config set cache create init login logout dlx import plugin policies'),
  bun: list('link unlink create init upgrade pm patch x')
}

const TEST_TEXT = /^(?:-t|-g|-k|--testNamePattern|--test-name-pattern|--grep|--grep-invert)$/
/** 시험 도구에 넘기는 이름(-t "GET /api")은 글이다 */
function testWords(words: readonly string[]): string[] {
  const kept: string[] = []
  for (let at = 0; at < words.length; at++) {
    // 다음이 옵션이면 글을 받지 않은 것이다
    if (TEST_TEXT.test(words[at])) at += words[at + 1]?.startsWith('-') ? 0 : 1
    else if (!/^(?:--testNamePattern|--grep)=/.test(words[at])) kept.push(words[at])
  }
  return kept
}

export const packageTool =
  (tool: PackageTool): ProgramRule =>
  (args, place) => {
    const use = packageUse(tool, args, place)
    // 스크립트는 가장 가까운 package.json이 있는 폴더에서 돈다
    return use && { ...use, alsoFrom: place.places.map((from) => packageFolder(from, place.project)) }
  }

function packageUse(tool: PackageTool, args: readonly ShellWord[], place: ProgramPlace): ProgramUse | null {
  if (args.length === 0) return tool === 'yarn' && isRedirected(place, []) ? null : { words: [] }
  if (args.length === 1 && /^(?:--version|-v|--help)$/.test(args[0].text)) return { words: [] }
  const spec = packageSpec(tool)
  const first = readOptions(args, spec, 1)
  if (!first) return null
  const folders = ['--prefix', '-C', '--dir', '--cwd'].flatMap((name) => first.values.get(name) ?? [])
  if (isRedirected(place, folders)) return null
  const sub = first.names[0]
  if (sub === undefined) return tool === 'yarn' || tool === 'pnpm' ? { words: first.checked } : null
  if (sub === 'exec' || (sub === 'x' && tool !== 'npm')) return first.given.size > 0 ? null : launch(first.tail[0]?.text === '--' ? first.tail.slice(1) : first.tail, place)
  const isRun = sub === 'run' || sub === 'run-script'
  if (tool !== 'npm') return runOther(tool, sub, isRun, first.tail, first.checked, place)
  // 설정 보기는 이름 하나만. 토큰은 npm도 보여 주지 않지만 이름에서 거른다
  if (sub === 'config') return first.tail.length === 2 && first.tail[0].text === 'get' && /^(?!.*(?:auth|token|pass))[a-z][a-z-]*$/i.test(first.tail[1].text) ? { words: [] } : null
  if (sub === 'init') return first.tail.length === 1 && /^(?:-y|--yes)$/.test(first.tail[0].text) ? { words: [] } : null
  if (!isRun && !PACKAGE_COMMANDS.includes(sub)) return null
  // -- 뒤는 스크립트의 인자다
  const split = args.findIndex(({ text }) => text === '--')
  const own = readOptions(split < 0 ? args : args.slice(0, split), isRun || isOrdinaryScript(sub) ? SCRIPT_FLAGS : spec)
  if (!own) return null
  const script = isRun ? own.names[1] : sub
  const passed = split < 0 ? [] : textsOf(args.slice(split + 1))
  const isTest = /^(?:t|tst|tests?)(?:$|[:_-])/.test(script ?? '')
  return { words: [...own.checked, ...own.names.slice(1), ...(isTest ? testWords(passed) : passed)] }
  }

/**
 * pnpm·yarn·bun. 스크립트 이름 뒤의 인자는 모두 스크립트의 것이다.
 * 없는 이름이면 컴퓨터의 아무 프로그램이나 실행하므로(bun run rm) 아는 이름만 받는다.
 */
function runOther(tool: PackageTool, sub: string, isRun: boolean, tail: readonly ShellWord[], checked: readonly string[], place: ProgramPlace): ProgramUse | null {
  if (!isRun && PACKAGE_COMMANDS.includes(sub) && !isOrdinaryScript(sub)) {
    const read = readOptions(tail, packageSpec(tool))
    return read && { words: [...checked, ...read.checked, ...read.names] }
  }
  if (!isRun && tool !== 'npm' && OWN_COMMANDS[tool].includes(sub)) return null
  const named = isRun ? readOptions(tail, packageSpec(tool), 1) : null
  if (isRun && !named) return null
  const script = named ? named.names[0] : sub
  const passed = textsOf(named ? named.tail : tail)
  if (script === undefined) return { words: [...checked] }
  const isKnown = isOrdinaryScript(script) || isScript(script, place) || (KNOWN_TOOLS.has(script) && isInstalled(script, place)) || (tool === 'bun' && SCRIPT_FILE.test(script))
  if (!isKnown) return null
  return { words: [...checked, script, ...(isOrdinaryScript(script) ? testWords(passed) : passed)] }
}

/** 도구마다 받을 하위 명령. null: 하위 명령이 없고 나머지는 파일 이름이나 거를 말이다 */
const KNOWN_TOOLS: ReadonlyMap<string, RegExp | null> = new Map<string, RegExp | null>([
  ...list('vitest jest mocha tsc vue-tsc svelte-check eslint oxlint stylelint prettier').map((name): [string, null] => [name, null]),
  ['playwright', /^(?:test|show-report|merge-reports)$/],
  ['vite', /^(?:build|dev|serve|preview|optimize)$/],
  ['next', /^(?:build|dev|start|lint|info|typegen)$/],
  ['nuxt', /^(?:build|dev|generate|preview|prepare|typecheck|analyze|check|lint)$/],
  ['astro', /^(?:build|dev|check|preview|sync|lint|typecheck)$/],
  ['electron-vite', /^(?:build|dev|preview|check|lint|typecheck)$/],
  ['biome', /^(?:check|lint|format|ci)$/],
  ['turbo', /^(?:run|build|test|lint|dev|typecheck|start|format|e2e)$/],
  ['nx', /^(?:test|build|lint|typecheck|run|run-many|affected|serve|e2e|format:check|format:write)$/],
  ['tsx', null],
  ['ts-node', null]
])
const TEST_TOOLS = list('vitest jest mocha playwright')
/** 새 설정을 만들거나 꾸러미를 설치하는 옵션 (줄여 쓴 것 포함) */
const SETS_UP = /^--?(?:init|inst)/

export const KNOWN_TOOL_NAMES: readonly string[] = [...KNOWN_TOOLS.keys()]

/** 아는 개발 도구. 모르는 도구는 받은 명령을 실행해 줄 수도 있으므로(npx c8 npm i -g) 묻는다 */
export function toolRule(name: string): ProgramRule | undefined {
  const tool = name.toLowerCase()
  if (!KNOWN_TOOLS.has(tool)) return undefined
  if (tool === 'tsx' || tool === 'ts-node') return nodeScript
  const inner = KNOWN_TOOLS.get(tool)
  return (args, place) => {
    const words = textsOf(args)
    if (words.some((word) => SETS_UP.test(word))) return null
    const first = words.find((word) => !isOption(word))
    if (inner && first !== undefined && !inner.test(first)) return null
    return TEST_TOOLS.includes(tool) ? { words: testWords(words) } : everyWord(args, place)
  }
}

/** npx: 프로젝트에 설치된 아는 도구만. 없으면 묻지 않고 내려받아 실행한다 */
export const launch: ProgramRule = (args, place) => {
  const read = readOptions(args, { letters: 'qy', flags: list('--no --no-install --offline --quiet --yes --bun --version') }, 1)
  if (!read) return null
  const name = read.names[0]
  if (name === undefined) return read.given.has('--version') ? { words: [] } : null
  return isInstalled(name, place) ? (toolRule(name)?.(read.tail, place) ?? null) : null
}
