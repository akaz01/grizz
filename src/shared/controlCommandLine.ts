// 지휘자 AI가 셸 도구로 실행하려는 명령이 "mterm 명령 하나뿐"인지 엄격하게 가려낸다.
// 채팅 모드(앱이 바로 허락)와 터미널 모드(hook.ps1)가 이 규칙 하나만 쓴다. (hook.ps1에는 아래 정규식 원문을 그대로 넣는다)
// 정규식은 JavaScript와 .NET(PowerShell)에서 똑같이 동작하고 ASCII 글자만으로 된 문법만 쓴다:
// 글자 묶음 [...], \xHH, \uHHHH, (?:...), {m,n}. (원문이 ASCII뿐이라 PowerShell 파일의 인코딩과 상관없다)
import { CLI_NAME, CONTROL_COMMANDS } from './control'

/**
 * 묻지 않고 통과시킬 수 있는 Claude Code 셸 도구 (이 PC의 Claude는 셸 명령을 PowerShell 도구로, 가끔 Bash 도구로 실행한다)
 * 이 도구의 입력 command 가 아래 규칙에 맞을 때만 통과한다.
 */
export const CLAUDE_SHELL_TOOLS: readonly string[] = ['PowerShell', 'Bash']
/** 묻지 않고 통과시킬 때 셸 도구 입력에 있어도 되는 칸 (모르는 칸이 있으면 뜻을 알 수 없으니 묻는다) */
export const CLAUDE_SHELL_FIELDS: readonly string[] = ['command', 'description', 'timeout', 'run_in_background']
/**
 * 지휘자가 쓰면 늘 사용자에게 묻게 할 도구: 셸 도구와, 명령·코드를 실행할 수 있는 다른 도구.
 * Monitor: 입력 command 를 셸에서 돌린다 (Claude Code 2.1.334에서 확인). REPL: 코드를 실행하는 도구 이름 (입력 모양은 확인 못 함)
 */
export const CLAUDE_COMMAND_TOOLS: readonly string[] = [...CLAUDE_SHELL_TOOLS, 'Monitor', 'REPL']

/** 명령 전체의 최대 길이 */
export const MAX_CONTROL_LINE_LENGTH = 500

const BACKSLASH = String.fromCharCode(0x5c)
/** 정규식의 \uHHHH 글자 (원문에 한글을 직접 쓰지 않는다) */
const unicodeEscape = (code: number): string => `${BACKSLASH}u${code.toString(16).toUpperCase().padStart(4, '0')}`
const unicodeRange = (from: number, to: number): string => `${unicodeEscape(from)}-${unicodeEscape(to)}`
/** 한글: 자모(1100-11FF), 호환 자모(3131-318E), 완성형 글자(AC00-D7A3) */
const HANGUL = [unicodeRange(0x1100, 0x11ff), unicodeRange(0x3131, 0x318e), unicodeRange(0xac00, 0xd7a3)].join('')

/** 인자 이름: --task, --brief-file 처럼 소문자와 - 만 */
const NAME = '[a-z][a-z-]{0,23}'
/**
 * 따옴표 없는 값: 영문·숫자와 _ . / : 역슬래시 @ = + , -  (\x5C가 역슬래시)
 * 첫 글자는 - 가 아니어야 한다: 이름(--x)과 헷갈리지 않게. 이 덕분에 정규식이 되짚어 가며 오래 도는 일도 없다.
 * 첫 글자는 @ 도 아니어야 한다: PowerShell은 @이름 을 변수 펼치기(splatting)로 읽는다. (중간의 @ 는 글자 그대로임을
 * Windows PowerShell 5.1·PowerShell 7에서 확인했다. @all 같은 값은 큰따옴표로 감싸 "@all" 로 쓴다)
 */
const BARE_FIRST = `[A-Za-z0-9_./:${BACKSLASH}x5C=+,]`
const BARE_REST = `[A-Za-z0-9_./:${BACKSLASH}x5C@=+,-]`
const BARE_VALUE = `${BARE_FIRST}${BARE_REST}*`
/**
 * 큰따옴표 값 안에 올 수 있는 글자: 보이는 ASCII와 공백, 한글.
 * 빼는 글자: " $ % & ( ) ; < > ` { | } 와 모든 제어 문자(줄바꿈·탭).
 * (% 는 cmd를 거치는 mterm.cmd에서 환경 변수로 바뀔 수 있어 뺀다)
 * 20-21: 공백 ! · 23: # · 27: ' · 2A-3A: * + , - . / 0-9 : · 3D: = · 3F-5F: ? @ A-Z [ 역슬래시 ] ^ _ · 61-7A: a-z · 7E: ~
 */
const hexClass = (parts: readonly string[]): string =>
  parts.map((part) => (part.endsWith('-') ? `${BACKSLASH}x${part.slice(0, -1)}-` : `${BACKSLASH}x${part}`)).join('')
const QUOTED_ASCII = hexClass(['20', '21', '23', '27', '2A-', '3A', '3D', '3F-', '5F', '61-', '7A', '7E'])
/** 닫는 따옴표 바로 앞 글자: 역슬래시(5C)는 뺀다 (Bash에서 \" 가 따옴표를 글자로 바꿔 경계가 달라지지 않게) */
const QUOTED_ASCII_LAST = hexClass(['20', '21', '23', '27', '2A-', '3A', '3D', '3F-', '5B', '5D-', '5F', '61-', '7A', '7E'])
const QUOTED_VALUE = `"(?:[${QUOTED_ASCII}${HANGUL}]*[${QUOTED_ASCII_LAST}${HANGUL}])?"`
const VALUE = `(?:${BARE_VALUE}|${QUOTED_VALUE})`
const COMMAND = `(?:${CONTROL_COMMANDS.join('|')})`

/**
 * 앞뒤 고정(^ $ 등)을 뺀 본문. 언어마다 고정 기호가 달라서 따로 붙인다.
 * (.NET의 $ 는 끝의 줄바꿈 앞에서도 맞으므로 PowerShell 쪽은 \A ... \z 를 쓴다)
 * 모양: mterm <명령>( --이름( 값)?)*   — 공백은 ASCII 공백 한 칸씩
 */
export const CONTROL_LINE_BODY = `${CLI_NAME} ${COMMAND}(?: --${NAME}(?: ${VALUE})?)*`

const CONTROL_LINE = new RegExp(`^(?:${CONTROL_LINE_BODY})$`)

/** 명령 글이 정확히 `mterm <명령> [--이름 값]...` 하나뿐인지 (파이프·; ·&&·리다이렉트·$(...)·경로 호출은 모두 거짓) */
export function isControlCommandLine(command: unknown): boolean {
  return typeof command === 'string' && command.length <= MAX_CONTROL_LINE_LENGTH && CONTROL_LINE.test(command)
}
