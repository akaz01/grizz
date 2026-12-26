// 보조 터미널(지휘자가 화면을 계속 봐야 하는 명령을 돌리려고 여는 앱 안의 터미널 탭)의 순수 규칙.
// 이름·명령·이유·실행 폴더 검사, 한도, 중복. (거절 뒤 되묻기는 confirmDenials.ts) 실제로 탭을 열고 닫는 일은 helperTerminals.ts가 한다.
import { realpath, stat } from 'node:fs/promises'
import type { Result, ShellKind } from '../../shared/ipc'
import { cleanCommand } from '../pty/commandRule'
import { hostPath } from '../hostPath'

/** 한 지휘에서 동시에 열어 둘 수 있는 보조 터미널 수 */
export const MAX_HELPERS_PER_RUN = 3
export const MAX_HELPER_WHY = 200
/** 보조 터미널 번호의 머리 글자 (X1, X2, ...) */
export const HELPER_TERM_PREFIX = 'X'

const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,15}$/
/**
 * 명령에 쓸 수 있는 글자(허용 목록): 인쇄 가능한 ASCII(0x20-0x7E)와 한글 음절(U+AC00-U+D7A3)만.
 * 그 밖의 글자는 보이는 모양과 다르게 읽히거나(보이지 않는 글자, 방향 바꾸는 글자, 전각 기호 등) 셸이 다르게 해석할 수 있다.
 */
const COMMAND_CHARS = /^[\x20-\x7E\uAC00-\uD7A3]*$/
/**
 * 보이지 않거나 보이는 모양과 다르게 읽힐 수 있는 글자 (실행 폴더 경로 검사·이유 글 정리에 쓴다):
 * 제어·서식·대리·사용자 정의·미할당 글자, 줄·문단 구분, ASCII 공백이 아닌 공백, 변형 선택자, 태그 글자,
 * 한글 채움 글자, 결합 문자 연결자, 몽골 모음 구분자·변형 선택자, 소프트 하이픈, 점자 빈칸, 크메르 모음 숨김,
 * 결합 문자, 오른쪽에서 왼쪽으로 쓰는 글자(히브리·아랍·시리아·타나·응코), 전각 기호. (한글 등 보통 글자는 괜찮다)
 */
const HIDDEN_SOURCE =
  '[\\u2800\\u17B4\\u17B5\\u180B-\\u180D\\u180F\\uFF01-\\uFF5E\\p{M}\\p{Script=Hebrew}\\p{Script=Arabic}\\p{Script=Syriac}\\p{Script=Thaana}\\p{Script=Nko}\\p{Cc}\\p{Cf}\\p{Cs}\\p{Co}\\p{Cn}\\p{Zl}\\p{Zp}\\u00AD\\u034F\\u115F\\u1160\\u180E\\u3164\\uFFA0\\uFE00-\\uFE0F\\u{E0000}-\\u{E007F}\\u{E0100}-\\u{E01EF}]|(?! )\\p{Zs}'
const HIDDEN_CHARS = new RegExp(HIDDEN_SOURCE, 'u')
const HIDDEN_CHARS_ALL = new RegExp(HIDDEN_SOURCE, 'gu')
/** 굽은 따옴표·긴 줄표: PowerShell은 이것들을 보통 따옴표·하이픈처럼 읽어서, 보이는 것과 다르게 실행될 수 있다. */
const TYPOGRAPHIC_CHARS = /[\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u201F\u2013\u2014\u2015]/
const LONG_SPACES = / {4,}/

/**
 * 콘솔에서 떨어져 나가는 실행: 탭을 닫아도 남을 수 있다.
 * 실수를 막기 위한 것이지 보안 경계가 아니다. (스크립트 안에서 따로 띄우는 것까지는 알 수 없다: 사용자 확인이 경계다)
 * `start`·`saps`는 따옴표 밖의 명령 자리(맨 앞, ; & | ( { ` 뒤)에 올 때만 막는다. (`npm start`, `echo "start now"` 는 괜찮다)
 */
const START_AT_COMMAND = /(^|[;&|({`]\s*)(start|saps)(?=\s|$)/i
const DETACHED_ANYWHERE = [
  /\bcmd(\.exe)?\s+\/[ck]\s+["']?\s*start(?=\s|$|["'])/i,
  /\bstart-process\b/i,
  /diagnostics\.process\]?\s*::\s*start\b/i
]
/** Git Bash: 뒤에 붙인 & (백그라운드)와 nohup·setsid·disown */
const BASH_DETACHED = [/(^|[^&>|])&(?![&>])/, /\b(nohup|setsid|disown)\b/]

export type HelperState = 'running' | 'exited'

/** 지휘 담당이 기억하는 보조 터미널 하나 (메모리에만 둔다) */
export interface HelperRecord {
  term: string
  name: string
  tabId: string
  title: string
  command: string
  cwd: string
  /** 사용자가 확인할 때 정한 셸 (같은 명령으로 다시 켤 때도 이 셸) */
  shell: ShellKind
  state: HelperState
}

export function checkHelperName(raw: string): Result<string> {
  const name = raw.trim()
  if (!NAME_PATTERN.test(name)) {
    return { ok: false, error: '--name must start with a letter and use 1-16 letters, digits, _ or - (example: dev)' }
  }
  return { ok: true, data: name }
}

export function helperTitle(term: string, name: string): string {
  return `${term} ${name}`
}

/** 파일 맨 앞의 BOM (Windows PowerShell의 Set-Content -Encoding utf8 이 붙인다) */
export function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text
}

export function hasHiddenChars(text: string): boolean {
  return HIDDEN_CHARS.test(text)
}

/** 따옴표 안의 글은 지운다. (명령 자리의 낱말만 보려고) */
function withoutQuoted(text: string): string {
  return text.replace(/'[^']*'|"[^"]*"/g, ' ')
}

function isDetached(command: string, shell: ShellKind): boolean {
  const unquoted = withoutQuoted(command)
  if (START_AT_COMMAND.test(unquoted) || DETACHED_ANYWHERE.some((pattern) => pattern.test(command))) return true
  return (shell === 'gitbash' || shell === 'zsh') && BASH_DETACHED.some((pattern) => pattern.test(unquoted))
}

/**
 * 한 줄·500자·제어 문자 금지(셸 규칙과 같음), `-`로 시작 금지, 허용 글자(ASCII·한글)만, 굽은 따옴표·긴 줄표 금지,
 * 공백 4칸 이상 연속 금지(긴 공백 뒤에 숨긴 글을 막대에서 놓치지 않게), 떨어져 나가는 실행 금지.
 */
export function checkHelperCommand(raw: string, shell: ShellKind = 'powershell'): Result<string> {
  const command = cleanCommand(raw)
  if (command === null) return { ok: false, error: 'the command must be one line, 1-500 characters, without control characters' }
  const refuse = (error: string): Result<string> => ({ ok: false, error })
  if (command.startsWith('-')) return refuse('the command must not start with -')
  if (TYPOGRAPHIC_CHARS.test(command)) {
    return refuse('the command contains curly quotes or long dashes; use plain quotes (\' ") and a plain hyphen (-)')
  }
  if (!COMMAND_CHARS.test(command)) {
    return refuse('only printable ASCII and Hangul syllables are allowed in a command')
  }
  if (LONG_SPACES.test(command)) return refuse('the command must not contain 4 or more spaces in a row')
  if (isDetached(command, shell)) {
    return refuse('commands that detach from the terminal (start, Start-Process, cmd /c start, & in bash) are not allowed; run the program directly')
  }
  return { ok: true, data: command }
}

/** 막대의 구분 기호(·)를 흉내 내는 글자: 이유 글 안에서는 쉼표로 바꾼다 */
const SEPARATOR_LOOKALIKES = /[\u00B7\u2022\u2027\u2219\u22C5\u30FB\uFF65]/g

/** 확인 막대에 보일 "Orchestrator가 적은 이유": 첫 줄만, 보이지 않는 글자를 지우고, 구분 기호를 바꾸고, 200자까지 */
export function cleanHelperWhy(raw: string): string {
  const firstLine = stripBom(raw).split(/\r?\n|\r/)[0] ?? ''
  return firstLine.replace(HIDDEN_CHARS_ALL, '').replace(SEPARATOR_LOOKALIKES, ',').trim().slice(0, MAX_HELPER_WHY)
}

/** parent 안이거나 같은 폴더인지 (대소문자 무시) */
function isSameOrInside(parent: string, child: string): boolean {
  const relative = hostPath.relative(parent, child)
  return relative === '' || (relative.split(/[\\/]/)[0] !== '..' && !hostPath.isAbsolute(relative))
}

/**
 * 실행 폴더: 비우면 프로젝트 폴더, 아니면 프로젝트 안의 상대 경로.
 * `..`·절대 경로·드라이브 경로는 거절하고, 링크(정션·심볼릭 링크)를 따라간 실제 폴더도 프로젝트 안이어야 한다.
 * 실제 경로에 보이지 않는 글자가 있으면 거절한다. 실제 경로를 돌려준다.
 */
export async function resolveHelperCwd(projectPath: string, raw: string): Promise<Result<string>> {
  const asked = raw.trim()
  const outside: Result<string> = { ok: false, error: '--cwd must be a folder inside the project, written relative to it (no .., no absolute paths)' }
  if (asked && (hostPath.isAbsolute(asked) || /^[A-Za-z]:/.test(asked) || asked.split(/[\\/]/).includes('..'))) return outside
  const target = hostPath.resolve(projectPath, asked || '.')
  if (!isSameOrInside(projectPath, target)) return outside
  const [realProject, realTarget] = await Promise.all([realpath(projectPath).catch(() => null), realpath(target).catch(() => null)])
  if (!realProject || !realTarget) return { ok: false, error: `folder not found: ${asked || '.'}` }
  if (!isSameOrInside(realProject, realTarget)) return outside
  if (hasHiddenChars(realTarget)) return { ok: false, error: 'the folder path contains invisible or unusual characters' }
  const info = await stat(realTarget).catch(() => null)
  if (!info?.isDirectory()) return { ok: false, error: `not a folder: ${asked}` }
  return { ok: true, data: realTarget }
}

/** 더 열 수 있는지: 한도, 같은 폴더의 같은 명령이 이미 열려 있는지 */
export function checkHelperRoom(open: readonly HelperRecord[], command: string, cwd: string): Result<null> {
  const same = open.find((record) => record.command === command && record.cwd.toLowerCase() === cwd.toLowerCase())
  if (same) {
    return { ok: false, error: `the same command is already open as ${same.term}; read it with mterm term-read --term ${same.term}, or close it first` }
  }
  if (open.length >= MAX_HELPERS_PER_RUN) {
    return { ok: false, error: `at most ${MAX_HELPERS_PER_RUN} terminals per run; close one you no longer need (mterm term-close)` }
  }
  return { ok: true, data: null }
}
