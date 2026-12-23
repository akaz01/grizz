// 사용자가 맡긴 탭을 지휘자에게 넘기기 전에 화면으로 확인하는 것들.
// (띄운 일꾼은 앱이 "고칠 때마다 허락을 묻는" 설정으로 켜지만, 사용자가 연 탭은 사용자가 켠 설정 그대로다)

/**
 * 맨 아래 상태줄 쪽에서 찾는 말. 영문 소문자·숫자만 남긴 모양으로 비교한다. (줄이 나뉘어도 찾게)
 * (Claude Code: Shift+Tab으로 바꾸는 "accept edits on"·"bypass permissions on", Codex: 전체 권한·자동 승인 표시)
 */
const STATUS_WORDS: readonly string[] = [
  'bypasspermissions',
  'accepteditson',
  'autoaccept',
  'dangerfullaccess',
  'fullaccess',
  'yolo',
  'approvalnever'
]
/** 상태줄로 보는 맨 아래 줄 수 (빈 줄 빼고). 모드 표시는 맨 마지막 줄이고, 좁은 칸에서는 둘로 나뉠 수 있다 */
const STATUS_LINES = 2
/**
 * 화면 위쪽(대화 내용이 있는 곳)에서는 모드 표시 모양 그대로인 것만 한 줄씩 찾는다.
 * (대화에서 "whenever asked"·"full access token" 같은 보통 문장을 모드로 잘못 보지 않게)
 */
const SCREEN_PATTERNS: readonly RegExp[] = [
  /\bbypass permissions on\b/i,
  /\baccept edits on\b/i,
  /\bdanger-full-access\b/i,
  /\bapproval(?: policy)?: never\b/i
]

/** 글자 사이의 공백·기호를 모두 지운다. ("accept edits\n on", "danger-full-access" 도 같은 모양이 된다) */
function compact(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/**
 * 허락 없이 고치는 모드가 화면에 보이는지. 보이면 맡기지 않는다.
 * 맨 아래 상태줄 쪽은 줄을 이어 붙여서(좁은 칸에서 나뉘어도), 위쪽은 모드 표시 모양 그대로만 찾는다.
 * 화면 글자를 보고 판단하므로 프로그램이 문구를 바꾸거나 표시가 화면 위로 밀려나면 놓칠 수 있다.
 * 그래서 허락 질문에도 "보이는 경우에만 막는다"고 적는다.
 */
export function showsAutoApprove(lines: readonly string[]): boolean {
  const filled = lines.filter((line) => line.trim() !== '')
  const status = compact(filled.slice(-STATUS_LINES).join(''))
  if (STATUS_WORDS.some((word) => status.includes(word))) return true
  return filled.some((line) => SCREEN_PATTERNS.some((pattern) => pattern.test(line)))
}

/** 맡기기 전에 화면 끝에서 읽을 줄 수 (상태줄이 있는 맨 아래쪽) */
export const ADOPT_CHECK_LINES = 15
