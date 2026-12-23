// "확인이 필요한 탭" 판단 규칙 (화면과 무관한 계산이라 테스트하기 쉽다)
import type { TabKind } from '../../../shared/workspace'

export type Attention = 'none' | 'done' | 'approval'

/** 출력이 이 시간 동안 없으면 "멈춤"으로 본다. */
export const QUIET_AFTER_MS = 1500

/** 이만큼 넘게 일하고 멈췄을 때만 "완료"로 알린다. (프롬프트가 잠깐 찍힌 것은 무시) */
const MIN_BUSY_MS: Record<TabKind, number> = { claude: 3000, codex: 3000, agy: 3000, shell: 8000 }

// AI·셸이 사용자의 허락이나 선택을 기다릴 때 화면에 나오는 문구
const APPROVAL_PATTERNS: RegExp[] = [
  /Do you want to (proceed|make this edit|create|run|allow)/i,
  /❯\s*1\.\s*Yes/,
  /Yes, I trust this folder/i,
  /Would you like to (run|make|apply)/i,
  /Allow (command|this|once|always)/i,
  // agy: "Run this command?" · "Allow creation of this file?" 아래의 "> 1. Yes, …" (화살표로 다른 줄을 골라도 알아본다)
  /^\s*Run this command\?/i,
  /^\s*>\s*\d\. (Yes|No)\b/,
  /^\s*Allow \w+ (of|to) this file\?/i,
  /\[y\/n\]|\(y\/n\)|\[Y\/n\]|\(Y\/n\)/i,
  /Enter to confirm/i
]

/** 마지막 몇 줄에 허락을 묻는 문구가 있는지 */
export function detectApproval(lines: string[]): boolean {
  return lines.some((line) => APPROVAL_PATTERNS.some((pattern) => pattern.test(line)))
}

// 고르는 메뉴: "❯ 1. …" 처럼 번호를 가리키거나, 아래에 고르기·취소 안내가 있다
const MENU_PATTERNS: RegExp[] = [/^[\s│]*[❯›>]\s*\d+[.)]\s/, /enter to (select|submit|continue)/i, /esc to (cancel|exit|go back)/i]

/** 허락 질문이나 고르는 메뉴가 떠 있는지. (앱이 Enter를 누르면 대신 답하게 되는 화면. 알림보다 넓게 본다) */
export function isAskingUser(lines: string[]): boolean {
  return detectApproval(lines) || lines.some((line) => MENU_PATTERNS.some((pattern) => pattern.test(line)))
}

interface WorkResult {
  kind: TabKind
  /** 멈추기 전까지 계속 출력한 시간 */
  busyMs: number
  isApproval: boolean
  /** 사용자가 지금 그 탭을 보고 있는지 */
  isVisible: boolean
}

export function attentionAfterWork({ kind, busyMs, isApproval, isVisible }: WorkResult): Attention {
  if (isVisible) return 'none'
  if (isApproval) return 'approval'
  return busyMs >= MIN_BUSY_MS[kind] ? 'done' : 'none'
}
