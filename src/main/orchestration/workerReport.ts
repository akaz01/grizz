// 일꾼의 보고: 보통은 결과 파일을 쓰고, agy는 mterm done에 글을 함께 싣는다.
// agy는 파일을 쓸 때마다 사용자에게 묻는데(agySettings.ts), 쓰기 규칙에 "이 파일만 빼고"가 없어서 보고서에도 허락이 필요했다.
// mterm 명령은 묻지 않으므로 글은 명령으로 받고 파일은 앱이 쓴다. 프로젝트 파일을 고칠 때는 그대로 매번 묻는다.
import { MAILBOX_PARENT } from '../../shared/control'
import type { AgentKind } from '../../shared/settings'
import type { TerminalTab } from '../../shared/workspace'
import { runFolderOf } from './runFiles'

/** 따로 떼어 낸 작업 폴더에서 일하는 일꾼의 보고 파일 (작업이 하나뿐이라 이름이 늘 같다) */
export const ISOLATED_RESULT_FILE = 'result.md'

/** 경로에 그대로 넣어도 되는 번호 (폴더를 벗어나거나 여러 파일을 뜻하는 글자가 없다) */
const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/

/** 일꾼 탭이 보고를 쓰는 파일 (그 탭의 시작 폴더 기준). 번호가 이상하면 null */
export function workerResultFile(tab: Pick<TerminalTab, 'runId' | 'taskId' | 'workdir'>): string | null {
  if (tab.workdir) return `${MAILBOX_PARENT}/${ISOLATED_RESULT_FILE}`
  if (!SAFE_NAME.test(tab.runId ?? '') || !SAFE_NAME.test(tab.taskId ?? '')) return null
  return `${runFolderOf(tab.runId as string)}/${tab.taskId}-result.md`
}

/** 명령에 실을 수 있는 보고의 길이 (mterm 인자 하나의 한도 4096자 안에 들게) */
export const MAX_REPORT_CHARS = 4000
/** AI에게 알려 주는 길이 (조금 넘겨도 받게 넉넉히 줄여 말한다) */
const REPORT_HINT_CHARS = 3000

/** 파일을 쓰지 않고 mterm done --report 로 보고하는 AI인지 */
export const reportsInline = (agent: AgentKind): boolean => agent === 'agy'

/** 보고를 쓰는 법: 결과 파일에 쓰거나, 명령에 싣는다 */
export const reportArg = (agent: AgentKind): string => (reportsInline(agent) ? '--report "your report"' : '--result-file <your result file>')

/** --report 쓰는 법 (한 줄 명령이라 줄바꿈을 // 로 적는다) */
export const INLINE_REPORT_RULES: readonly string[] = [
  'Do not write a report file: put the report in --report "...", and Grizz saves it. This way the user is not asked to allow a file for it.',
  `Write it on one line that does not start with --, with " // " between lines, at most ${REPORT_HINT_CHARS} characters. Use only plain keyboard characters and Korean,`,
  'without double quotes, backticks, parentheses, braces or $ % & ; < > | inside: anything else makes the user confirm the command.'
]

/** 명령에 실려 온 보고를 파일에 쓸 글로 (" // "는 줄바꿈) */
export function inlineReport(raw: string): string {
  return `${raw
    .split(/\s+\/\/\s+/)
    .map((line) => line.trim())
    .join('\n')}\n`
}
