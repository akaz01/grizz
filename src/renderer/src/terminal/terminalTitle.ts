// AI(Claude Code·Codex 등)가 터미널에 보내는 창 이름(OSC 0/2)을 탭 이름으로 쓰기 좋게 다듬는다.
// (Windows Terminal의 탭 이름이 작업 이름으로 바뀌는 것과 같은 신호)
import { localTabTitle } from '../../../shared/tabTitle'
import type { TerminalTab } from '../../../shared/workspace'

/** 이보다 길면 줄임표로 자른다. (탭에서는 칸에 맞게 한 번 더 줄여 보인다) */
export const MAX_AUTO_TITLE = 60

// 이름 앞에 붙는 회전·상태 표시 (점자 회전 글자 ⠂⠐, ✳ 같은 별, · 등): 글자·숫자·여는 괄호가 나올 때까지 뗀다.
const LEADING_MARKS = /^[^\p{L}\p{N}([{【「『]+/u
// 제어 문자, 그리고 글자 방향을 바꾸는 숨은 문자 (이름이 거꾸로 보이게 꾸미지 못하게)
// oxlint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g
// 프로그램 이름뿐인 제목은 무슨 일을 하는지 알려 주지 않으므로 쓰지 않는다. (원래 탭 이름을 둔다)
const PROGRAM_NAMES = new Set(['claude', 'claude code', 'codex', 'codex cli', 'agy', 'gemini', 'antigravity', 'antigravity cli', 'windows powershell', 'powershell', 'pwsh', 'bash', 'zsh', 'cmd', 'node'])
// 셸이 넣는 제목: 경로(C:\…, ~/…, /…), 프로그램 파일(…exe), Git Bash(MINGW64:…), 관리자 창, user@pc: …
const SHELL_TITLE = /^[a-z]:[\\/]|\\|^[~/]|\.exe$|^mingw(32|64)?:|^(administrator|관리자):|^[\w.-]+@[\w.-]+:/i

/** 터미널이 정한 이름을 다듬는다. 탭 이름으로 쓸 만하지 않으면 null */
export function cleanTerminalTitle(raw: string): string | null {
  const plain = raw.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim()
  // 셸 제목인지는 앞 표시를 떼기 전에 본다. (~/shop 의 ~/ 를 떼면 경로인 줄 모르게 된다)
  const text = SHELL_TITLE.test(plain) ? '' : plain.replace(LEADING_MARKS, '').trim()
  if (!text || PROGRAM_NAMES.has(text.toLowerCase()) || SHELL_TITLE.test(text)) return null
  return text.length > MAX_AUTO_TITLE ? `${text.slice(0, MAX_AUTO_TITLE - 1)}…` : text
}

/**
 * 탭에 보일 이름: 터미널이 정한 이름이 있으면 그것, 없으면 원래 이름.
 * 사용자가 직접 바꾼 이름과, 지휘가 이름을 정한 탭(지휘자·일꾼·보조 터미널)은 그대로 둔다. (맡긴 사용자 탭은 바꾼다)
 */
export function pickTabTitle(tab: TerminalTab, autoTitle: string | null): string {
  const canFollowTerminal = !tab.isRenamed && (!tab.role || tab.isAdopted === true)
  if (canFollowTerminal && autoTitle) return autoTitle
  return tab.isRenamed ? tab.title : localTabTitle(tab.title)
}
