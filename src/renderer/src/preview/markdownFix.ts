// AI가 쓴 마크다운에서 자주 어긋나는 표를, 보여 주기 전에 바로잡는다. (파일은 고치지 않는다)
// 빈 줄 없이 붙은 표, 빠졌거나 칸 수가 다른 가름줄(|---|), 칸이 넘치는 줄, 가름줄에 쓴 다른 줄표(— ─ ㅡ)
// 멀쩡한 마크다운은 한 글자도 바꾸지 않는다.
import type { TokenizerExtension } from 'marked'

/** 코드 묶음을 여는 줄. 목록이나 인용 안에 들여쓴 것도. (``` 뒤에 백틱이 또 있으면 한 줄 코드다) */
const FENCE_OPEN = /^[ \t]*((?:(?:[-*+>]|\d{1,3}[.)])[ \t]+)*)(`{3,}(?=[^`]*$)|~{3,})/
/** 닫는 줄. 뒤에 글이 없어야 한다 */
const FENCE_CLOSE = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/
/** 글을 쓴 그대로 두는 HTML 묶음 */
const RAW_OPEN = /^ {0,3}<(?:(?:pre|script|style|textarea)\b|!--)/i
const RAW_CLOSE = /<\/(?:pre|script|style|textarea)>|-->/i
/** 이보다 칸이 많으면 표로 바로잡지 않는다 (모든 줄을 가장 긴 줄에 맞추면 글이 몇백 배로 불어난다) */
const MAX_COLUMNS = 60
const DIVIDER = /^[\s|:\-–—─ㅡ]+$/
const DASH = /[-–—─ㅡ]/
/** 표준 가름줄의 한 칸 */
const DIVIDER_CELL = /^:?-+:?$/
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/
/** 표를 끝내는 줄: 제목·인용·목록·코드·HTML */
const BLOCK_START = /^ {0,3}(?:#{1,6}(?:\s|$)|>|(?:[-*+]|\d{1,9}[.)])\s|`{3}|~{3}|<)/

/** 줄마다 코드 묶음이나 그대로 두는 HTML 안인지 (여닫는 줄 포함) */
function findCode(lines: readonly string[]): boolean[] {
  let fence: { mark: string; isQuoted: boolean } | null = null
  let isRaw = false
  return lines.map((line) => {
    // 인용 안에서 연 코드는 인용이 끝나면 닫지 않아도 끝난다
    if (fence?.isQuoted && !/^\s*>/.test(line)) fence = null
    if (fence) {
      const close = FENCE_CLOSE.exec(line)?.[1]
      if (close && close[0] === fence.mark[0] && close.length >= fence.mark.length) fence = null
      return true
    }
    if (!isRaw) {
      const open = FENCE_OPEN.exec(line)
      if (open) fence = { mark: open[2], isQuoted: open[1].includes('>') }
      isRaw = !open && RAW_OPEN.test(line)
      if (!isRaw) return open !== null
    }
    isRaw = !RAW_CLOSE.test(line)
    return true
  })
}

/** 표의 한 줄을 칸으로. \| 와 (isPlain이 아니면) `코드` 안의 | 는 칸을 나누지 않는다. 표준은 코드 안의 | 에서도 나눈다 */
export function splitCells(line: string, isPlain = false): string[] {
  const cells: string[] = []
  let cell = ''
  let isCode = false
  for (let index = 0; index < line.length; index++) {
    const char = line[index]
    if (char === '\\' && line[index + 1] === '|') {
      cell += '\\|'
      index++
    } else if (char === '|' && !isCode) {
      cells.push(cell)
      cell = ''
    } else {
      if (char === '`' && !isPlain) isCode = !isCode && line.indexOf('`', index + 1) >= 0
      cell += char
    }
  }
  cells.push(cell)
  if (cells[0].trim() === '') cells.shift()
  if (cells.length > 0 && cells[cells.length - 1].trim() === '') cells.pop()
  return cells.map((text) => text.trim())
}

const isRow = (line: string | undefined): boolean => line !== undefined && line.trim().startsWith('|') && line.trim().length > 1
const isDivider = (line: string | undefined): boolean => line !== undefined && DIVIDER.test(line) && DASH.test(line) && line.includes('|')
const isStandardDivider = (line: string | undefined): boolean => line !== undefined && isDivider(line) && splitCells(line, true).every((cell) => DIVIDER_CELL.test(cell))

/** 표준 규칙으로도 칸을 잃지 않고 보이는 표 (모자란 칸은 알아서 채워진다) */
function isGoodTable(lines: readonly string[]): boolean {
  if (!isStandardDivider(lines[1])) return false
  const count = splitCells(lines[1], true).length
  return splitCells(lines[0], true).length === count && lines.slice(2).every((line) => splitCells(line, true).length <= count)
}

function dividerCell(cell: string | undefined): string {
  const text = (cell ?? '').trim()
  return `${text.startsWith(':') ? ':' : ''}---${text.length > 1 && text.endsWith(':') ? ':' : ''}`
}

function fixTable(lines: readonly string[]): string[] {
  const indent = /^\s*/.exec(lines[0])?.[0] ?? ''
  // 머리 바로 다음 줄만 가름줄이다. 그 아래의 | - | - | 는 내용이다
  const divider = isDivider(lines[1]) ? splitCells(lines[1]) : null
  const plainHead = splitCells(lines[0], true)
  const head = divider?.length === plainHead.length ? plainHead : splitCells(lines[0])
  const body = lines.slice(divider ? 2 : 1).map((line) => {
    const plain = splitCells(line, true)
    return plain.length === head.length ? plain : splitCells(line)
  })
  const count = body.reduce((most, row) => Math.max(most, row.length), head.length)
  if (count > MAX_COLUMNS) return [...lines]
  // 코드 안의 | 도 \| 로 써야 표준 규칙이 칸을 나누지 않는다
  const write = (cells: readonly string[]): string => `${indent}| ${Array.from({ length: count }, (_, column) => (cells[column] ?? '').replace(/\\?\|/g, '\\|')).join(' | ')} |`
  return [write(head), write(Array.from({ length: count }, (_, column) => dividerCell(divider?.[column]))), ...body.map(write)]
}

/** index에서 시작하는 표의 끝 줄. 표가 아니면 건너뛸 줄까지 */
function readTable(lines: readonly string[], isCode: readonly boolean[], index: number): { end: number; isTable: boolean } {
  const hasDivider = isStandardDivider(lines[index + 1]) && !isCode[index + 1] && lines[index].includes('|')
  if (!hasDivider && !isRow(lines[index])) return { end: index, isTable: false }
  // 가름줄이 있는 표는 | 로 시작하지 않는 줄도 이어진다
  const isNext = (line: string | undefined): boolean => isRow(line) || (hasDivider && line !== undefined && line.includes('|') && !BLOCK_START.test(line))
  let end = hasDivider ? index + 1 : index
  while (!isCode[end + 1] && isNext(lines[end + 1])) {
    end++
    // 표 바로 위에 붙은 | 줄은 보통 글이다: 가름줄 윗줄부터가 표다
    if (!hasDivider && end > index + 1 && /-{2}/.test(lines[end]) && isStandardDivider(lines[end])) return { end: end - 2, isTable: false }
  }
  if (end === index) return { end, isTable: false }
  if (hasDivider || isDivider(lines[index + 1])) return { end, isTable: true }
  // 가름줄도 없으면, 칸이 둘 이상이고 | 로 끝나는 줄이 이어질 때만 표로 본다
  const isTable = splitCells(lines[index]).length > 1 && [lines[index], lines[index + 1]].every((line) => line.trimEnd().endsWith('|'))
  return { end, isTable }
}

export function fixMarkdownTables(source: string): string {
  const lines = source.split(/\r?\n/)
  const isCode = findCode(lines)
  const result: string[] = []
  /** 지금 목록의 글이 시작하는 칸. 여기서 네 칸 더 들여쓰면 코드다 */
  let listIndent = 0
  for (let index = 0; index < lines.length; ) {
    const line = lines[index]
    const indent = /^[ \t]*/.exec(line)?.[0].replaceAll('\t', '    ').length ?? 0
    const item = LIST_ITEM.exec(line)
    if (item) listIndent = item[0].length
    else if (indent === 0 && line.trim() !== '' && !isCode[index]) listIndent = 0
    const { end, isTable } = isCode[index] || indent >= listIndent + 4 ? { end: index, isTable: false } : readTable(lines, isCode, index)
    const block = lines.slice(index, end + 1)
    if (!isTable) {
      result.push(...block)
      index = end + 1
      continue
    }
    const isGood = isGoodTable(block)
    const before = result.at(-1) ?? ''
    // 멀쩡한 표는 보통 글에 바로 붙어도 표로 보인다. 목록·HTML에 붙은 것만 떼어 낸다
    if (before.trim() !== '' && (!isGood || (indent === 0 && /^\s*<|^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]/.test(before)))) result.push('')
    for (const row of isGood ? block : fixTable(block)) result.push(row)
    // 바로 붙은 글이 표의 한 줄이 되지 않게
    const after = lines[end + 1] ?? ''
    if (after.trim() !== '' && (!isGood || !BLOCK_START.test(after))) result.push('')
    index = end + 1
  }
  return result.join('\n')
}

const BOX = /[\u2500-\u257f]/

/** 코드 표시 없이 글 사이에 그린 상자 그림을 코드로 감싼다. (감싸지 않으면 줄이 이어 붙어 그림이 무너진다) */
export function fenceBoxArt(source: string): string {
  const result: string[] = []
  let isInBox = false
  let isInTable = false
  let indent = ''
  const lines = source.split(/\r?\n/)
  const isCode = findCode(lines)
  // 칸에 ├ └ 를 쓴 표와 제목은 그림이 아니다
  const hasBox = (index: number): boolean => index < lines.length && !isCode[index] && BOX.test(lines[index]) && !/^[\s>]*\||^ {0,3}#{1,6}\s/.test(lines[index])
  for (const [index, line] of lines.entries()) {
    isInTable = line.includes('|') && (isInTable || isStandardDivider(lines[index + 1]))
    const isBox = !isInTable && (isInBox ? !isCode[index] && BOX.test(line) : hasBox(index))
    // 한 줄뿐인 선(───)은 그림이 아니다
    // 네 칸 넘게 들여쓴 줄은 이미 코드로 보인다
    if (isBox && !isInBox && !/^(?: {4}|\t)/.test(line) && hasBox(index + 1)) {
      indent = /^[ \t]*/.exec(line)?.[0] ?? ''
      result.push('', `${indent}\`\`\``)
      isInBox = true
    } else if (!isBox && isInBox) {
      result.push(`${indent}\`\`\``, '')
      isInBox = false
    }
    result.push(line)
  }
  if (isInBox) result.push(`${indent}\`\`\``)
  return result.join('\n')
}

const FRONT_MATTER = /^\ufeff?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/
const SETTING = /^["']?[\p{L}\p{N}_.-]+["']?[ \t]*:(?:\s|$)/u

/** 맨 앞의 설정 묶음(--- key: value ---)을 뺀다. 첫 줄이 가로줄일 뿐인 글은 그대로 둔다 */
export function dropFrontMatter(source: string): string {
  const match = FRONT_MATTER.exec(source)
  if (!match) return source
  const [first, ...rest] = match[1].split(/\r?\n/)
  const isSettings = SETTING.test(first) && rest.every((line) => line === '' || /^(?:\s|#|-\s)/.test(line) || SETTING.test(line))
  return isSettings ? source.slice(match[0].length) : source
}

/**
 * "**'강조'**는"처럼 기호로 끝난 굵은 글씨 바로 뒤에 한글이 붙으면 표준 규칙은 굵은 글씨로 보지 않는다. 한국어 글에서는 굵게 하려던 것이다.
 * (start를 두면 별표마다 남은 글을 끝까지 훑어 긴 글에서 멈춘다. 글은 어차피 별표에서 끊기므로 없어도 된다)
 */
export const strongBeforeHangul: TokenizerExtension = {
  name: 'strongBeforeHangul',
  level: 'inline',
  tokenizer(source) {
    const match = /^\*\*(?=\S)((?:[^*\n]|\*(?!\*))*[^\s*])\*\*(?=\p{Script=Hangul})/u.exec(source)
    // 백틱이 짝이 맞지 않으면 별표가 코드 안에 있는 것이다
    if (!match || match[1].split('`').length % 2 === 0) return undefined
    return { type: 'strong', raw: match[0], text: match[1], tokens: this.lexer.inlineTokens(match[1]) }
  }
}
