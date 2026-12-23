// AI가 쓴 글(마크다운)을 제목·문단·목록·코드·표로 나눈다. HTML은 해석하지 않는다. (화면은 React가 글자 그대로 그린다)
// 흘러나오는 글을 조각마다 다시 나누므로, 줄을 한 번만 훑는 가벼운 규칙만 쓴다.

export interface ListItem {
  /** 번호는 AI가 적은 그대로("3."), 점 목록은 "•" */
  marker: string
  text: string
  depth: number
}

export type ChatBlock =
  | { kind: 'text'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'list'; items: ListItem[] }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'rule' }

const isSameRow = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((cell, index) => cell === b[index])

/** 내용이 같은 덩어리인지. (흐르는 글은 조각마다 새로 나누므로, 바뀐 덩어리만 다시 그리려고 견준다) */
export function isSameBlock(a: ChatBlock, b: ChatBlock): boolean {
  if (a.kind === 'list') {
    if (b.kind !== 'list' || a.items.length !== b.items.length) return false
    return a.items.every((item, index) => {
      const other = b.items[index]
      return item.text === other.text && item.marker === other.marker && item.depth === other.depth
    })
  }
  if (a.kind === 'table') return b.kind === 'table' && a.rows.length === b.rows.length && a.rows.every((row, index) => isSameRow(row, b.rows[index]))
  if (a.kind === 'rule') return b.kind === 'rule'
  return a.kind === b.kind && 'text' in b && a.text === b.text
}

export interface InlinePart {
  style: 'plain' | 'bold' | 'code'
  text: string
}

const FENCE = /^\s*(`{3,})/
const HEADING = /^#{1,6}\s+(\S.*)$/
const LIST_ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+(\S.*)$/
const QUOTE = /^>\s?(.*)$/
const RULE = /^(?:-{3,}|\*{3,}|_{3,})\s*$/
const INDENTED = /^\s{2,}\S/
const SPACES_PER_DEPTH = 2
const MAX_DEPTH = 3

const isTableRow = (line: string | undefined): boolean => line !== undefined && line.trimStart().startsWith('|')
const isTableDivider = (line: string | undefined): boolean => isTableRow(line) && /^[\s|:-]+$/.test(line ?? '') && (line ?? '').includes('-')

function cellsOf(line: string): string[] {
  const inner = line.trim().slice(1)
  return (inner.endsWith('|') ? inner.slice(0, -1) : inner).split('|').map((cell) => cell.trim())
}

interface Taken {
  block: ChatBlock
  /** 다음에 볼 줄 */
  next: number
}

function takeCode(lines: readonly string[], start: number, fence: string): Taken {
  let end = start + 1
  while (end < lines.length && !(lines[end].trim().startsWith(fence) && /^`+$/.test(lines[end].trim()))) end += 1
  return { block: { kind: 'code', text: lines.slice(start + 1, end).join('\n') }, next: end + 1 }
}

function takeTable(lines: readonly string[], start: number): Taken {
  let end = start + 2
  while (isTableRow(lines[end])) end += 1
  const rows = [lines[start], ...lines.slice(start + 2, end)].map(cellsOf)
  return { block: { kind: 'table', rows }, next: end }
}

function takeQuote(lines: readonly string[], start: number): Taken {
  let end = start
  while (end < lines.length && QUOTE.test(lines[end])) end += 1
  return { block: { kind: 'quote', text: lines.slice(start, end).map((line) => line.replace(QUOTE, '$1')).join('\n') }, next: end }
}

function takeList(lines: readonly string[], start: number): Taken {
  const items: ListItem[] = []
  let at = start
  while (at < lines.length) {
    const match = LIST_ITEM.exec(lines[at])
    if (match && !RULE.test(lines[at])) {
      const marker = /\d/.test(match[2]) ? match[2] : '•'
      items.push({ marker, text: match[3], depth: Math.min(MAX_DEPTH, Math.floor(match[1].length / SPACES_PER_DEPTH)) })
    } else if (INDENTED.test(lines[at]) && !FENCE.test(lines[at])) {
      const last = items[items.length - 1]
      items[items.length - 1] = { ...last, text: `${last.text}\n${lines[at].trim()}` }
    } else if (lines[at].trim() !== '' || !LIST_ITEM.test(lines[at + 1] ?? '')) {
      break // 항목 사이의 빈 줄 하나는 목록을 끊지 않는다
    }
    at += 1
  }
  return { block: { kind: 'list', items }, next: at }
}

/** 문단이 아닌 덩어리가 이 줄에서 시작하면 떼어 낸다. */
function takeSpecial(lines: readonly string[], at: number): Taken | null {
  const line = lines[at]
  const fence = FENCE.exec(line)
  if (fence) return takeCode(lines, at, fence[1])
  const heading = HEADING.exec(line)
  if (heading) return { block: { kind: 'heading', text: heading[1].trim() }, next: at + 1 }
  if (RULE.test(line)) return { block: { kind: 'rule' }, next: at + 1 }
  if (LIST_ITEM.test(line)) return takeList(lines, at)
  if (isTableRow(line) && isTableDivider(lines[at + 1])) return takeTable(lines, at)
  return QUOTE.test(line) ? takeQuote(lines, at) : null
}

export function parseBlocks(text: string): ChatBlock[] {
  const lines = text.split(/\r?\n/)
  const blocks: ChatBlock[] = []
  let paragraph: string[] = []
  const flush = (): void => {
    if (paragraph.length > 0) blocks.push({ kind: 'text', text: paragraph.join('\n') })
    paragraph = []
  }
  let at = 0
  while (at < lines.length) {
    const taken = takeSpecial(lines, at)
    if (taken) {
      flush()
      blocks.push(taken.block)
      at = taken.next
      continue
    }
    if (lines[at].trim() === '') flush()
    else paragraph.push(lines[at])
    at += 1
  }
  flush()
  return blocks
}

const CODE = /`([^`\n]+)`/g
const CODE_OR_BOLD = /`([^`\n]+)`|\*\*(?=[^\s*])((?:[^*\n]|\*(?!\*))+)(?<=\S)\*\*/g

function split(text: string, pattern: RegExp, style: 'plain' | 'bold'): InlinePart[] {
  const parts: InlinePart[] = []
  let last = 0
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) parts.push({ style, text: text.slice(last, match.index) })
    if (match[1] !== undefined) parts.push({ style: 'code', text: match[1] })
    else parts.push(...split(match[2], CODE, 'bold'))
    last = match.index + match[0].length
  }
  if (last < text.length) parts.push({ style, text: text.slice(last) })
  return parts
}

/** 한 덩어리 안의 굵은 글씨와 짧은 코드를 나눈다. 짝이 없는 기호는 글자 그대로 둔다. */
export function parseInline(text: string): InlinePart[] {
  return split(text, CODE_OR_BOLD, 'plain')
}
