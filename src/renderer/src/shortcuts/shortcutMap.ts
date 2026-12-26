// 어떤 키 조합이 어떤 앱 동작인지 정한다.
// 원칙: 터미널 속 프로그램(셸·Claude·Codex)이 쓰는 키는 절대 가로채지 않는다.
//  - Ctrl+글자, Alt+글자는 셸과 Claude가 쓰므로 건드리지 않는다.
//  - Ctrl+Shift+글자는 터미널이 Ctrl+글자와 구분하지 못해 프로그램들이 거의 쓰지 않으므로 앱 단축키로 쓴다.
//  - 맥에서는 ⌘를 쓴다: ⌘는 터미널 속 프로그램에 가지 않으므로 Ctrl은 거의 모두 프로그램의 것으로 남는다.
import { IS_MAC } from '../../../shared/platform'
import type { TextKey } from '../../../shared/i18n'

/** 키보드 이벤트 중 판단에 필요한 부분 (event.code는 한글 자판·입력기 상태와 상관없이 같은 값) */
export interface KeyInput {
  code: string
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
}

export type ShortcutAction =
  | { type: 'goToTab'; index: number }
  | { type: 'goToLastTab' }
  | { type: 'cycleTab'; delta: 1 | -1 }
  | { type: 'cycleProject'; delta: 1 | -1 }
  | { type: 'newTab' }
  | { type: 'closeTab' }
  | { type: 'toggleSidebar' }
  | { type: 'toggleFiles' }
  | { type: 'toggleGrid' }
  | { type: 'toggleOrchPanel' }
  | { type: 'toggleGlobalShell' }
  | { type: 'openSettings' }
  | { type: 'switchFocus' }
  | { type: 'toggleHelp' }
  | { type: 'nextTodo' }
  | { type: 'openFinder' }
  | { type: 'findInTerminal' }


/** 도움말 화면과 버튼 설명에 쓰는 표 */
export const SHORTCUT_HELP: { keys: string; /** 말로 적는 키 ({0}은 설정한 음성 키) */ keysText?: TextKey; action: TextKey }[] = [
  { keys: 'Ctrl+1 ~ Ctrl+8', action: '그 번호의 탭으로' },
  { keys: 'Ctrl+9', action: '마지막 탭으로' },
  { keys: 'Ctrl+.', action: '다음 확인할 것으로 (허락 필요 · 끝난 탭)' },
  { keys: 'Ctrl', keysText: 'Ctrl 누르고 있기', action: '왼쪽 목록에 Ctrl+숫자 번호 보기' },
  { keys: 'Ctrl+Shift+F', action: '터미널에서 글자 찾기 (Enter 위로 · Shift+Enter 아래로 · Esc 닫기)' },
  { keys: 'Ctrl+Shift+P', action: '파일 찾기 (전문가형)' },
  { keys: 'Ctrl+Tab / Ctrl+Shift+Tab', action: '다음 / 이전 탭' },
  { keys: 'Ctrl+Shift+↑ / ↓', action: '위 / 아래 프로젝트' },
  { keys: 'Ctrl+Shift+1', action: '새 터미널' },
  { keys: 'Ctrl+Shift+W', action: '지금 탭 닫기' },
  { keys: 'Ctrl+Shift+G', action: '탭 보기 ↔ 격자(전체) 보기' },
  { keys: 'Ctrl+Shift+B', action: '프로젝트 목록 접기·펴기' },
  { keys: 'Ctrl+Shift+E', action: '왼쪽 목록: 터미널 ↔ 파일' },
  { keys: 'Ctrl+Shift+O', action: 'Orchestrator 패널 열기·닫기' },
  { keys: 'Ctrl+`', action: IS_MAC ? '터미널 탭 ↔ 보던 탭 (숫자 1 왼쪽 키)' : 'PowerShell 탭 ↔ 보던 탭 (숫자 1 왼쪽 키)' },
  { keys: IS_MAC ? '⌘J / F6' : 'F6', action: '아래 입력창 ↔ 터미널 오가기' },
  { keys: '↑ / ↓', action: '빈 입력칸에서: 그 탭에 전에 보낸 말 다시 부르기' },
  { keys: 'F2', keysText: '{0} (누른 채로)', action: IS_MAC ? '말로 입력: 손을 떼면 받아써서 입력칸에 넣어요 (맥북에서는 fn을 함께)' : '말로 입력: 손을 떼면 받아써서 입력칸에 넣어요 (키는 설정에서 바꿀 수 있어요)' },
  { keys: 'Ctrl+V', action: '화면 캡처 등 그림도 붙여넣기: 파일로 저장하고 @경로를 입력칸에 넣어요' },
  { keys: 'Ctrl+,', action: '설정 (기본 터미널·글자 크기·Orchestrator)' },
  { keys: IS_MAC ? '⌘/ / F1' : 'F1', action: '이 도움말 열기·닫기' }
]

function plain(input: KeyInput): boolean {
  return !input.ctrlKey && !input.shiftKey && !input.altKey && !input.metaKey
}

const digitAction = (code: string): ShortcutAction | null => {
  const digit = /^Digit([1-9])$/.exec(code)?.[1]
  if (!digit) return null
  return digit === '9' ? { type: 'goToLastTab' } : { type: 'goToTab', index: Number(digit) - 1 }
}

const MAC_COMMAND: Readonly<Record<string, ShortcutAction>> = {
  Comma: { type: 'openSettings' },
  Period: { type: 'nextTodo' },
  Slash: { type: 'toggleHelp' },
  KeyJ: { type: 'switchFocus' },
  KeyT: { type: 'newTab' },
  KeyW: { type: 'closeTab' },
  KeyB: { type: 'toggleSidebar' },
  KeyP: { type: 'openFinder' },
  KeyF: { type: 'findInTerminal' }
}
const MAC_COMMAND_SHIFT: Readonly<Record<string, ShortcutAction>> = {
  ArrowUp: { type: 'cycleProject', delta: -1 },
  ArrowDown: { type: 'cycleProject', delta: 1 },
  KeyE: { type: 'toggleFiles' },
  KeyG: { type: 'toggleGrid' },
  KeyO: { type: 'toggleOrchPanel' }
}

/** 맥: ⌘ 중심. Ctrl은 ⌃Tab과 ⌃`(숫자 1 왼쪽 키)만 쓴다 */
function macShortcut({ code, ctrlKey, shiftKey, metaKey }: KeyInput): ShortcutAction | null {
  if (ctrlKey && metaKey) return null
  if (ctrlKey) {
    if (code === 'Tab') return { type: 'cycleTab', delta: shiftKey ? -1 : 1 }
    return code === 'Backquote' && !shiftKey ? { type: 'toggleGlobalShell' } : null
  }
  if (!metaKey) return null
  return shiftKey ? (MAC_COMMAND_SHIFT[code] ?? null) : (MAC_COMMAND[code] ?? digitAction(code))
}

export function matchShortcut(input: KeyInput, isMac = IS_MAC): ShortcutAction | null {
  if (input.altKey) return null
  if (plain(input)) {
    if (input.code === 'F1') return { type: 'toggleHelp' }
    if (input.code === 'F6') return { type: 'switchFocus' }
    return null
  }
  if (isMac) return macShortcut(input)
  if (input.metaKey) return null
  if (!input.ctrlKey) return null

  if (input.code === 'Tab') return { type: 'cycleTab', delta: input.shiftKey ? -1 : 1 }

  if (!input.shiftKey && input.code === 'Comma') return { type: 'openSettings' }
  if (!input.shiftKey && input.code === 'Backquote') return { type: 'toggleGlobalShell' }
  if (!input.shiftKey && input.code === 'Period') return { type: 'nextTodo' }

  if (!input.shiftKey) return digitAction(input.code)

  // 여기부터 Ctrl+Shift
  switch (input.code) {
    case 'Digit1':
      return { type: 'newTab' }
    case 'ArrowUp':
      return { type: 'cycleProject', delta: -1 }
    case 'ArrowDown':
      return { type: 'cycleProject', delta: 1 }
    case 'KeyW':
      return { type: 'closeTab' }
    case 'KeyB':
      return { type: 'toggleSidebar' }
    case 'KeyE':
      return { type: 'toggleFiles' }
    case 'KeyG':
      return { type: 'toggleGrid' }
    case 'KeyO':
      return { type: 'toggleOrchPanel' }
    case 'KeyP':
      return { type: 'openFinder' }
    case 'KeyF':
      return { type: 'findInTerminal' }
    default:
      return null
  }
}
