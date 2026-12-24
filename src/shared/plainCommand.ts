// 자동 수락(auto)에서 묻지 않고 실행해도 되는 명령의 모양. 여기에 적힌 모양과 줄 전체가 딱 맞을 때만 묻지 않는다.
//
// 막을 것을 적지 않고 받을 것만 적는다. 도구마다 쓸 수 있는 옵션을 따로 정한다: 같은 옵션도 도구마다 뜻이 다르다.
// (python -v 는 입력을 코드로 실행하고, mocha -n 은 node 옵션을 넘기고, git grep -O 는 프로그램을 실행한다)
// `|` 뒤에는 글을 추리는 명령만 온다: PowerShell은 앞 명령의 결과를 파일 경로로 받아 어디든 읽을 수 있다.
// 여러 번 뚫어 보고 고친 규칙이다(2026-12-24). 넓힐 때는 tests/main/autoAcceptSamples.ts의 위험 표본부터 늘릴 것.
//
// 앱(JavaScript)과 터미널 지휘자의 hook(.NET), agy 권한 설정(Go)이 같은 정규식 원문을 쓰므로 셋이 똑같이 읽는 문법만 쓴다:
// 원문은 ASCII만, 앞보기·뒤보기·되부르기 없음, 작은따옴표 없음(\x27). 대소문자는 가리지 않는다(-o 를 받으면 -O 도 받는 것이다).
// 같은 글에 두 갈래가 맞지 않게 한다: 겹치면 맞지 않는 긴 줄에서 끝없이 되짚는다.
// 자주 쓰는 조각은 %이름% 으로 적고 쓰기 직전에 펼친다: 펼친 글은 길어서 hook의 명령줄에 그대로 넣을 수 없다.
//
// 한계: 시험·빌드가 부르는 프로젝트 안 코드의 속은 보지 않는다. (화면의 설명에도 적혀 있다)

const HANGUL = String.raw`\uAC00-\uD7A3`
const SP = ' +'
const NUMBER = '[0-9]+'
const oneOf = (items: readonly string[]): string => `(?:${items.join('|')})`
/** 빈칸으로 이어지는 인자들 (없어도 된다) */
const args = (...kinds: readonly string[]): string => `(?:${SP}${oneOf(kinds)})*`
/** 하나 이상 */
const some = (...kinds: readonly string[]): string => `(?:${SP}${oneOf(kinds)})+`

// ---------- 이름 붙인 조각 ----------

/** 낱말: 영문·숫자·_·한글로 시작한다. (점으로 시작하는 숨김 파일, .. , ~ , 옵션, 드라이브 C: , 쉼표 목록은 맞지 않는다) */
const WORD = '%W%'
/** 프로젝트 안의 파일이나 폴더 하나 (상대 경로, 따옴표로 감싸도 된다). 프로젝트 폴더 자신(.)은 아니다 */
const FILE = '%F%'
/** 비밀이 들지 않는 확장자의 별표 (src/*.ts) */
const GLOB = '%G%'
/** 커밋 글, 시험 이름 */
const TEXT = '%T%'
/** 찾을 글 */
const PATTERN = '%P%'
const EXE = '%E%'
/** 프로젝트에 설치된 도구를 부르는 앞부분. (설치되어 있는지는 쓰는 쪽에서 본다: npx는 없으면 묻지 않고 내려받는다) */
const NPX = '%N%'
/** grep -A3. 띄어 쓴 -A 3 은 받지 않는다: 소문자 -a 는 값을 받지 않아 3이 찾을 글이 되고, 찾을 글이 파일 이름으로 밀린다 */
const CONTEXT = `-(?:[ABCm]|-(?:context|after-context|before-context)=)${NUMBER}`
/** 이름만으로 시험·빌드임을 아는 스크립트 (npm run test:unit). 다른 이름은 묻는다 */
const SCRIPT_PART =
  '(?:tests?|build|lint|typecheck|types?|tsc|check|format|fmt|unit|e2e|integration|coverage|watch|dev|start|ci|all|client|server|web|app|main|renderer|ui|api|css|js|ts|docs|storybook)'
/** 프로젝트 폴더 자신 */
const HERE = '%I%'
/** 여러 번 나오는 긴 조각 (hook의 명령줄 길이를 줄인다) */
const SCRIPT = '%A%'
const REPORTER = '%R%'
const GIT = '%K%'
const GREP_FLAGS = '%L%'
/** grep의 찾을 글. -E(정규식)는 바로 앞에만: 소문자 -e 로 읽히면 바로 다음 것을 찾을 글로 가져간다 */
const SEARCH = '%Q%'

const TEXT_EXTENSION = 'tsx?|jsx?|mjs|cjs|mts|cts|css|scss|html?|vue|svelte|md|csv|py|go|rs|java|kt|swift|dart|cs|c|h|cpp|hpp|rb|php|sql'
/** Grep 도구의 glob으로 받을 모양: 정해진 확장자로 끝나는 별표 (src 아래의 *.{ts,tsx} 등) */
export const PLAIN_GLOB = new RegExp(
  String.raw`^(?:(?:[A-Za-z0-9_${HANGUL}][\w.@+${HANGUL}-]*|\*\*?)/)*(?:[A-Za-z0-9_${HANGUL}][\w.@+${HANGUL}-]*)?\*\.(?:(?:${TEXT_EXTENSION})|\{(?:${TEXT_EXTENSION})(?:,(?:${TEXT_EXTENSION}))*\})$`
)

/** 조각의 이름과 원문. 앞에서부터 차례로 펼친다 (앞의 조각이 뒤의 조각을 쓸 수 있다) */
export type Pieces = readonly (readonly [name: string, body: string])[]

/** knowsShell: 어느 셸이 읽을지 아는지. 모르면(agy) 셸마다 뜻이 다른 작은따옴표·세미콜론·버리는 곳을 받지 않는다 */
function piecesOf(knowsShell: boolean): Pieces {
  const wrap = (body: string): string => `(?:"${body}"${knowsShell ? String.raw`|\x27${body}\x27` : ''})`
  // 셸이 바꾸는 글자($ ` %), 따옴표, cmd로 넘어가면 명령을 잇는 글자(& < >)는 없다. 역슬래시는 뒤에 보통 글자가 올 때만.
  const plain = String.raw` !#()*+,./0-9:;=?@A-Z\[\]_a-z{}~${HANGUL}`
  // 찾을 글은 grep·git·rg 같은 exe에만 가므로 cmd가 특별하게 보는 글자(& < > |)도 글일 뿐이다. 화살표·체크 같은 기호도 받는다
  const search = String.raw`${plain}|^&<>\u00B7\u00D7\u2026\u2190-\u2193\u2713-\u2718`
  const LINES = '[0-9]+(?:,[0-9]+)?p'
  const quotedSearch = (other: string, escaped = ''): string => String.raw`(?:[${search}${other}]|\x5C[${search}${escaped}-])(?:[${search}${other}-]|\x5C[${search}${escaped}-])*`
  return [
    [GIT, String.raw`git(?:\.exe)?(?:${SP}--no-pager)?(?:${SP}-C${SP}(?:${FILE}|${HERE}))?${SP}`],
    [SCRIPT, `${SCRIPT_PART}(?:[:_-]${SCRIPT_PART})*`],
    [REPORTER, '--reporter=(?:dot|line|list|verbose|default|basic|spec|min|tap)'],
    // 줄 번호로 고르기: sed -n 1,20p
    ['%X%', `(?:${LINES}|${wrap(`${LINES}(?:;${LINES})*`)})`],
    // git에서 뺄 파일: ":!package-lock.json"
    ['%Z%', wrap(`:!(?:${WORD}/)*${WORD}`)],
    // 앞의 글을 그대로 넘기기. PowerShell의 cat은 다른 명령이라 셸을 알 때만 받는다 (PowerShell은 쓰는 쪽에서 막는다)
    ['%Y%', knowsShell ? `|cat(?:${SP}-[nA])?` : ''],
    [GREP_FLAGS, `(?:${SP}(?:-[hilnowv]{1,5}|${CONTEXT}))*`],
    [SEARCH, `(?:${SP}-[hilnowv]{0,4}e)?${SP}${PATTERN}`],
    [HERE, `(?:\\./?|${wrap(String.raw`\./?`)})`],
    [NPX, `(?:(?:npx|bunx)${EXE}${SP}|pnpm${EXE}${SP}exec${SP})?`],
    // 커밋 글: git은 exe라 큰따옴표 안의 작은따옴표도 글일 뿐이다
    ['%M%', `(?:"[${plain}\\x27][${plain}\\x27-]*"${knowsShell ? String.raw`|\x27[${plain}][${plain}-]*\x27` : ''})`],
    [TEXT, wrap(`[${plain}][${plain}-]*`)],
    [PATTERN, `(?:"${quotedSearch(String.raw`\x27`)}"${knowsShell ? String.raw`|\x27${quotedSearch(String.raw`"$%\x60`, '$')}\x27` : ''}|${WORD})`],
    [GLOB, `(?:%B%|${wrap('%B%')})`],
    ['%B%', String.raw`(?:\./)?(?:(?:${WORD}|\*\*?)/)*(?:${WORD})?\*\.(?:${TEXT_EXTENSION})`],
    [FILE, String.raw`(?:(?:\./)?(?:%H%|${WORD})(?:/@?${WORD})*/?|${wrap(String.raw`(?:\./)?(?:%H%|%S%)(?:/%S%)*/?`)})`],
    [EXE, String.raw`(?:\.(?:exe|cmd))?`],
    // 점으로 시작하지만 봐도 되는 것
    ['%H%', String.raw`\.(?:gitignore|gitattributes|editorconfig|github|multiterm/runs)`],
    // 앞에 빈칸이 꼭 있어야 한다: 셸은 a2>b 를 a 2>b 로 읽지 않지만, 규칙이 "2"를 파일 이름으로 읽을 수 있다
    ['%D%', knowsShell ? String.raw`(?: +2>&1| +[12]?> ?(?:/dev/null|\$null))*` : '(?: +2>&1)?'],
    ['%J%', knowsShell ? String.raw` *(?:;|&&|\|\||\r?\n)[ \r\n]*` : String.raw` *(?:&&|\|\|) *`],
    ['%S%', `[A-Za-z0-9_${HANGUL}][A-Za-z0-9_.+@ ()${HANGUL}-]*`],
    [WORD, `[A-Za-z0-9_${HANGUL}][A-Za-z0-9_.+@${HANGUL}-]*`]
  ]
}

const expand = (template: string, pieces: Pieces): string => pieces.reduce((text, [name, body]) => text.replaceAll(name, () => body), template)

// ---------- 시험·빌드·검사 ----------

const COUNT_FLAG = `--(?:workers|retries|bail|maxfail|max-warnings|testTimeout|test-timeout)(?:=| +)${NUMBER}`
const NAMED_TEST = (flag: string): string => `${flag}${SP}(?:${TEXT}|${WORD})`

/** 프로젝트 안의 스크립트 파일 하나 */
const scriptFile = (extension: string): string => String.raw`(?:\./)?(?:${WORD}/)*${WORD}\.(?:${extension})`
/** 스크립트 스스로가 받는 인자 */
const OWN_ARGS = args(FILE, `--[a-z][a-z-]*(?:=${WORD})?`)

/** JavaScript 시험·검사 도구와 각각의 옵션 */
const JS_TOOLS: readonly string[] = [
  `vitest${args(FILE, REPORTER, COUNT_FLAG, '--(?:run|coverage|silent|passWithNoTests|changed|no-color|watch=false)', NAMED_TEST('-t'))}`,
  `jest${args(FILE, COUNT_FLAG, '--(?:coverage|runInBand|ci|silent|verbose|passWithNoTests|watchAll=false|no-color)', NAMED_TEST('-t'))}`,
  `mocha${args(FILE, REPORTER, '--(?:bail|no-color)', NAMED_TEST('-g'))}`,
  `playwright${SP}test${args(FILE, REPORTER, COUNT_FLAG, `--project=${WORD}`, '--headed', NAMED_TEST('-g'))}`,
  `(?:tsc|vue-tsc)${args('--(?:noEmit|pretty|skipLibCheck|strict|build|incremental)', '-b', `(?:-p|--project)${SP}(?:${FILE}|${HERE})`, FILE)}`,
  `svelte-check|(?:vite|next|nuxt|astro|electron-vite)${SP}(?:build|check|lint|typecheck)`,
  `(?:eslint|oxlint|stylelint)${args(FILE, GLOB, HERE, COUNT_FLAG, '--(?:fix|quiet|cache|deny-warnings|no-color)')}`,
  `prettier${args(FILE, GLOB, HERE, '--(?:check|write|no-color)', '-[cw]')}`,
  `biome${SP}(?:check|lint|format)${args(FILE, HERE, '--(?:write|fix)')}`,
  `(?:tsx|ts-node)${SP}${scriptFile('js|mjs|cjs|tsx?|mts')}${OWN_ARGS}`,
  `turbo${SP}run${some(SCRIPT)}`,
  `nx${SP}(?:test|build|lint|typecheck)${SP}${WORD}`
]

const PYTHON_TOOLS: readonly string[] = [
  `pytest${args(FILE, '-(?:x|q|vv?|s)', '--(?:cov|lf|ff|no-header|tb=(?:short|long|line|no|auto))', `--maxfail=${NUMBER}`, NAMED_TEST('-k'))}`,
  `(?:mypy|flake8|black|isort|ruff${SP}(?:check|format))${args(FILE, HERE, '--(?:check|diff|fix|strict|quiet)')}`
]

const RUN_FLAGS = args('--silent', '-s', '--if-present')
const JVM_GOAL = '(?:test|build|check|compile|verify|package|assemble|classes|testClasses)'
const JVM_FLAG = '-q|--(?:quiet|info|stacktrace|offline|no-daemon|version)|-DskipTests'

const TOOLS: readonly string[] = [
  // npm run은 package.json에 적힌 이름만 실행한다. 다른 도구의 run은 없는 이름이면 컴퓨터의 아무 프로그램이나 실행하므로(bun run rm) 아는 이름만
  `(?:(?:npm|pnpm|yarn|bun)${EXE}${SP}(?:test|t|start|build|lint|typecheck)|npm${EXE}${SP}(?:run|run-script)${RUN_FLAGS}${SP}[A-Za-z0-9][A-Za-z0-9_:.-]*|(?:pnpm|yarn|bun)${EXE}${SP}run${RUN_FLAGS}${SP}${SCRIPT})(?:${SP}--)?${args(FILE, REPORTER, COUNT_FLAG, '--(?:silent|if-present|run|coverage|verbose|fix|runInBand|ci|headed|watch=false|no-color|workspaces)')}`,
  `(?:npm|pnpm|yarn)${EXE}${SP}(?:ls|list|outdated)${args(WORD, `--(?:all|json|depth=${NUMBER})`)}`,
  ...JS_TOOLS.map((tool) => `${NPX}(?:${tool})`),
  `cargo${EXE}${SP}(?:build|test|check|clippy|fmt|bench|doc)${args(FILE, '--(?:release|all|workspace|all-targets|all-features|quiet|verbose|lib|bins|tests|no-run|check)', `-p${SP}${WORD}`)}(?:${SP}--${args(WORD, `--(?:nocapture|test-threads=${NUMBER}|check)`)})?`,
  `go${EXE}${SP}(?:build|test|vet|fmt|version)${args(FILE, String.raw`\./\.\.\.`, HERE, '-(?:v|race|cover|short)', `-count=${NUMBER}`, `-run${SP}${WORD}`)}`,
  `dotnet${EXE}${SP}(?:build|test)${args(FILE, '--(?:no-restore|no-build)', `-c${SP}(?:Debug|Release)`)}`,
  // `이름:목표`는 gradle에서만 하위 프로젝트다 (maven에서는 플러그인이라 이미지를 올리는 것도 있다)
  String.raw`(?:\./mvnw|mvnw?)${EXE}${some(JVM_GOAL, JVM_FLAG)}`,
  String.raw`(?:\./)?gradlew?(?:\.bat)?${some(`:?(?:[A-Za-z0-9_-]+:)*${JVM_GOAL}`, JVM_FLAG)}`,
  `make${EXE}${some('all|build|test|check|lint|format', '-j[0-9]*')}`,
  ...PYTHON_TOOLS.map((tool) => `(?:(?:python3?|py)${EXE}${SP}-m${SP})?(?:${tool})`),
  `node${EXE}(?:${SP}--check)?${SP}${scriptFile('js|mjs|cjs|ts|mts')}${OWN_ARGS}`,
  `(?:python3?|py)${EXE}${SP}${scriptFile('py')}${OWN_ARGS}`,
  `cargo${EXE}${SP}run(?:${SP}--release)?|dotnet${EXE}${SP}run`,
  `(?:node|npm|npx|pnpm|yarn|bun|git|python3?|py|cargo|dotnet|java)${EXE}${SP}--version`
]

// ---------- git과 GitHub: 보기와, 되돌릴 수 있는 커밋 ----------

/** HEAD~3, main~1..dev, HEAD^ */
const GIT_REF = String.raw`${WORD}(?:~[0-9]*|\^+)(?:\.\.\.?${WORD})?`
/** HEAD:src/a.ts */
const GIT_OLD_FILE = String.raw`HEAD(?:~[0-9]*|\^+)?:${FILE}`
const GIT_FLAG = `(?:--|-(?:${NUMBER}|[abnpsuwz]|sb|uno|U${NUMBER})|--(?:${[
  ...['stat', 'shortstat', 'numstat', 'oneline', 'short', 'branch', 'porcelain', 'name-only', 'name-status', 'cached', 'staged', 'graph', 'all', 'decorate', 'no-color', 'merges', 'no-merges'],
  ...['abbrev-ref', 'show-toplevel', 'verify', 'tags', 'others', 'modified', 'exclude-standard', 'follow', 'reverse', 'first-parent', 'patch', 'no-patch', 'word-diff', 'since', 'until', 'author'],
  ...['max-count', 'untracked-files', 'ignore-all-space', 'ignore-space-change', 'ignore-cr-at-eol', 'ignore-blank-lines', 'no-renames', 'summary', 'date', 'left-right']
].join('|')})(?:=${WORD})?|--(?:format|pretty)=(?:%[A-Za-z0-9%:,._-]+|"%[A-Za-z0-9% :,._|()<>/-]+"))`

const GIT_FORMS: readonly string[] = [
  `${GIT}(?:status|diff|log|show|rev-parse|ls-files|blame|shortlog|describe)${args(GIT_FLAG, GIT_REF, GIT_OLD_FILE, HERE, FILE, GLOB, '%Z%')}`,
  `${GIT}add${some('-A', '-u', '--all', HERE, FILE, GLOB)}`,
  `${GIT}commit${args('-a', '--all', '-q', '--quiet')}(?:${SP}-a?m${SP}%M%)+`,
  `${GIT}branch${args('--show-current', '--list', '--all', '-a', '-r', '-vv?')}`,
  `${GIT}(?:remote${SP}-v|(?:stash|worktree)${SP}list|tag)`,
  // o는 받지 않는다: git grep -O<이름>은 그 이름의 프로그램을 실행한다
  `${GIT}grep${args('-[nilw]{1,3}', CONTEXT)}(?:${SP}-[nilw]{0,3}e)?${SP}${PATTERN}(?:${SP}--)?${args(FILE, GLOB)}`,
  `gh${EXE}${SP}(?:pr|issue|run|repo|release)${SP}(?:view|list|status|diff|checks)${args(WORD, `--(?:state|limit)(?:=| +)${WORD}`, '--json(?:=| +)[A-Za-z,]+', '--(?:comments|name-only|log|log-failed)')}`
]

// ---------- 읽기 ----------

/** 폴더째 찾기: r이 꼭 들어 있다 (다른 옵션과 겹치지 않는다) */
const GREP_DEEP = `[ef]?grep${GREP_FLAGS}${SP}-[hilnowv]*r[hilnorwv]*`
const INCLUDE = `--include=${GLOB}`
const INCLUDES = some(INCLUDE)
/** 찾을 글 뒤에 오는 옵션. 여기서는 값이 밀려도 프로젝트 안의 파일 이름이 될 뿐이다 */
const LATE_FLAG = `-(?:[hilnowvr]{1,5}|[ABC] ?${NUMBER})`

/** 폴더째 찾기는 폴더를 적었거나 확장자를 적었을 때만 (프로젝트 전체를 찾으면 .env 같은 비밀도 나온다) */
const TEXT_READS: readonly string[] = [
  `(?:cat|type|gc|Get-Content)${some(FILE, GLOB, '-n', '-Raw', `-(?:Tail|TotalCount)${SP}${NUMBER}`, `-Encoding${SP}utf-?8`)}`,
  `(?:head|tail)${args(FILE, `-[nc] ?[+]?${NUMBER}`, `-${NUMBER}`)}`,
  // sed는 줄을 골라 보여 주는 모양만 (w·e 명령은 파일에 쓰거나 실행한다)
  `sed${SP}-n${SP}%X%${some(FILE)}`,
  `wc${args('-[lwc]', FILE, GLOB)}`,
  // 파일이나 폴더가 꼭 하나는 있어야 한다: 없이 -r 만 있으면 프로젝트 전체를 찾는다
  `[ef]?grep${GREP_FLAGS}${SEARCH}${args(LATE_FLAG)}${SP}(?:${FILE}|${GLOB})${args(FILE, GLOB, LATE_FLAG)}`,
  `${GREP_DEEP}(?:${GREP_FLAGS}(?:${INCLUDES}${SEARCH}${some(FILE, HERE)}|${SEARCH}(?:${some(FILE, GLOB)}${args(INCLUDE, LATE_FLAG)}|(?:${SP}${HERE})${some(INCLUDE)}))|e${SP}${PATTERN}(?:${some(FILE, GLOB)}${args(INCLUDE, LATE_FLAG)}|(?:${SP}${HERE})${some(INCLUDE)}))`,
  `rg${args('-[hilnowv]{1,5}', CONTEXT, `-g${SP}${GLOB}`, `-t${SP}${WORD}`)}${SEARCH}${args(FILE, HERE, `-g${SP}${GLOB}`)}`,
  `(?:sls|Select-String)${SP}(?:-Pattern${SP})?${PATTERN}(?:${SP}-SimpleMatch)?${SP}(?:-Path${SP})?(?:${FILE}|${GLOB})`,
  `(?:sls|Select-String)${SP}-Path${SP}(?:${FILE}|${GLOB})${SP}-Pattern${SP}${PATTERN}(?:${SP}-SimpleMatch)?`,
  `(?:echo|Write-Output|Write-Host)${args(TEXT, WORD, '"-[=-]*"')}`
]
/** 이름만 늘어놓는 것 */
const LISTINGS: readonly string[] = [
  `(?:ls|dir|gci|Get-ChildItem)${args(FILE, HERE, GLOB, '-[alhrt1]{1,3}', '-(?:Recurse|Name|File|Directory|Force)', `-Depth${SP}${NUMBER}`, `-Filter${SP}${GLOB}`)}`,
  `find${SP}(?:${FILE}|${HERE})${args(`-type${SP}[fd]`, `-(?:max|min)depth${SP}${NUMBER}`, `-i?name${SP}${PATTERN}`)}`
]
/** 다른 명령에 이어 주지 않는 것 */
const SINGLES: readonly string[] = [
  `(?:cd|sl|Set-Location)${SP}(?:${FILE}|${HERE})`,
  `mkdir(?:${SP}-p)?${SP}${FILE}`,
  `Test-Path${SP}${FILE}`,
  `(?:which|where|gcm|Get-Command)${EXE}${SP}${WORD}`,
  `sleep${SP}${NUMBER}|Start-Sleep(?:${SP}-(?:Seconds|Milliseconds|s))?${SP}${NUMBER}`,
  'pwd|Get-Location|date|Get-Date|true'
]

// ---------- `|` 뒤에 올 수 있는 것: 받은 글을 추리기만 한다 (파일 이름을 받지 않는다) ----------

const COMMON_FILTERS: readonly string[] = [
  `(?:head|tail)(?:${SP}-[nc] ?[+]?${NUMBER}|${SP}-${NUMBER})?`,
  `cut${SP}-c[0-9,-]+|sed${SP}-n${SP}%X%`,
  `wc(?:${SP}-[lwc])?`,
  `sort(?:${SP}-[nru]{1,3})?`,
  `uniq(?:${SP}-c)?`,
  `[ef]?grep${GREP_FLAGS}${SEARCH}`,
  `Select-Object${some(`-(?:First|Last|Skip)${SP}${NUMBER}`)}`,
  `Measure-Object(?:${SP}-Line)?`
]
/** 파일 목록 뒤의 Select-String은 그 파일들의 속을 읽으므로, 글 뒤에서만 받는다 */
const TEXT_FILTERS: readonly string[] = [...COMMON_FILTERS, `(?:sls|Select-String)${SP}(?:-Pattern${SP})?${PATTERN}(?:${SP}-SimpleMatch)?`, 'Out-String%Y%']

const piped = (commands: readonly string[], filters: readonly string[]): string => String.raw`${oneOf(commands)}%D%(?: *\| *${oneOf(filters)})*`
const ONE = oneOf([piped([...TOOLS, ...GIT_FORMS, ...TEXT_READS], TEXT_FILTERS), piped(LISTINGS, COMMON_FILTERS), `${oneOf(SINGLES)}%D%`])

/** 받을 수 있는 명령들로만 된 줄의 원문, 펼치기 전 (전체가 맞아야 한다. 앞뒤 고정은 쓰는 쪽에서 붙인다) */
export const KNOWN_COMMAND_TEMPLATE = String.raw` *%C%(?:%J%%C%)*(?: *;)?[ \r\n]*`
export const KNOWN_COMMAND_PIECES: Pieces = [['%C%', ONE], ...piecesOf(true)]
export const KNOWN_COMMAND_BODY = expand(KNOWN_COMMAND_TEMPLATE, KNOWN_COMMAND_PIECES)
/** 어느 셸이 읽을지 모를 때 (agy) */
export const KNOWN_COMMAND_BODY_ANY_SHELL = expand(KNOWN_COMMAND_TEMPLATE, [['%C%', ONE], ...piecesOf(false)])

/** npx로 부른 도구의 이름(첫째 묶음). 프로젝트에 설치된 것만 묻지 않는다 */
export const NPX_TOOL_BODY = String.raw`(?:^|[ ;&|\r\n])(?:(?:npx|bunx)(?:\.(?:exe|cmd))?|pnpm(?:\.(?:exe|cmd))? +exec) +([A-Za-z0-9_-]+)`
/** 폴더를 옮기는 명령 (옮긴 뒤에는 npx가 다른 폴더의 도구를 찾는다) */
export const MOVES_BODY = String.raw`(?:^|[;&|\r\n]) *(?:cd|sl|Set-Location) `

const SECRET_EXTENSION = 'pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx|tfvars|env'
const SECRET_WORD = '(?:credential|secret|service[-_ ]?account|passw(?:or)?d|token)'
const DATA_EXTENSION = 'json|ya?ml|toml|ini|txt|conf|cfg|properties|xml|csv'
const SECRET_KEY_NAME = 'id_(?:rsa|dsa|ecdsa|ed25519)'
/** 이름에 비밀이 드러나는 파일 (이름 전체) */
export const SECRET_NAME_BODY = String.raw`\.env.*|.*\.(?:${SECRET_EXTENSION})|.*${SECRET_WORD}.*\.(?:${DATA_EXTENSION})|${SECRET_KEY_NAME}|(?:secret|credential)s?`
/** 이름만으로도 되돌리기 어렵거나 밖에 닿는 스크립트 파일 */
const RISKY_FILE =
  'deploy|publish|release|upload|migrat|seed|drop|destroy|reset|purge|wipe|delete|remove|install|rollback|teardown|nuke|truncate|flush|production|vercel|netlify|firebase|wrangler|node_modules|prod(?:$|[^u])|[ _-](?:rm|develop)(?:$|[^A-Za-z0-9])'
/** npm run 의 이름은 짧고 뜻이 넓어 더 많이 묻는다. env는 스크립트가 없어도 환경 변수(토큰)를 모두 보여 준다 */
const RISKY_NAME = `${RISKY_FILE}|push|submit|clean|send|sync|ship|eject|rimraf|[ :_-]rm(?:$|[^A-Za-z0-9])| env(?:$|[ ;|&\\r\\n])`
/** 모양은 맞지만 묻는 명령: 비밀 파일을 가리키는 것, 위험한 이름의 스크립트, 시험 도구의 init(새 파일을 만들며 덮어쓴다) */
export const SECRET_READ_BODY = String.raw`(?:\.(?:${SECRET_EXTENSION})(?:$|[^A-Za-z0-9])|${SECRET_WORD}[^"\x27/;|&\r\n]*\.(?:${DATA_EXTENSION})(?:$|[^A-Za-z0-9])|${SECRET_KEY_NAME}|(?:^|[ "\x27/:])(?:secret|credential)s?(?:$|[ "\x27/;|&\r\n])|(?:^|[ ;&|\r\n])(?:run|run-script) [^;|&\r\n]*(?:${RISKY_NAME})|(?:^|[ ;&|\r\n])(?:run|run-script)${' +'}(?:rm|env)(?:$|[^A-Za-z0-9:_-])|(?:^|[ ;&|\r\n])(?:node|python3?|py|tsx|ts-node)(?:\.exe)? [^;|&\r\n]*(?:${RISKY_FILE})|(?:vitest|mocha)[^;|&\r\n]*[ "\x27]init(?:$|[ "\x27;|&\r\n]))`

// ---------- 두 번째 안전망 ----------
// 위의 규칙에 실수가 있어도 모르는 프로그램이 실행되지 않게, 규칙을 지난 명령을 셸처럼 다시 잘라 본다.
// 따옴표 묶음과 출력 버리기를 지운 뒤, 이음 글자로 나눈 조각이 모두 아는 명령으로 시작하고, 셸이 특별하게 보는 글자가 남지 않아야 한다.

/** 따옴표 묶음 */
export const QUOTED_BODY = String.raw`"[^"]*"|\x27[^\x27]*\x27`
/** 출력을 합치거나 버리는 것 */
export const DISCARD_BODY = String.raw` [12]?> ?(?:&[12]|/dev/null|\$null)(?:$|[ ;|&\r\n])`
/** 따옴표 밖에 남으면 안 되는 글자 */
export const SHELL_CHARS_BODY = String.raw`[<>$\x60(){}"\x27]`
/** 조각의 첫 낱말로 올 수 있는 명령 */
export const HEADS_BODY = `^(?:${[
  'npm|npx|pnpm|yarn|bun|bunx|node|tsx|ts-node|python3?|py|pytest|mypy|flake8|black|isort|ruff|cargo|go|dotnet|mvnw?|gradlew?|make|java',
  'vitest|jest|mocha|playwright|tsc|vue-tsc|svelte-check|vite|next|nuxt|astro|electron-vite|eslint|oxlint|stylelint|prettier|biome|turbo|nx|git|gh',
  'cat|type|gc|head|tail|sed|wc|[ef]?grep|rg|sls|echo|ls|dir|gci|find|cd|sl|mkdir|which|where|gcm|sleep|pwd|date|true|sort|uniq|cut',
  'Get-(?:Content|ChildItem|Command|Location|Date)|Set-Location|Test-Path|Start-Sleep|Select-(?:String|Object)|Measure-Object|Out-String|Write-(?:Output|Host)'
].join('|')})(?:\\.(?:exe|cmd|bat))?(?:$| )`
