// AI가 쓴 마크다운에서 자주 어긋나는 표를, 보여 주기 전에 바로잡는다. (파일은 고치지 않는다)
// 빈 줄 없이 붙은 표, 빠졌거나 칸 수가 다른 가름줄(|---|), 칸이 모자라거나 넘치는 줄, 가름줄에 쓴 다른 줄표(— ─ ㅡ)

/** 코드 묶음의 시작·끝. 목록이나 인용 안에 들여쓴 것도 */
const FENCE = /^[ \t]*(?:(?:[-*+>]|\d{1,3}[.)])[ \t]+)*(`{3,}|~{3,})/
/** 이보다 칸이 많으면 표로 바로잡지 않는다 (모든 줄을 가장 긴 줄에 맞추면 글이 몇백 배로 불어난다) */
const MAX_COLUMNS = 60
const DIVIDER = /^[\s|:\-–—─ㅡ]+$/
const DASH = /[-–—─ㅡ]/

/** 표의 한 줄을 칸으로. \| 와 `코드` 안의 | 는 칸을 나누지 않는다. */
export function splitCells(line: string): string[] {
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
      if (char === '`') isCode = !isCode && line.indexOf('`', index + 1) >= 0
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

function dividerCell(cell: string | undefined): string {
  const text = (cell ?? '').trim()
  return `${text.startsWith(':') ? ':' : ''}---${text.length > 1 && text.endsWith(':') ? ':' : ''}`
}

function fixTable(lines: readonly string[]): string[] {
  const indent = /^\s*/.exec(lines[0])?.[0].slice(0, 3) ?? ''
  const divider = isDivider(lines[1]) ? splitCells(lines[1]) : []
  const body = (isDivider(lines[1]) ? lines.slice(2) : lines.slice(1)).filter((line) => !isDivider(line)).map(splitCells)
  const head = splitCells(lines[0])
  const count = body.reduce((most, row) => Math.max(most, row.length), head.length)
  if (count > MAX_COLUMNS) return [...lines]
  const write = (cells: readonly string[]): string => `${indent}| ${Array.from({ length: count }, (_, column) => cells[column] ?? '').join(' | ')} |`
  return [write(head), write(Array.from({ length: count }, (_, column) => dividerCell(divider[column]))), ...body.map(write)]
}

export function fixMarkdownTables(source: string): string {
  const lines = source.split(/\r?\n/)
  const result: string[] = []
  let fence: string | null = null
  for (let index = 0; index < lines.length; ) {
    const line = lines[index]
    const mark = FENCE.exec(line)?.[1]
    if (mark && (fence === null || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence === null ? mark : null
    let end = index
    if (fence === null && isRow(line)) while (isRow(lines[end + 1])) end++
    // 한 줄뿐이거나, 가름줄도 없이 칸이 하나뿐이면 표가 아니다
    if (end === index || (!isDivider(lines[index + 1]) && splitCells(line).length < 2)) {
      result.push(line)
      index++
      continue
    }
    if (result.length > 0 && result[result.length - 1].trim() !== '') result.push('')
    result.push(...fixTable(lines.slice(index, end + 1)))
    if (lines[end + 1]?.trim()) result.push('')
    index = end + 1
  }
  return result.join('\n')
}

const BOX = /[\u2500-\u257f]/

/** 코드 표시 없이 글 사이에 그린 상자 그림을 코드로 감싼다. (감싸지 않으면 줄이 이어 붙어 그림이 무너진다) */
export function fenceBoxArt(source: string): string {
  const result: string[] = []
  let fence: string | null = null
  let isInBox = false
  let indent = ''
  const lines = source.split(/\r?\n/)
  for (const [index, line] of lines.entries()) {
    const mark = FENCE.exec(line)?.[1]
    if (mark && (fence === null || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence === null ? mark : null
    const isBox = fence === null && BOX.test(line)
    // 한 줄뿐인 선(───)은 그림이 아니다
    // 네 칸 넘게 들여쓴 줄은 이미 코드로 보인다
    if (isBox && !isInBox && !/^(?: {4}|\t)/.test(line) && BOX.test(lines[index + 1] ?? '')) {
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
