// 스크립트를 실행하는 것과 빌드 도구가 받을 수 있는 인자. (programRules.ts가 모은다)
// 스크립트 파일이 꼭 있어야 한다: 없으면 글(-e)이나 표준 입력을 코드로 실행한다. 스크립트의 속은 보지 않는다.
import { existsSync, statSync } from 'node:fs'
import { win32 } from 'node:path'
import { isOption, list, lookablePath, readOptions, textsOf, type OptionSpec, type ProgramPlace, type ProgramRule, type ProgramUse } from './optionSpec'

/** 꾸러미에 든 스크립트(npm 자신, 받은 명령을 실행해 주는 도구)를 직접 부르면 packageRules.ts의 규칙을 지나치게 된다 */
const PACKAGE_CLI = /[\\/]node_modules(?:[\\/]|$)/i
/** 불러올 모듈: 이름이나 경로만 (data: 주소는 글을 코드로 실행한다) */
const MODULE_NAME = /^(?:[A-Za-z]:[\\/])?[\w@./\\-]+$/

const NODE: OptionSpec = {
  letters: 'vh',
  flags: list(`--check --test --watch --inspect --inspect-brk --enable-source-maps --no-warnings --expose-gc --trace-warnings --trace-deprecation --trace-uncaught --throw-deprecation
    --experimental-strip-types --experimental-transform-types --experimental-vm-modules --experimental-test-coverage --test-only --version --help`),
  optional: list('--max-old-space-size --env-file --env-file-if-exists --test-reporter --test-concurrency --test-timeout --inspect --stack-trace-limit'),
  texts: ['--test-name-pattern'],
  paths: list('-r --require --import')
}

function scriptUse(script: string, rest: readonly string[], checked: readonly string[], { places }: ProgramPlace): ProgramUse | null {
  if (places.some((folder) => PACKAGE_CLI.test(win32.resolve(folder, script)))) return null
  return { words: [...checked, script, ...rest], script }
}

/** 어느 폴더에서 보아도 있는 파일인지: 없으면 bash는 PATH에서 같은 이름의 프로그램을 찾는다 */
const isThere = (script: string, { places, shell }: ProgramPlace): boolean =>
  places.every((folder) => {
    try {
      const path = lookablePath(folder, script, shell)
      return path !== null && statSync(path).isFile()
    } catch {
      return false
    }
  })

export const nodeScript: ProgramRule = (args, place) => {
  const read = readOptions(args, NODE, 1)
  if (!read || !['-r', '--require', '--import'].flatMap((name) => read.values.get(name) ?? []).every((name) => MODULE_NAME.test(name))) return null
  const [script] = read.names
  if (script === undefined) return ['--test', '--version', '--help', '-v', '-h'].some((name) => read.given.has(name)) ? { words: read.checked } : null
  // node inspect -e, tsx watch: 스크립트가 아니라 하위 명령이다
  if (['inspect', 'watch', 'repl'].includes(script)) return null
  return scriptUse(script, textsOf(read.tail), read.checked, place)
}

// ---------- 파이썬 ----------

const PYTHON_FLAG = /^(?:-[uBOsSEIvq]+|-[23](?:\.[0-9]+)?(?:-[0-9]+)?)$/
const PYTEST: OptionSpec = {
  letters: 'xqvsl',
  flags: list('--lf --ff --nf --sw --stepwise --last-failed --failed-first --no-header --no-summary --collect-only --co --exitfirst --verbose --quiet --showlocals --cov --cov-append --version --durations-min --strict-markers --runxfail --disable-warnings'),
  optional: list('--cov --cov-report --cov-config --tb --maxfail --durations --color --junitxml --basetemp --rootdir --capture --timeout'),
  texts: list('-k -m -n -W'),
  paths: list('--ignore --deselect --confcutdir')
}
const PYTHON_TOOL: OptionSpec = {
  letters: 'qvs',
  flags: list('--check --check-only --diff --fix --strict --quiet --verbose --ignore-missing-imports --show-error-codes --pretty --no-cache --no-incremental --statistics --count --show-source --unsafe-fixes --preview --version --watch --atomic'),
  optional: list('--python-version --max-line-length --line-length --profile --select --ignore --extend-ignore --exclude --output-format --target-version'),
  texts: list('--select --ignore --line-length -l --max-line-length --profile'),
  paths: list('--config --config-file --exclude')
}
const spec =
  (option: OptionSpec): ProgramRule =>
  (args) => {
    const read = readOptions(args, option)
    return read && { words: [...read.checked, ...read.names] }
  }
export const pytest = spec(PYTEST)
export const pythonTool = spec(PYTHON_TOOL)
const PYTHON_MODULES: Readonly<Record<string, ProgramRule>> = {
  pytest,
  ...Object.fromEntries(list('mypy flake8 black isort ruff').map((name) => [name, pythonTool])),
  unittest: spec({ letters: 'vqfcb', flags: list('--verbose --quiet --failfast'), texts: ['-k'], paths: list('-s -p -t') }),
  venv: spec({ flags: list('--clear --upgrade --without-pip --upgrade-deps') }),
  'json.tool': spec({ flags: list('--sort-keys --json-lines --compact --no-ensure-ascii') }),
  build: spec({ letters: 'swn', flags: list('--sdist --wheel --no-isolation'), paths: list('-o --outdir') })
}

const PIP: OptionSpec = {
  letters: 'qvUe',
  flags: list('--upgrade --quiet --verbose --no-deps --no-cache-dir --pre --editable --yes --outdated --uptodate --version --disable-pip-version-check'),
  paths: list('-r --requirement -c --constraint'),
  texts: ['--format']
}
/** 설치는 프로젝트의 가상 환경 것을 경로로 불렀을 때만: 아니면 컴퓨터에 설치한다 */
export const pip: ProgramRule = (args, { isLocal }) => {
  const read = readOptions(args, { ...PIP, letters: `${PIP.letters}y` })
  if (!read) return null
  const [sub, ...names] = read.names
  if (sub === undefined) return read.given.has('--version') ? { words: [] } : null
  return list('list show freeze check').includes(sub) || (isLocal && ['install', 'uninstall'].includes(sub)) ? { words: [...read.checked, ...names] } : null
}

export const python: ProgramRule = (args, place) => {
  const at = args.findIndex(({ text }) => !PYTHON_FLAG.test(text))
  const first = args[at]?.text
  if (first === undefined) return null
  if (args.length === 1 && /^(?:--version|-V)$/.test(first)) return { words: [] }
  const rest = args.slice(at + 1)
  if (first !== '-m') return isOption(first) || !/\.pyw?$|[\\/]/i.test(first) ? null : scriptUse(first, textsOf(rest), [], place)
  const name = rest[0]?.text ?? ''
  const given = rest.slice(1)
  if (name === 'pip') return pip(given, place)
  if (Object.hasOwn(PYTHON_MODULES, name)) return PYTHON_MODULES[name](given, place)
  // 프로젝트 안의 모듈
  const path = name.replaceAll('.', '/')
  const isOwn = /^[A-Za-z_][\w.]*$/.test(name) && place.places.every((folder) => [`${path}.py`, `${path}/__main__.py`].some((file) => existsSync(win32.join(folder, file))))
  return isOwn ? { words: textsOf(given) } : null
}

// ---------- 셸 스크립트 ----------

export const shellScript: ProgramRule = (args, place) => {
  const [script, ...rest] = textsOf(args)
  return script === undefined || !/^[\w./\\:]/.test(script) || !isThere(script, place) ? null : scriptUse(script, rest, [], place)
}
export const powershellFile: ProgramRule = (args, place) => {
  const words = textsOf(args)
  const at = words.findIndex((word) => /^-file$/i.test(word))
  const script = words[at + 1]
  if (at < 0 || !script || !/^[\w.:]/.test(script)) return null
  return /^(?:(?:-NoProfile|-NoLogo|-NonInteractive|-ExecutionPolicy \w+)(?: |$))*$/i.test(words.slice(0, at).join(' ')) ? scriptUse(script, words.slice(at + 2), [], place) : null
}

// ---------- 빌드 도구: 첫 낱말이 아는 하위 명령이고, 아는 옵션만 있을 때 ----------

/** ownArgs: 이 하위 명령은 이름이나 -- 뒤의 인자를 만든 프로그램에 넘긴다 */
const builder =
  (subs: readonly string[], option: OptionSpec, ownArgs: readonly string[] = []): ProgramRule =>
  (args) => {
    const [sub, ...rest] = args
    if (sub === undefined) return null
    if (args.length === 1 && /^(?:--version|--info|--help|-V)$/.test(sub.text)) return { words: [] }
    if (!subs.includes(sub.text)) return null
    const split = rest.findIndex(({ text }) => text === '--')
    const read = readOptions(split < 0 ? rest : rest.slice(0, split), option, ownArgs.includes(sub.text) ? 1 : Infinity)
    return read && { words: [...read.checked, ...read.names, ...textsOf(read.tail), ...(split < 0 ? [] : textsOf(rest.slice(split + 1)))] }
  }

export const cargo = builder(
  list('build b test t check c clippy fmt bench doc run r add remove rm update clean tree metadata new init fix search publish package vendor version'),
  {
    letters: 'rqv',
    flags: list(`--release --all --workspace --all-targets --all-features --no-default-features --quiet --verbose --lib --bins --bin --tests --test --examples --benches --no-run --check --locked --frozen
      --offline --no-deps --dev --build --optional --allow-dirty --allow-staged --dry-run --no-verify --no-fail-fast --doc`),
    optional: list('--message-format --color --jobs'),
    texts: list('-p --package --features -F -j --jobs --profile --example --target --message-format --edition --name --vers --rename --exclude'),
    paths: list('--manifest-path --target-dir --path')
  }
)
export const go: ProgramRule = (args, place) => {
  // 이름@판 은 내려받아 실행하거나 설치한다
  if (args.some(({ text }) => text.includes('@') && args[0]?.text !== 'get')) return null
  // cmd/go 는 go 자신이다: go run cmd/go env -w
  if (args.some(({ text }) => text.startsWith('cmd/'))) return null
  // go는 긴 옵션도 줄표 하나로 적는다
  const plain = args.map((word) => ({ ...word, text: word.text.replace(/^-(?=[a-z]{2,})/, '--') }))
  return builder(
    list('build test vet fmt run version mod work generate get list doc clean'),
    {
      letters: 'vuxna',
      flags: list('--race --cover --short --json --failfast --trimpath --benchmem'),
      optional: list('--race --cover --short --count --timeout --mod --parallel --cpu --run --bench --tags --coverprofile --benchtime'),
      texts: list('--run --bench --count --timeout --tags --parallel'),
      paths: list('-o --coverprofile')
    },
    ['run']
  )(plain, place)
}
export const dotnet = builder(
  list('build test run restore publish clean new add remove list sln format pack'),
  {
    letters: '',
    flags: list('--no-restore --no-build --nologo --self-contained --no-incremental --force --blame --include-prerelease --verify-no-changes --no-launch-profile --outdated'),
    optional: list('--self-contained'),
    texts: list('-c --configuration -v --verbosity -f --framework --filter --version --launch-profile -n --name -lang'),
    paths: list('-o --output --project --results-directory -r --runtime')
  }
)
/** dotnet new install 은 사용자 폴더에 틀을 설치한다 */
export const dotnetSafe: ProgramRule = (args, place) => (args[0]?.text === 'new' && args.some(({ text }) => /^(?:install|uninstall|update|-i|-u|--install|--uninstall)$/i.test(text)) ? null : dotnet(args, place))

export const make: ProgramRule = (args) => {
  const plain = args.filter(({ text }) => !/^-j[0-9]*$/.test(text))
  const read = readOptions(plain, { letters: 'kBnsw', flags: list('--silent --keep-going --always-make --dry-run --version'), paths: list('-C -f --directory --file') })
  // 이름=값 은 셸이나 설치할 곳을 바꿀 수 있다: 평범한 이름과 값만
  const isTarget = (name: string): boolean => /^(?!.*install)[\w.:/-]+$/i.test(name) || /^(?!SHELL|MAKE|PATH|HOME|DESTDIR|PREFIX|BINDIR|CC=|CXX=)[A-Z_][A-Z0-9_]*=[\w.-]*$/i.test(name)
  return read && read.names.every(isTarget) ? { words: [...read.checked, ...read.names] } : null
}

/** 모든 낱말이 이 모양일 때만 */
const shaped =
  (pattern: RegExp): ProgramRule =>
  (args) =>
    args.length > 0 && args.every(({ text }) => pattern.test(text)) ? { words: textsOf(args) } : null
const JVM_FLAG = '-[qo]|--(?:quiet|info|stacktrace|offline|no-daemon|version|continue|parallel|rerun-tasks|no-build-cache|console=plain)'
export const maven = shaped(new RegExp(`^(?:${JVM_FLAG}|clean|validate|compile|test-compile|test|package|verify|build|check|dependency:tree|-DskipTests|-Dtest=[\\w.*#]+)$`))
export const gradle = shaped(new RegExp(`^(?:${JVM_FLAG}|:?(?:[\\w-]+:)*(?:(?:clean|build|test|check|assemble|bundle|compile|lint|process|generate)(?:[A-Z]\\w*)?|classes|testClasses|tasks|run|bootRun|dependencies|[a-z]+Test)|--tests|[\\w.*]+Test[\\w.*]*)$`))
export const java: ProgramRule = (args) => (args.length === 1 && /^--?version$/.test(args[0].text) ? { words: [] } : null)
