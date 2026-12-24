import { hasUnsafeChar } from '../../../shared/unsafeText'

// 전문가형 화면 계산: git diff를 줄로 나누기 · 파일 찾기 걸러내기 · 경로를 프로젝트 기준으로 (화면과 무관해서 테스트하기 쉽다)

export interface DiffRow {
  kind: 'add' | 'del' | 'ctx' | 'hunk'
  /** 바뀌기 전 줄 번호 / 바뀐 뒤 줄 번호 (없으면 null) */
  oldNo: number | null
  newNo: number | null
  text: string
}

export interface ParsedDiff {
  rows: DiffRow[]
  added: number
  removed: number
  /** 너무 길어서 뒤를 잘랐는지 */
  isTruncated: boolean
}

/** 한 번에 그릴 최대 줄 수 (렉 없게) */
export const MAX_ROWS = 4000

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@\s?(.*)$/

/** 한 줄에 그릴 최대 글자 수 (압축된 js처럼 아주 긴 줄이 화면을 멈추게 하지 않게) */
export const MAX_LINE_CHARS = 2000
/** 글 방향을 몰래 바꿔 코드를 실제와 다르게 보이게 하는 글자들 */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g

/** 화면에 그릴 한 줄: 너무 길면 자르고, 숨은 방향 글자는 ‹U+202E›처럼 보이게 바꾼다 */
export function displayLine(text: string): string {
  const clipped = text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS)} …` : text
  return clipped.replace(BIDI_CONTROLS, (char) => `‹U+${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}›`)
}

/** `git diff` 글을 줄로 나눈다. 머리 줄(diff --git, index, ---, +++)은 건너뛴다. */
export function parseDiff(diff: string, maxRows = MAX_ROWS): ParsedDiff {
  const rows: DiffRow[] = []
  let added = 0
  let removed = 0
  let oldNo = 0
  let newNo = 0
  let inHunk = false
  let isTruncated = false
  // 끝의 줄바꿈 뒤는 줄이 아니다. (그대로 두면 없는 빈 줄이 하나 더 보인다)
  for (const line of diff.replace(/\r?\n$/, '').split(/\r?\n/)) {
    const hunk = HUNK.exec(line)
    if (hunk) {
      inHunk = true
      oldNo = Number(hunk[1])
      newNo = Number(hunk[2])
      if (rows.length < maxRows) rows.push({ kind: 'hunk', oldNo: null, newNo: null, text: displayLine(hunk[3]) })
      continue
    }
    if (!inHunk || line.startsWith('\\')) continue
    const sign = line[0]
    if (sign === '+') added++
    else if (sign === '-') removed++
    else if (sign !== ' ' && line !== '') continue
    if (rows.length >= maxRows) {
      isTruncated = true
      if (sign === '+') newNo++
      else if (sign === '-') oldNo++
      else {
        oldNo++
        newNo++
      }
      continue
    }
    const text = displayLine(line.slice(1))
    if (sign === '+') rows.push({ kind: 'add', oldNo: null, newNo: newNo++, text })
    else if (sign === '-') rows.push({ kind: 'del', oldNo: oldNo++, newNo: null, text })
    else rows.push({ kind: 'ctx', oldNo: oldNo++, newNo: newNo++, text })
  }
  return { rows, added, removed, isTruncated }
}

/** 바뀐 곳이 없는 파일(또는 새 파일)의 내용을 줄로. 새 파일이면 모든 줄이 "더함" */
export function contentRows(content: string, isNew: boolean, maxRows = MAX_ROWS): ParsedDiff {
  const lines = content.replace(/\r?\n$/, '').split(/\r?\n/)
  const rows = lines.slice(0, maxRows).map((text, index): DiffRow => ({
    kind: isNew ? 'add' : 'ctx',
    oldNo: isNew ? null : index + 1,
    newNo: index + 1,
    text: displayLine(text)
  }))
  return { rows, added: isNew ? lines.length : 0, removed: 0, isTruncated: lines.length > maxRows }
}

/** 파일 전체를 바뀐 줄 표시와 함께: 바뀐 부분(diff) 사이를 그대로인 줄로 채운다. */
export function fullRows(content: string, diff: string, maxRows = MAX_ROWS): ParsedDiff {
  const lines = content.replace(/\r?\n$/, '').split(/\r?\n/)
  const { rows: changes, added, removed } = parseDiff(diff, Number.POSITIVE_INFINITY)
  const rows: DiffRow[] = []
  let oldNo = 1
  let newNo = 1
  const fillWhile = (isBefore: () => boolean): void => {
    while (newNo <= lines.length && isBefore()) rows.push({ kind: 'ctx', oldNo: oldNo++, newNo, text: displayLine(lines[newNo++ - 1]) })
  }
  for (const row of changes) {
    if (row.kind === 'hunk') continue
    const { oldNo: oldAt, newNo: newAt } = row
    fillWhile(() => (oldAt !== null ? oldNo < oldAt : newNo < (newAt ?? 0)))
    rows.push(row)
    if (oldAt !== null) oldNo = oldAt + 1
    if (newAt !== null) newNo = newAt + 1
  }
  fillWhile(() => true)
  return { rows: rows.slice(0, maxRows), added, removed, isTruncated: rows.length > maxRows }
}

/** 셸 탭에 그대로 넣어도 명령으로 읽히지 않는 이름: 글자·숫자·. _ - / 만 */
const SHELL_SAFE_PATH = /^[\p{L}\p{N}._\-/]+$/u
/** 입력칸 글이 셸 명령으로 실행되는 탭 */
const SHELL_KINDS = new Set(['shell', 'powershell'])

/**
 * 입력칸에 넣을 "@경로". 넣으면 안 되면 null.
 * - AI 탭(Claude·Codex·Orchestrator): 글이 AI에게 가므로 그대로. 빈칸이 있으면 "..."로 묶는다.
 * - 셸 탭(PowerShell·cmd 등): 따옴표로 감싸도 셸마다 규칙이 달라 안전하지 않으므로, 안전한 글자만 있는 이름만 넣는다.
 * - 줄바꿈·방향 글자가 든 이름은 어디에도 넣지 않는다.
 */
export function mentionOf(path: string, targetKind: string | undefined): string | null {
  if (!path || hasUnsafeChar(path)) return null
  if (SHELL_SAFE_PATH.test(path)) return `@${path}`
  if (!targetKind || SHELL_KINDS.has(targetKind)) return null
  return /\s/.test(path) ? `@"${path}"` : `@${path}`
}

/** 파일 찾기에 보일 최대 수 */
export const MAX_RESULTS = 50

/**
 * 파일 찾기: 글자가 순서대로 다 들어 있는 경로만 (대소문자 무시).
 * 파일 이름에 그대로 들어 있으면 먼저, 경로에 그대로 있으면 다음, 흩어져 있으면 그다음. 같으면 짧은 경로 먼저.
 */
export function filterFiles(files: readonly string[], query: string, limit = MAX_RESULTS): string[] {
  const needle = query.trim().toLowerCase().replace(/\\/g, '/')
  if (!needle) return files.slice(0, limit)
  const scored: { path: string; score: number }[] = []
  for (const path of files) {
    const lower = path.toLowerCase()
    const name = lower.slice(lower.lastIndexOf('/') + 1)
    let score: number
    if (name.includes(needle)) score = 0
    else if (lower.includes(needle)) score = 1
    else if (isSubsequence(needle, lower)) score = 2
    else continue
    scored.push({ path, score })
  }
  scored.sort((a, b) => a.score - b.score || a.path.length - b.path.length || a.path.localeCompare(b.path))
  return scored.slice(0, limit).map((item) => item.path)
}

function isSubsequence(needle: string, haystack: string): boolean {
  let at = 0
  for (const char of haystack) {
    if (char === needle[at]) at++
    if (at === needle.length) return true
  }
  return false
}

/**
 * AI 화면에 나온 파일 경로를 프로젝트 기준 상대 경로로. (C:\shop\src\a.ts → src/a.ts)
 * 프로젝트 밖의 절대 경로면 null.
 */
export function toProjectRelative(projectPath: string, file: string): string | null {
  const normalized = file.trim().replace(/\\/g, '/')
  const root = projectPath.replace(/\\/g, '/').replace(/\/+$/, '')
  if (/^[A-Za-z]:\//.test(normalized) || normalized.startsWith('/')) {
    return normalized.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? normalized.slice(root.length + 1) : null
  }
  return normalized.replace(/^\.\//, '')
}
