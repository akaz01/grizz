// Orchestrator의 요청을 사용자 대신 수락할지 정하는 규칙. (일꾼이 묻는 것에는 쓰지 않는다)
// ask: 매번 묻기 · auto: 되돌리기 어려운 일만 묻기 · all: 아무것도 묻지 않기
//
// auto의 명령은 두 겹으로 가린다. 둘 다 지나야 묻지 않는다.
//  1) KNOWN_COMMAND: 안전하다고 아는 명령(시험·빌드·읽기·git 상태와 커밋 등)만으로 된 줄인지. 모르는 명령은 묻는다.
//  2) RISKY_ARGUMENT: 아는 명령이라도 되돌리기 어렵게 만드는 인자(지우는 옵션, 올리는 스크립트 이름, 프로젝트 밖·비밀)가 없는지.
// 앱(JavaScript)과 터미널 지휘자의 hook(.NET), agy 권한 설정(Go)이 같은 정규식 원문을 쓰므로 셋이 똑같이 읽는 문법만 쓴다:
// ASCII만, 앞보기·뒤보기·되부르기 없음, 작은따옴표 없음(\x27).
// 대소문자를 가리지 않고 견주므로, 대소문자로 뜻이 갈리는 인자(git -C 와 -c)는 뒤따르는 모양으로 구분한다.
// 한계: 명령이 부르는 스크립트의 속(npm run ..., node a.js 등)은 볼 수 없다.

export const AUTO_ACCEPT_MODES = ['ask', 'auto', 'all'] as const
export type AutoAcceptMode = (typeof AUTO_ACCEPT_MODES)[number]

export const isAutoAcceptMode = (value: unknown): value is AutoAcceptMode => AUTO_ACCEPT_MODES.includes(value as AutoAcceptMode)

/** 이보다 긴 명령은 사람이 본다 */
export const MAX_AUTO_COMMAND_LENGTH = 4000

// ---------- 1) 안전하다고 아는 명령 ----------

/** 따옴표 밖의 글자: 명령을 잇거나 바꾸는 글자(; & | < > ( ) { } $ ` % ^)와 따옴표·줄바꿈은 뺀다 */
const PLAIN = String.raw`[^;&|<>(){}$\x60%^"\x27\r\n]`
/** 인자들: 보통 글자, 큰따옴표 묶음(안에서도 $ ` % 는 뺀다), 작은따옴표 묶음 */
const ARGS = String.raw`(?:${PLAIN}|"[^"$\x60%\r\n]*"|\x27[^\x27\r\n]*\x27)*`
/** 출력을 합치거나 버리는 것만 (파일로 보내면 있던 내용을 덮어쓸 수 있어 묻는다) */
const DISCARD = String.raw`>(?:&[12]|[ ]*(?:/dev/null|\$null|NUL))`
const TAIL = `(?:${ARGS}${DISCARD})*${ARGS}`
/** 도구와 하위 명령 (npm.cmd 처럼 Windows 확장자가 붙어도 같은 도구다) */
const tool = (name: string, actions: string): string => String.raw`(?:${name})(?:\.(?:exe|cmd))?[ ]+(?:${actions})`

/** git -C <프로젝트 안의 폴더> */
const GIT = String.raw`git(?:\.exe)?(?:[ ]+-C[ ]+[A-Za-z0-9_./\x5C-]+)?[ ]+`

/** 명령의 앞부분. 뒤에는 인자가 오거나 끝난다. */
const KNOWN_HEADS: readonly string[] = [
  // 시험·빌드·검사
  tool('npm|pnpm|yarn|bun', 'test|t|start|(?:run|run-script)[ ]+[A-Za-z0-9_:.-]+|build|lint|typecheck|ls|list|outdated|view|why|-v|--version'),
  tool('npx|bunx|pnpm[ ]+exec', 'vitest|jest|mocha|ava|playwright|cypress|tsc|vue-tsc|svelte-check|tsx|ts-node|eslint|oxlint|stylelint|biome|prettier|vite|next|nuxt|astro|turbo|nx|electron-vite'),
  tool('cargo', 'build|test|check|clippy|fmt|run|bench|doc|tree|metadata|--version'),
  tool('go', 'build|test|vet|fmt|list|version'),
  tool('dotnet', 'build|test|run|format|--version|--info'),
  tool('mvn|mvnw|gradle|gradlew', 'test|build|check|compile|verify|package|assemble|-v|--version'),
  tool('make', 'all|build|test|check|lint'),
  tool('python[0-9.]*|py', String.raw`-m[ ]+(?:pytest|unittest|mypy|ruff|black|flake8|isort|compileall)|--version|-V|[A-Za-z0-9_./\x5C-]+\.py`),
  tool('node', String.raw`--test|--check|--version|-v|[A-Za-z0-9_./\x5C]+\.(?:js|mjs|cjs|ts|mts)`),
  'pytest|ruff|mypy|black|flake8|isort|tox|tsc|eslint|prettier|vitest|jest',
  // git과 GitHub: 보기와, 되돌릴 수 있는 커밋
  `${GIT}(?:status|diff|log|show|add|commit|rev-parse|ls-files|blame|shortlog|describe|grep|cat-file)`,
  tool('gh', '(?:pr|issue|run|repo|release)[ ]+(?:view|list|status|diff|checks)'),
  // 읽기와 살펴보기
  'ls|dir|cat|type|head|tail|wc|grep|egrep|rg|findstr|find|tree|pwd|cd|echo|printf|which|where|date|sort|cut|diff|cmp|file|stat|du|basename|dirname|jq|sleep|true|mkdir|md|touch',
  'gci|gc|gl|sl|sls|Get-(?:ChildItem|Content|Item|ItemProperty|Location|Command|Date|FileHash)|Set-Location|Select-String|(?:Test|Resolve|Split|Join)-Path',
  'Write-(?:Output|Host)|(?:Sort|Measure|Select|Compare)-Object|Format-(?:Table|List)|Out-String|ConvertFrom-Json|ConvertTo-Json|Start-Sleep'
]
/** 인자를 더 붙이면 지우거나 바꿀 수 있어, 이 모양 그대로만 */
const KNOWN_WHOLE: readonly string[] = [`${GIT}branch(?:[ ]+(?:--show-current|--list|-a|-r|-v|-vv|--all))*[ ]*`]

const KNOWN_ONE = String.raw`(?:(?:${KNOWN_HEADS.join('|')})(?:[ \t]${TAIL})?|${KNOWN_WHOLE.join('|')})`
/**
 * 명령을 잇는 글자: ; && || | 줄바꿈. 앞의 빈칸은 여기 넣지 않는다: 그 빈칸은 앞 명령의 인자 자리(TAIL)가 이미 받는다.
 * (두 곳이 다 받으면 이음마다 나누는 길이 둘이 되어, 맞지 않는 긴 줄에서 끝없이 되짚는다)
 */
const JOIN = String.raw`(?:;|&&|\|\|?|\r?\n)[ \t\r\n]*`
/** 안전하다고 아는 명령들만으로 된 줄 (전체가 맞아야 한다. 앞뒤 고정은 쓰는 쪽에서 붙인다) */
export const KNOWN_COMMAND_BODY = String.raw`[ \t]*${KNOWN_ONE}(?:${JOIN}${KNOWN_ONE})*(?:[;\r\n][ \t\r\n]*)?`

const KNOWN_COMMAND = new RegExp(`^(?:${KNOWN_COMMAND_BODY})$`, 'i')

// ---------- 2) 되돌리기 어렵게 만드는 인자 ----------

/** 낱말의 앞뒤 (영문·숫자·_ - 가 이어지지 않는 곳) */
const BEFORE = String.raw`(?:^|[^A-Za-z0-9_-])`
const AFTER = String.raw`(?:$|[^A-Za-z0-9_-])`
/** 명령이 시작하는 자리: 맨 앞, 명령을 잇는 글자 뒤, cmd /c 뒤 */
const START = String.raw`(?:^|[;&|({\r\n]|/c[ ])[ \t]*["\x27]?`
/** 같은 명령 안에서 뒤따르는 글 */
const SAME = String.raw`[^;|&\r\n]*`

const anywhere = (words: readonly string[]): string => `${BEFORE}(?:${words.join('|')})${AFTER}`
const atStart = (words: readonly string[]): string => `${START}(?:${words.join('|')})${AFTER}`
/** 그 도구의 이 하위 명령·인자만 (예: git push, git -C sub push) */
const withAction = (tool: string, actions: readonly string[]): string => `${BEFORE}${tool}[ ](?:${SAME}[ ])?(?:${actions.join('|')})${AFTER}`

/** 이름만으로도 되돌리기 어려운 스크립트 (npm run deploy, npx nx release 등) */
const RISKY_SCRIPT = '(?:deploy|publish|release|upload|push|submit|migrat|drop|destroy|reset|clean|purge|wipe|delete|remove|install)'
const ARGUMENTS: readonly string[] = [
  // 읽는 명령이지만 이 인자가 붙으면 지우거나, 다른 프로그램을 돌리거나, 파일을 덮어쓴다
  `[ ]--?(?:delete|exec|execdir|ok|okdir|fprint|fprintf|fprint0|fls|pre|output|ext-diff|textconv|filters|open-files-in-pager|toolexec|vettool|amend|eval|print)${AFTER}`,
  `${BEFORE}(?:sort|tree)[ ]${SAME}-o`,
  `${BEFORE}git[ ]${SAME}grep[ ]${SAME}-O[a-z]`,
  `${BEFORE}(?:tsx|ts-node)[ ](?:${SAME}[ ])?-(?:e|p|pe)${AFTER}`,
  `${BEFORE}(?:run|run-script|make)[ ]+[a-z0-9_:.-]*${RISKY_SCRIPT}`,
  `${BEFORE}(?:npx|bunx|exec)[ ]${SAME}[ ][a-z0-9_:.-]*${RISKY_SCRIPT}`
]

/** 프로젝트 밖이나, 비밀·도구 설정이 든 곳 */
const PLACES: readonly string[] = [
  String.raw`(?:^|[^.])\.\.(?:[/\x5C "\x27;&|]|$)|~|\$HOME|\$PROFILE|\$env:|%[a-z]+%`,
  // 전체 경로(드라이브, Git Bash의 /c/, 네트워크 폴더). 프로젝트 자신의 경로는 앱이 먼저 떼어 낸다
  String.raw`(?:^|[^a-z0-9])[a-z]:(?:[/\x5C]|[ ]|$)|(?:^|[ "\x27=])(?:/[a-z]/|/(?:home|root|usr|var|tmp|mnt|opt|Users)(?:/|$|[ ])|\x5C\x5C|//)`,
  String.raw`\.(?:git|ssh|aws|claude|codex|gemini|agents|agent|husky|githooks|vscode|npmrc|netrc|env|mcp\.json|pem|key)(?:$|[^A-Za-z0-9])|id_rsa|id_ed25519`,
  String.raw`\.multiterm[/\x5C]+mailbox|AppData|Program[ ]Files|System32|C:[/\x5C]+Windows|/etc/`,
  String.raw`>[ \t]*["\x27]?(?:[a-z]:|/[a-z]/)`
]

/** 아는 명령을 되돌리기 어렵게 만드는 인자가 하나라도 있으면 맞는 정규식의 원문 (대소문자 구분 없이 쓴다) */
export const RISKY_ARGUMENT_BODY = `(?:${[...ARGUMENTS, ...PLACES].join('|')})`

const RISKY_ARGUMENT = new RegExp(RISKY_ARGUMENT_BODY, 'i')

// ---------- agy만: 사용자가 전에 agy에 넓게 허락해 둔 명령도 다시 묻게 하는 목록 ----------
// (모르는 명령은 agy가 스스로 묻지만, 전에 "늘 허락"해 둔 것은 여기에 적힌 말이 있어야 다시 묻는다)

/** 지우기·옮기기·덮어쓰기 */
const DELETES: readonly string[] = [
  anywhere(['rm', 'rmdir', 'rd', 'del', 'erase', 'unlink', 'shred', 'rimraf', 'truncate', 'mv', 'ri', 'mi', 'Remove-[a-z]+', 'Clear-[a-z]+', 'Move-Item[a-z]*', 'Rename-Item[a-z]*', 'mkfs[.a-z0-9]*', 'diskpart']),
  anywhere(['rmSync', 'rmdirSync', 'unlinkSync', 'rmtree', 'robocopy']),
  String.raw`(?:os|fs|fsPromises|shutil|promises)\.(?:rm|remove|removedirs|unlink|rmdir|move|rename)`,
  String.raw`(?:::|\.)(?:Delete|Move|WriteAll[a-z]*)[ ]*\(`,
  atStart(['format', 'move', 'ren', 'rename', 'dd', 'start', 'net', 'sc', 'at', 'reg', 'kill', 'source'])
]

/** git과 GitHub: 되돌리기 어렵거나 밖으로 내보내는 것 */
const GIT_CHANGES: readonly string[] = [
  withAction(String.raw`git(?:\.exe)?`, [
    ...['push', 'clean', 'reset', 'checkout', 'restore', 'switch', 'merge', 'rebase', 'rm', 'mv', 'stash', 'cherry-pick', 'revert', 'pull', 'am', 'apply', 'config'],
    ...['remote', 'submodule', 'filter-branch', 'filter-repo', 'update-ref', 'reflog', 'gc', 'prune', 'worktree', '--amend', '-d', '--delete', '--force', '-f']
  ]),
  // git -c 이름=값: 그 실행에만 다른 프로그램을 부르게 만들 수 있다
  String.raw`${BEFORE}git(?:\.exe)?[ ](?:${SAME}[ ])?-c[ ]+["\x27]?[a-z0-9.]+=`,
  withAction('gh', [
    ...['create', 'merge', 'delete', 'close', 'reopen', 'edit', 'comment', 'review', 'api', 'run', 'rerun', 'cancel', 'sync', 'set', 'fork', 'transfer', 'archive'],
    ...['rename', 'enable', 'disable', 'login', 'logout', 'token', 'secret', 'workflow', 'extension', 'alias', 'ready', 'lock']
  ])
]

/** 인터넷에 올리기·받기, 다른 컴퓨터, 클라우드, 데이터베이스 */
const REMOTE: readonly string[] = [
  anywhere(['publish', 'deploy', 'release', 'upload', 'unpublish', 'push']),
  anywhere(['curl', 'wget', 'iwr', 'irm', 'Invoke-WebRequest', 'Invoke-RestMethod', 'Start-BitsTransfer', 'certutil', 'bitsadmin', 'WebClient', 'HttpClient', 'Send-MailMessage']),
  anywhere(['ssh', 'scp', 'sftp', 'ftp', 'rsync', 'nc', 'ncat', 'telnet']),
  anywhere(['vercel', 'netlify', 'wrangler', 'firebase', 'firebase-tools', 'supabase', 'heroku', 'flyctl', 'railway', 'aws', 'az', 'gcloud', 'gsutil']),
  anywhere(['kubectl', 'helm', 'terraform', 'pulumi', 'ansible[a-z-]*', 'docker', 'podman']),
  anywhere(['psql', 'mysql', 'mysqldump', 'sqlcmd', 'mongosh', 'mongo', 'redis-cli', 'sqlite3', 'migrate', 'migration', 'migrations', 'drop']),
  withAction('prisma', ['db', 'migrate'])
]

/** 프로그램·패키지 설치와 바꾸기 */
const INSTALLS: readonly string[] = [
  anywhere(['install', 'uninstall', 'reinstall', 'Install-[a-z]+', 'Uninstall-[a-z]+', 'Add-AppxPackage', 'winget', 'choco', 'scoop', 'msiexec', 'apt', 'apt-get', 'brew', 'dlx']),
  withAction('(?:npm|pnpm|yarn|bun|uv|cargo|poetry|dotnet|go|pip[0-9.]*|gem)', [
    ...['i', 'ci', 'add', 'update', 'upgrade', 'up', 'remove', 'link', 'sync', 'get', 'login', 'logout', 'token', 'config', 'version', 'create', 'init']
  ]),
  // 묻지 않고 받아 실행하기. (npx tsc -p 처럼 뒤에 오는 것은 그 도구의 인자다)
  `${BEFORE}(?:npx|bunx|uvx)[ ]+(?:-y|--yes|-p|--package)${AFTER}`
]

/** 컴퓨터 설정과 다른 프로그램 끄고 켜기 */
const SYSTEM: readonly string[] = [
  anywhere(['shutdown', 'Restart-[a-z]+', 'Stop-[a-z]+', 'taskkill', 'pkill', 'killall', 'spps', 'Start-Process', 'saps', 'Start-Job', 'crontab', 'schtasks', 'systemctl']),
  anywhere(['sudo', 'su', 'runas', 'netsh', 'icacls', 'takeown', 'attrib', 'chmod', 'chown', 'setx', 'bcdedit', 'regedit', 'mklink', 'subst']),
  anywhere(['regsvr32', 'rundll32', 'mshta', 'wscript', 'cscript', 'wmic', 'New-Service', 'Set-Service', 'Register-[a-z]+', 'Unregister-[a-z]+']),
  anywhere(['Set-ExecutionPolicy', 'Set-ItemProperty', 'New-ItemProperty', 'Set-Acl', 'Set-Alias', 'New-Alias', 'sal', 'nal', 'New-PSDrive']),
  'HK(?:LM|CU|CR|EY_)'
]

/** 속을 알 수 없는 명령: 글을 명령으로 바꿔 실행하거나, 낱말을 쪼개 숨긴 것 */
const HIDDEN: readonly string[] = [
  anywhere(['iex', 'Invoke-Expression', 'icm', 'Invoke-Command', 'Invoke-Item', 'eval', 'xargs', 'FromBase64String', 'base64', 'Add-Type', 'DownloadString', 'DownloadFile']),
  anywhere(['ScriptBlock', 'child_process', 'subprocess', 'execSync', 'spawnSync']),
  '[ ]-e(?:c|nc[a-z]*)[ ]',
  String.raw`\|[ \t]*(?:sh|bash|zsh|cmd|powershell|pwsh|node|python[0-9.]*)${AFTER}`,
  String.raw`&[ \t]*[($]|(?:^|[;&|({\r\n])[ \t]*\$`,
  String.raw`\x60[a-z]|\^[a-z]|[a-z](?:""|\x27\x27)[a-z]`
]

/** 되돌리기 어려운 말이 하나라도 든 명령이면 맞는 정규식의 원문 */
export const RISKY_COMMAND_BODY = `(?:${[...DELETES, ...GIT_CHANGES, ...REMOTE, ...INSTALLS, ...SYSTEM, ...HIDDEN, ...ARGUMENTS, ...PLACES].join('|')})`

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)

/** 프로젝트 폴더의 전체 경로를 "."으로 바꾼다. (AI는 프로젝트 안의 파일도 전체 경로로 자주 적는다) */
function withoutProjectPath(command: string, projectPath: string): string {
  const parts = projectPath.replace(/[\\/]+$/, '').split(/[\\/]+/)
  // 드라이브만 있는 경로(C:\)는 떼지 않는다: 컴퓨터 전체가 프로젝트가 된다
  if (parts.length < 2) return command
  const pattern = parts.map(escapeRegExp).join(String.raw`[\\/]+`)
  return command.replace(new RegExp(String.raw`(^|[\s"'=])${pattern}(?=$|[\s"';&|]|[\\/])`, 'gi'), '$1.')
}

/** 묻지 않고 실행해도 되는 명령인지: 안전하다고 아는 명령만으로 되어 있고, 되돌리기 어렵게 만드는 인자가 하나도 없다. */
export function isPlainCommand(command: unknown, projectPath?: string): boolean {
  if (typeof command !== 'string' || !command.trim() || command.length > MAX_AUTO_COMMAND_LENGTH) return false
  const text = projectPath ? withoutProjectPath(command, projectPath) : command
  return KNOWN_COMMAND.test(text) && !RISKY_ARGUMENT.test(text)
}

/** 고치면 다른 프로그램이 저절로 돌거나 AI의 허락 설정이 바뀌는 곳, 비밀이 든 곳: 자동 수락에서도 늘 묻는다 */
export const GUARDED_NAME = /^(\.git|\.claude|\.codex|\.gemini|[._]agents?|\.ssh|\.aws|\.husky|\.githooks|\.vscode|\.mcp\.json|\.npmrc|\.yarnrc.*|\.netrc|\.env.*|.*\.(pem|key)|.*(credential|secret|service[-_ ]?account).*\.json|id_rsa|id_ed25519)$/i
