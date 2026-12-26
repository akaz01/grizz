// Orchestrator의 요청을 사용자 대신 수락할지 정하는 규칙. (일꾼이 묻는 것에는 쓰지 않는다)
// ask: 매번 묻기 · auto: 안전하다고 아는 것만 바로 하고 나머지는 묻기 · all: 아무것도 묻지 않기
//
// auto의 명령: plainCommand.ts에 적힌 모양과 딱 맞고(KNOWN_COMMAND_BODY), 비밀을 읽지 않을 때만(SECRET_READ_BODY) 묻지 않는다.
import { isRiskyInZsh } from './zshCommand'
import {
  DISCARD_BODY,
  HEADS_BODY,
  KNOWN_COMMAND_BODY,
  MOVES_BODY,
  NPX_TOOL_BODY,
  QUOTED_BODY,
  SECRET_NAME_BODY,
  SECRET_READ_BODY,
  SHELL_CHARS_BODY
} from './plainCommand'
import type { ShellKind } from './ipc'

export const AUTO_ACCEPT_MODES = ['ask', 'auto', 'all'] as const
export type AutoAcceptMode = (typeof AUTO_ACCEPT_MODES)[number]

export const isAutoAcceptMode = (value: unknown): value is AutoAcceptMode => AUTO_ACCEPT_MODES.includes(value as AutoAcceptMode)

/** 이보다 긴 명령은 사람이 본다 */
export const MAX_AUTO_COMMAND_LENGTH = 1000

// ---------- agy만: 사용자가 전에 agy에 넓게 허락해 둔 명령도 다시 묻게 하는 목록 ----------
// (모르는 명령은 agy가 스스로 묻지만, 전에 "늘 허락"해 둔 것은 여기에 적힌 말이 있어야 다시 묻는다)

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
  String.raw`(?:^|[^.])\.\.(?:[/\x5C "\x27;&|]|$)|~|\$HOME|\$PROFILE|\$env:|%[a-z0-9_]+%`,
  // 전체 경로(드라이브, Git Bash의 /c/, 네트워크 폴더). 프로젝트 자신의 경로는 앱이 먼저 떼어 낸다
  String.raw`(?:^|[^a-z0-9])[a-z]:(?:[/\x5C]|[ ]|$)|(?:^|[ "\x27=])(?:/[a-z]/|/(?:home|root|usr|var|tmp|mnt|opt|Users)(?:/|$|[ ])|\x5C\x5C|//)`,
  String.raw`\.(?:git|ssh|aws|claude|codex|gemini|agents|agent|husky|githooks|vscode|npmrc|netrc|env|mcp\.json|pem|key)(?:$|[^A-Za-z0-9])|id_rsa|id_ed25519`,
  String.raw`\.multiterm[/\x5C]+mailbox|AppData|Program[ ]Files|System32|C:[/\x5C]+Windows|/etc/`,
  String.raw`>[ \t]*["\x27]?(?:[a-z]:|/[a-z]/)`
]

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

/** 맥: 적은 글자가 프로젝트 경로와 똑같을 때만 (대소문자를 구분하는 디스크도 있다) */
function withoutMacProjectPath(command: string, projectPath: string): string {
  const path = projectPath.normalize('NFC').replace(/\/+$/, '')
  // 맨 위 폴더 바로 아래(/Users 등)는 떼지 않는다: 컴퓨터의 거의 전체가 프로젝트가 된다
  // 셸이 큰따옴표 안에서도 바꾸는 글자가 든 경로는 적힌 그대로가 아니다
  if (path.split('/').length < 3 || /[$`"\\!]/.test(path)) return command
  const replaceAfter = (text: string, before: string): string => text.replace(new RegExp(String.raw`(${before})${escapeRegExp(path)}(?=$|[\s"';&|/])`, 'g'), '$1.')
  const quoted = replaceAfter(command, `["']`)
  return /^[\w./가-힣-]+$/.test(path) ? replaceAfter(quoted, String.raw`^|\s`) : quoted
}

/**
 * 프로젝트 폴더의 전체 경로를 "."으로 바꾼다. (AI는 프로젝트 안의 파일도 전체 경로로 자주 적는다)
 * 경로에 빈칸이나 & 같은 글자가 있으면 따옴표 안에 적힌 것만: 따옴표가 없으면 셸은 그 글자에서 끊어 읽는다.
 */
function withoutProjectPath(command: string, projectPath: string, shell: ShellKind): string {
  if (shell === 'zsh') return withoutMacProjectPath(command, projectPath)
  const parts = projectPath.replace(/[\\/]+$/, '').split(/[\\/]+/)
  // 드라이브만 있는 경로(C:\)는 떼지 않는다: 컴퓨터 전체가 프로젝트가 된다
  if (parts.length < 2) return command
  const names = parts.slice(1).map(escapeRegExp)
  // Git Bash는 C:/work 를 /c/work 로도 적는다
  const drive = shell === 'gitbash' && /^[a-z]:$/i.test(parts[0]) ? `(?:${parts[0]}|/${parts[0][0]})` : escapeRegExp(parts[0])
  const replaceAfter = (text: string, before: string, slash: string): string =>
    text.replace(new RegExp(String.raw`(${before})${drive}${slash}+${names.join(`${slash}+`)}(?=$|[\s"';&|]|[\\/])`, 'gi'), '$1.')
  const quoted = replaceAfter(command, `["']`, String.raw`[\\/]`)
  if (!/^[\w.:\\/가-힣-]+$/.test(projectPath)) return quoted
  // Git Bash는 따옴표 밖의 역슬래시를 지운다: C:\work\shop/a.js 는 C:workshop/a.js 가 되므로 프로젝트 경로로 보지 않는다
  return replaceAfter(quoted, String.raw`^|\s`, shell === 'gitbash' ? '/' : String.raw`[\\/]`)
}

const KNOWN_COMMAND = new RegExp(`^(?:${KNOWN_COMMAND_BODY})$`, 'i')
const SECRET_READ = new RegExp(SECRET_READ_BODY, 'i')
/** 따옴표 바로 앞의 역슬래시: 셸과 프로그램이 따옴표의 끝을 서로 다르게 읽는다 */
const ESCAPED_QUOTE = /\\["']/

const HEADS = new RegExp(HEADS_BODY, 'i')
const SHELL_CHARS = new RegExp(SHELL_CHARS_BODY)

/** 두 번째 안전망: 셸처럼 잘라 본 조각이 모두 아는 명령으로 시작하는지 (plainCommand.ts 끝의 설명) */
export function startsWithKnownTools(command: string): boolean {
  // 버리기가 잇달아 올 수 있어(> /dev/null 2>&1) 두 번 지운다. 뒤의 글자는 다음 조각의 것이라 남긴다
  const discard = (text: string): string => text.replace(new RegExp(DISCARD_BODY, 'gi'), (found) => ` ${/[ ;|&\r\n]$/.exec(found)?.[0] ?? ''}`)
  const bare = discard(discard(command.replace(new RegExp(QUOTED_BODY, 'g'), 'Q')))
  if (SHELL_CHARS.test(bare)) return false
  // 앞의 ./ 는 gradlew·mvnw만 쓴다
  const parts = bare.split(/[;|&\r\n]+/).map((part) => part.trim().replace(/^\.\//, ''))
  return parts.every((part) => part === '' || HEADS.test(part))
}

/**
 * PowerShell에서만 다르게 읽히는 것: 작은따옴표 안의 큰따옴표(프로그램에 넘길 때 인자가 쪼개진다),
 * `|` 뒤의 cat(Get-Content라 앞의 글을 파일 이름으로 받을 수 있다)
 */
const UNSAFE_IN_POWERSHELL_BODY = String.raw`\x27[^\x27"]*"[^\x27]*\x27|\| *cat(?:$|[^A-Za-z0-9_-])`
const UNSAFE_IN_POWERSHELL = new RegExp(UNSAFE_IN_POWERSHELL_BODY, 'i')

/**
 * PowerShell의 이름과 줄임 이름: 맥에는 그런 프로그램이 없고, 널리 쓰는 zsh 꾸러미(oh-my-zsh)가 다른 뜻으로 쓴다.
 * (gcm = git checkout main, gc = git commit, sl = 다른 프로그램)
 */
const UNKNOWN_IN_ZSH = /(?:^|[;&|\r\n]) *(?:gc|gcm|gci|gl|sl|sls|dir|(?:get|set|test|start|select|measure|out|write)-[a-z]+)(?:$|[^A-Za-z0-9_-])/i
/** 대소문자를 바꿔 쓴 /DEV/NULL 은 버리는 곳이 아니라 파일이다 */
const OTHER_NULL = /\/dev\/null/i

/**
 * 묻지 않고 실행해도 되는 명령인지. 셸마다 다르게 읽는 것:
 * cmd는 따옴표·이음 글자를 읽는 법이 달라 늘 묻는다. zsh는 Bash와 같게 보되, 맥에 없는 이름은 묻는다(UNKNOWN_IN_ZSH).
 * 역슬래시는 PowerShell에서는 경로 구분이라 /로 보고 견주고, Bash에서는 뒤 글자를 숨길 수 있어 그대로 둔다(따옴표 밖이면 묻게 된다).
 * 출력을 버리는 곳은 그 셸의 것만(/dev/null, $null): 다른 셸에서는 진짜 파일이나 빈 이름이 된다.
 * npx로 부르는 도구가 설치되어 있는지는 따로 본다(npxToolsOf).
 */
export function isPlainCommand(command: unknown, projectPath?: string, shell: ShellKind = 'gitbash'): boolean {
  if (typeof command !== 'string' || !command.trim() || command.length > MAX_AUTO_COMMAND_LENGTH) return false
  if (shell === 'cmd' || ESCAPED_QUOTE.test(command) || (shell === 'powershell' && UNSAFE_IN_POWERSHELL.test(command))) return false
  if (shell === 'zsh' && (isRiskyInZsh(command) || UNKNOWN_IN_ZSH.test(command) || OTHER_NULL.test(command.replaceAll('/dev/null', '')))) return false
  const local = projectPath ? withoutProjectPath(command, projectPath, shell) : command
  const text = shell === 'powershell' ? local.replaceAll('\\', '/') : local
  if (text.toLowerCase().includes(shell === 'powershell' ? '/dev/null' : '$null')) return false
  return KNOWN_COMMAND.test(text) && !SECRET_READ.test(text) && startsWithKnownTools(text)
}

/** 명령이 npx로 부르는 도구들. 폴더를 옮긴 뒤라 어느 폴더의 도구인지 알 수 없으면 null */
export function npxToolsOf(command: string): string[] | null {
  const tools = [...command.matchAll(new RegExp(NPX_TOOL_BODY, 'gi'))].map((match) => match[1]).filter((name) => !name.startsWith('-'))
  return tools.length > 0 && new RegExp(MOVES_BODY, 'i').test(command) ? null : tools
}

/** 고치면 다른 프로그램이 저절로 돌거나 AI의 허락 설정이 바뀌는 곳 */
const SETTINGS_NAME_BODY = String.raw`\.git|\.claude|\.codex|\.gemini|[._]agents?|\.ssh|\.aws|\.husky|\.githooks|\.vscode|\.cursor|\.mcp\.json|\.npmrc|\.yarnrc.*|\.pnpmfile\.cjs|\.netrc`
export const SETTINGS_NAME = new RegExp(`^(?:${SETTINGS_NAME_BODY})$`, 'i')
/** 위의 곳과 비밀이 든 곳: 자동 수락에서도 늘 묻는다 */
export const GUARDED_NAME = new RegExp(`^(?:${SETTINGS_NAME_BODY}|${SECRET_NAME_BODY})$`, 'i')

/**
 * 고치면 AI의 지시나 저절로 도는 명령이 바뀌는 파일: 읽기는 되지만 고칠 때는 자동 수락에서도 묻는다.
 * HEAD(파일 이름일 때만. Head라는 폴더는 흔하다): 보통 폴더를 git 저장소로 보이게 만들어, git status만 해도 설정에 적힌 명령이 돌게 할 수 있다
 */
const GUARDED_EDIT_NAME =
  /^((claude|agents|gemini)(\..+)?\.md|\.cursorrules|\.windsurfrules|lefthook\.ya?ml|\.pre-commit-config\.yaml|node_modules)$/i
export const isGuardedEdit = (parts: readonly string[]): boolean => parts.some((part) => GUARDED_EDIT_NAME.test(part)) || /^head$/i.test(parts.at(-1) ?? '')
