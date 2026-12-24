// 글자로 그린 표와 상자(┌─┐│└┘, +--+|)를 바로잡는다. AI는 한글이 두 칸을 차지하는 것을 자주 잘못 세어 선이 어긋난다.
// 파일은 고치지 않고 보여 줄 때만 맞춘다. 상자라고 확실히 알아본 것만 고치고, 나머지는 글자 폭만 맞춰 그린다.

/** 두 칸을 차지하는 글자: 한글, 한자·가나, 전각 기호, 그림 글자 */
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation}/u
/** 앞 글자에 붙어 자리를 차지하지 않는 글자 */
const ZERO = /\p{Mn}|\p{Cf}/u
const ANY_BOX = /[\u2500-\u257f]|^[ \t]*\+[-=+]{2,}\+[ \t]*$/m

const TOP_LEFT = '┌╔╭┏+'
const LEFT_EDGES = '├╠┣└╚╰┗┡┢'
const RIGHT_ENDS = '┐╗╮┓┤╣┫┘╝╯┛+'
const JOINTS = '┬┼┴╦╬╩╤╪╧┳╋┻╥╫╨+'
const WALLS = '│║┃|'
const LINES = '─═━-='

export const isWide = (char: string): boolean => WIDE.test(char)

export function displayWidth(text: string): number {
  let width = 0
  for (const char of text) width += ZERO.test(char) ? 0 : isWide(char) ? 2 : 1
  return width
}

export const hasBoxArt = (text: string): boolean => ANY_BOX.test(text)

const padTo = (text: string, width: number): string => text + ' '.repeat(Math.max(0, width - displayWidth(text)))

type Row =
  /** 가로줄: 왼쪽 끝, 사이 이음, 오른쪽 끝, 선 글자 */
  | { kind: 'line'; left: string; right: string; joints: string[]; fill: string }
  | { kind: 'cells'; wall: string; cells: string[] }

function readRow(text: string): Row | null {
  const chars = [...text]
  const [first, last] = [chars[0], chars.at(-1) ?? '']
  if (chars.length < 3) return null
  if ((TOP_LEFT + LEFT_EDGES).includes(first) && RIGHT_ENDS.includes(last)) {
    const inner = chars.slice(1, -1)
    if (!inner.every((char) => (LINES + JOINTS).includes(char))) return null
    return { kind: 'line', left: first, right: last, joints: inner.filter((char) => JOINTS.includes(char)), fill: inner.find((char) => LINES.includes(char)) ?? '─' }
  }
  if (WALLS.includes(first) && WALLS.includes(last)) return { kind: 'cells', wall: first, cells: chars.slice(1, -1).join('').split(first) }
  return null
}

/** 이음과 세로선이 놓인 자리 (두 칸 글자를 세어서) */
function edgesOf(line: string, row: Row): string {
  const edges: number[] = []
  let width = 0
  for (const char of line) {
    if (row.kind === 'line' ? JOINTS.includes(char) : char === row.wall) edges.push(width)
    width += displayWidth(char)
  }
  // 가로줄의 양 끝(+)과 세로줄의 양 끝은 빼고 안쪽만
  return edges.filter((edge) => edge > 0 && edge < width - 1).join()
}

/** 폭과 안쪽 선이 이미 맞는지 */
function isAligned(lines: readonly string[], rows: readonly Row[], isTable: boolean): boolean {
  if (new Set(lines.map(displayWidth)).size > 1) return false
  if (!isTable) return true
  return new Set(lines.map((line, index) => edgesOf(line, rows[index])).filter((edges) => edges !== '')).size <= 1
}

/** 한 상자(첫 줄 ┌─┐ ~ 끝 줄 └─┘)를 맞춘다. 모양을 알 수 없으면 null */
function alignBox(lines: readonly string[]): string[] | null {
  const texts = lines.map((line) => line.trim())
  const rows = texts.map(readRow)
  if (rows.some((row) => row === null)) return null
  const known = rows as Row[]
  const columns = Math.max(...known.map((row) => (row.kind === 'line' ? row.joints.length + 1 : 1)))
  // 칸 수가 줄마다 같아야 표다. 아니면(상자 안에 또 상자가 있거나 글에 | 가 들어 있으면) 한 칸짜리 상자로 보고 오른쪽 끝만 맞춘다.
  const isTable = columns > 1 && known.every((row) => (row.kind === 'line' ? row.joints.length === 0 || row.joints.length === columns - 1 : row.cells.length === columns || row.cells.length === 1))
  // 이미 맞는 것은 그대로 둔다 (오른쪽에 맞춘 숫자가 왼쪽으로 붙지 않게)
  if (isAligned(texts, known, isTable)) return texts
  const cellsOf = (row: Extract<Row, { kind: 'cells' }>): string[] => (isTable && row.cells.length === columns ? row.cells.map((cell) => ` ${cell.trim()} `) : [row.cells.join(row.wall).trimEnd() + ' '])
  const count = isTable ? columns : 1
  const widths = Array.from({ length: count }, (_, column) =>
    Math.max(3, ...known.map((row) => (row.kind === 'cells' && (count === 1 || row.cells.length === count) ? displayWidth(cellsOf(row)[column] ?? '') : 0)))
  )
  // 한 칸짜리 상자는 원래 너비보다 좁히지 않는다. (안쪽 그림의 여백을 지킨다)
  if (count === 1) widths[0] = Math.max(widths[0], ...lines.filter((_, index) => known[index].kind === 'line').map((line) => displayWidth(line.trim()) - 2))
  const total = widths.reduce((sum, width) => sum + width, 0) + count - 1
  // 표 전체를 가로지르는 제목 칸이 더 넓으면 마지막 칸을 늘린다
  const spanning = Math.max(0, ...known.map((row) => (row.kind === 'cells' && count > 1 && row.cells.length === 1 ? displayWidth(cellsOf(row)[0]) : 0)))
  if (spanning > total) widths[count - 1] += spanning - total
  const full = Math.max(total, spanning)
  return known.map((row) => {
    if (row.kind === 'line') {
      const joints = row.joints.length === count - 1 && count > 1 ? row.joints : null
      const inner = joints ? widths.map((width, column) => row.fill.repeat(width) + (joints[column] ?? '')).join('') : row.fill.repeat(full)
      return row.left + inner + row.right
    }
    const cells = cellsOf(row)
    return row.wall + (cells.length === count && count > 1 ? cells.map((cell, column) => padTo(cell, widths[column])).join(row.wall) : padTo(cells[0], full)) + row.wall
  })
}

const startsBox = (line: string): boolean => {
  const row = readRow(line.trim())
  return row?.kind === 'line' && TOP_LEFT.includes(row.left)
}
const endsBox = (line: string): boolean => {
  const row = readRow(line.trim())
  return row?.kind === 'line' && '└╚╰┗+'.includes(row.left)
}

/** 글 안의 상자들을 찾아 맞춘다. (줄마다 상자 하나인 것만: 옆으로 나란한 상자는 건드리지 않는다) */
export function alignBoxArt(text: string): string {
  if (!hasBoxArt(text)) return text
  const lines = text.split('\n')
  const result: string[] = []
  for (let index = 0; index < lines.length; ) {
    if (!startsBox(lines[index])) {
      result.push(lines[index++])
      continue
    }
    // 닫히는 줄까지. +--+ 는 가로줄이 모두 같은 모양이라, 이어진 줄의 마지막 것이 닫는 줄이다
    const isPlus = lines[index].trim().startsWith('+')
    let last = index
    let end = index
    while (last + 1 < lines.length && (end === index || isPlus) && readRow(lines[last + 1].trim())) {
      last++
      if (endsBox(lines[last])) end = last
    }
    const box = end > index ? alignBox(lines.slice(index, end + 1)) : null
    if (!box) {
      // 이 이어진 줄에는 닫힌 상자가 없다: 한꺼번에 넘긴다 (한 줄씩 다시 살피면 긴 글에서 느려진다)
      const next = Math.max(end, last)
      result.push(...lines.slice(index, next + 1))
      index = next + 1
      continue
    }
    const indent = /^\s*/.exec(lines[index])?.[0] ?? ''
    result.push(...box.map((line) => indent + line))
    index = end + 1
  }
  return result.join('\n')
}

/** 두 칸 글자와 보통 글자로 나눈다. (두 칸 글자는 정확히 두 칸 폭으로 그려야 선이 맞는다) */
export function widthRuns(text: string): { text: string; isWide: boolean }[] {
  const runs: { text: string; isWide: boolean }[] = []
  for (const char of text) {
    const wide = isWide(char)
    const last = runs.at(-1)
    if (last && !wide && !last.isWide) last.text += char
    else runs.push({ text: char, isWide: wide })
  }
  return runs
}
