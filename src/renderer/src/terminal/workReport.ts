// AI 탭이 일을 마쳤을 때, 화면 글에서 "끝난 일" 카드에 쓸 내용을 읽는다. (화면과 무관한 계산이라 테스트하기 쉽다)
// 코드 대신 쉬운 말로: AI가 마지막에 쓴 정리 글, 고친 파일 이름, 개발 서버 주소(화면에서 확인하기)
import type { TabKind } from '../../../shared/workspace'

export interface WorkReport {
  endedAt: number
  /** 시킨 때부터 끝날 때까지 걸린 시간 */
  busyMs: number
  /** AI가 마지막에 쓴 정리 글 (못 찾으면 null) */
  summary: string | null
  /** AI가 고치거나 만든 파일 (화면에 나온 순서, 겹치지 않게) */
  files: string[]
}

/** 이만큼 넘게 일하고 끝났을 때만 카드를 띄운다. (짧은 질문·답에는 띄우지 않는다) */
export const WORK_CARD_MIN_MS = 20_000

/** 카드에 보일 정리 글 길이 */
const MAX_SUMMARY = 240

export function shouldMakeCard(kind: TabKind, workMs: number, isAwaitingApproval: boolean): boolean {
  return kind !== 'shell' && !isAwaitingApproval && workMs >= WORK_CARD_MIN_MS
}

// Claude Code 화면: 말과 도구 사용이 "● "(Windows) 또는 "⏺ "로 시작하고, 이어지는 줄은 두 칸 들여 쓴다.
const MARK = /^\s*[●⏺]\s?(.*)$/
// 도구 사용 줄: Update(src/a.ts) · Bash(npm test) 같은 모양
const TOOL = /^([A-Z][A-Za-z]*)\((.*)\)\s*$/
const FILE_TOOLS = new Set(['Update', 'Write', 'Edit', 'MultiEdit', 'Create', 'NotebookEdit'])
// 말 덩어리가 끝나는 줄: 빈 줄, 도구 결과(⎿), 입력칸·상자 테두리
const BLOCK_END = /^\s*(⎿|[>╭╰│─])/

function cut(text: string): string {
  return text.length > MAX_SUMMARY ? `${text.slice(0, MAX_SUMMARY - 1).trimEnd()}…` : text
}

type ScreenReport = Pick<WorkReport, 'summary' | 'files'>

// agy 화면: 도구 사용은 "● Edited 1 file (a.ts)" · "● Ran (npm test)", 말은 표시 없이 두 칸 들여 쓴다. 보낸 글은 "> "로 시작한다.
const AGY_FILES = /^(?:Edited|Created|Wrote) \d+ files? \((.+?)\)/
/** 허락하지 않고 멈춘 수정: 바로 위의 "● Edited …"는 실제로 고친 것이 아니다 */
const AGY_STOPPED = /^\s*⎿\s+Interrupted\b/
const AGY_TEXT = /^ {2}[\p{L}\p{N}"'`([*-]/u

/**
 * agy 화면에서: 마지막 도구 사용 뒤의 첫 문단과 고친 파일.
 * 도구를 쓰지 않았으면 정리 글을 읽지 않는다: 여러 문단으로 보낸 글과 답을 모양으로 가릴 수 없다.
 */
function readAgyReport(lines: readonly string[]): ScreenReport {
  const files = new Set<string>()
  let latest: string[] = []
  let paragraph: string[] = []
  let hasTool = false
  let isClosed = false
  for (const line of lines) {
    const mark = MARK.exec(line)
    if (mark || /^> \S/.test(line)) {
      const edited = mark ? AGY_FILES.exec(mark[1]) : null
      latest.forEach((file) => files.add(file))
      latest = edited ? edited[1].split(', ').map((file) => file.trim()) : []
      paragraph = []
      hasTool = mark !== null
      continue
    }
    if (AGY_STOPPED.test(line)) latest = []
    if (!hasTool || isClosed) continue
    if (!line.trim()) isClosed = paragraph.length > 0
    else if (AGY_TEXT.test(line)) paragraph = [...paragraph, line.trim()]
    else isClosed = true
  }
  latest.forEach((file) => files.add(file))
  const text = paragraph.join(' ').replace(/\s+/g, ' ')
  return { summary: text ? cut(text) : null, files: [...files] }
}

/** 화면 글(이번에 시킨 뒤의 줄들)에서 AI의 마지막 정리 글과 고친 파일을 읽는다. */
export function readWorkReport(lines: readonly string[], kind: TabKind = 'claude'): ScreenReport {
  if (kind === 'agy') return readAgyReport(lines)
  const files: string[] = []
  let last: string[] | null = null
  let current: string[] | null = null
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '')
    const mark = MARK.exec(line)
    if (mark) {
      const body = mark[1].trim()
      const tool = TOOL.exec(body)
      if (tool) {
        const path = tool[2].trim()
        if (FILE_TOOLS.has(tool[1]) && path && !files.includes(path)) files.push(path)
        current = null
      } else {
        current = body ? [body] : []
        last = current
      }
      continue
    }
    if (!current) continue
    if (!line.trim() || BLOCK_END.test(line) || !/^\s{2,}\S/.test(line)) {
      current = null
      continue
    }
    current.push(line.trim())
  }
  const text = last ? last.join(' ').replace(/\s+/g, ' ').trim() : ''
  return { summary: text ? cut(text) : null, files }
}

// Claude Code 입력칸: "│ > 글 │" 또는 "> 글". 처음 켰을 때의 안내 글(Try "…", agy의 "Auto mode: …")은 사용자가 쓴 글이 아니다.
const INPUT_LINE = /^\s*(?:│\s*)?>\s?(.*?)\s*(?:│\s*)?$/
const PLACEHOLDER = /^(Try "|(Auto|Plan|Accept[- ]edits) mode: .*\(shift\+tab to cycle\)$)/i

/** 입력칸에 사용자가 쓰다 만 글이 있는지 (카드 단추가 그 글과 섞여 보내지지 않게) */
export function hasPendingInput(lines: readonly string[]): boolean {
  for (let index = lines.length - 1; index >= 0; index--) {
    const match = INPUT_LINE.exec(lines[index])
    if (!match) continue
    const text = match[1].trim()
    return text.length > 0 && !PLACEHOLDER.test(text)
  }
  return false
}

// 글자 색·커서 이동 같은 터미널 제어 글자 (OSC는 BEL 또는 ESC \ 로 끝난다)
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g
const LOCAL_URL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d{2,5})?/i
// 개발 서버가 "켜졌다"고 알리는 줄에 나온 주소만 쓴다. (문서·로그에 적힌 아무 주소나 열지 않게)
const SERVER_LINE = /\b(local|ready|listen|listening|running|serving|server|started|available|network)\b|➜/i

/** 개발 서버가 알려 준 내 컴퓨터 주소의 앞부분 (예: http://localhost:3000). 없으면 null */
export function findLocalUrl(output: string): string | null {
  let found: string | null = null
  for (const line of output.replace(ANSI, '').split(/\r?\n|\r/)) {
    const match = LOCAL_URL.exec(line)
    if (!match || !SERVER_LINE.test(line)) continue
    try {
      found = new URL(match[0].replace('0.0.0.0', 'localhost')).origin
    } catch {
      // 주소 모양이 아니면 건너뛴다.
    }
  }
  return found
}

/** 이 글에 주소가 있을 수도 있는지 (출력이 올 때마다 무거운 검사를 하지 않으려고 먼저 가볍게 본다) */
export function mayHaveLocalUrl(output: string): boolean {
  return output.includes('localhost') || output.includes('127.0.0.1') || output.includes('0.0.0.0')
}
