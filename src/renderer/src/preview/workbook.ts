// 엑셀 파일(xlsx)을 화면에 그릴 표로 읽는다: 저장된 값(계산식의 결과 포함), 표시 형식, 글꼴·칸 색·맞춤·테두리, 합친 칸, 열 너비.
// 그래프·그림·조건부 서식은 읽지 않는다.
import { builtInFormat, formatNumber } from './cellFormat'
import { all, child, children, first, openOfficeZip, relationsOf, themeColors, tinted, type OfficeZip } from './officeZip'

export interface CellStyle {
  isBold?: boolean
  isItalic?: boolean
  isWrapped?: boolean
  color?: string
  fill?: string
  /** 글자 크기 (pt) */
  size?: number
  align?: 'left' | 'center' | 'right'
  /** 선이 있는 쪽 (t r b l) */
  borders?: string
}

export interface SheetCell {
  text: string
  isNumber: boolean
  /** Workbook.styles의 번호 */
  style: number
  colSpan?: number
  rowSpan?: number
  /** 다른 칸에 합쳐져 그리지 않는다 */
  isCovered?: boolean
}

export interface SheetData {
  name: string
  /** 열 너비 (px). 없는 열은 기본 너비 */
  widths: (number | undefined)[]
  columns: number
  rows: { height?: number; cells: (SheetCell | undefined)[] }[]
  /** 너무 많아 뺀 줄이 있는지 */
  isTruncated: boolean
}

export interface Workbook {
  sheets: SheetData[]
  styles: CellStyle[]
}

export const MAX_SHEET_ROWS = 3000
export const MAX_SHEET_COLUMNS = 120
const MAX_SHEETS = 60
/** 합친 칸으로 덮는 칸 수의 한도 */
const MAX_MERGED_CELLS = 200_000
const PX_PER_CHAR = 7
const MAX_COLUMN_PX = 2000
const PX_PER_POINT = 96 / 72
const THEME_ORDER = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']
/** 옛 색 번호 가운데 자주 나오는 것 */
const INDEXED: Record<number, string> = {
  0: '000000', 1: 'ffffff', 2: 'ff0000', 3: '00ff00', 4: '0000ff', 5: 'ffff00', 6: 'ff00ff', 7: '00ffff', 8: '000000', 9: 'ffffff', 10: 'ff0000', 11: '00ff00', 12: '0000ff', 13: 'ffff00', 22: 'c0c0c0', 23: '808080',
  26: 'ffffcc', 27: 'ccffff', 31: 'ccccff', 41: 'ccffff', 42: 'ccffcc', 43: 'ffff99', 44: '99ccff', 45: 'ff99cc', 46: 'cc99ff', 47: 'ffcc99', 55: '969696'
}

/** 'AB12' → [11, 27] (0부터: 줄, 열) */
export function cellPosition(reference: string): [number, number] | null {
  const match = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/.exec(reference)
  if (!match) return null
  return [Number(match[2]) - 1, [...match[1]].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1]
}

export function columnName(index: number): string {
  let name = ''
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) name = String.fromCharCode(65 + ((rest - 1) % 26)) + name
  return name
}

type ColorOf = (node: Element | undefined) => string | undefined

function colorReader(zip: OfficeZip): ColorOf {
  const theme = themeColors(zip.xml('xl/theme/theme1.xml'))
  return (node) => {
    if (!node || node.getAttribute('auto') === '1') return undefined
    const [rgb, themed, indexed] = ['rgb', 'theme', 'indexed'].map((name) => node.getAttribute(name))
    const base = rgb ? rgb.slice(-6) : themed ? theme[THEME_ORDER[Number(themed)]] : indexed ? INDEXED[Number(indexed)] : undefined
    return base && /^[0-9a-f]{6}$/i.test(base) ? `#${tinted(base, Number(node.getAttribute('tint') ?? 0))}` : undefined
  }
}

function readStyles(zip: OfficeZip): { styles: CellStyle[]; formats: (string | undefined)[] } {
  const xml = zip.xml('xl/styles.xml')
  const colorOf = colorReader(zip)
  const custom = new Map(all(xml, 'numFmt').map((item) => [Number(item.getAttribute('numFmtId')), item.getAttribute('formatCode') ?? undefined]))
  const fonts = children(first(xml, 'fonts'), 'font')
  const fills = children(first(xml, 'fills'), 'fill')
  const borders = children(first(xml, 'borders'), 'border')
  const isOn = (font: Element | undefined, name: string): boolean => {
    const mark = child(font, name)
    return !!mark && !['0', 'false'].includes(mark.getAttribute('val') ?? '1')
  }
  const formats: (string | undefined)[] = []
  const styles = children(first(xml, 'cellXfs'), 'xf').map((xf): CellStyle => {
    const formatId = Number(xf.getAttribute('numFmtId') ?? 0)
    formats.push(custom.get(formatId) ?? builtInFormat(formatId))
    const font = fonts[Number(xf.getAttribute('fontId') ?? 0)]
    const pattern = child(fills[Number(xf.getAttribute('fillId') ?? 0)], 'patternFill')
    const border = borders[Number(xf.getAttribute('borderId') ?? 0)]
    const alignment = child(xf, 'alignment')
    const horizontal = alignment?.getAttribute('horizontal') ?? ''
    const isFilled = pattern && !['none', null].includes(pattern.getAttribute('patternType'))
    return {
      isBold: isOn(font, 'b'),
      isItalic: isOn(font, 'i'),
      isWrapped: alignment?.getAttribute('wrapText') === '1',
      color: colorOf(child(font, 'color')),
      fill: isFilled ? colorOf(child(pattern, 'fgColor')) : undefined,
      size: Number(child(font, 'sz')?.getAttribute('val') ?? 11),
      align: horizontal.startsWith('center') ? 'center' : horizontal === 'left' || horizontal === 'right' ? horizontal : undefined,
      borders: ['top', 'right', 'bottom', 'left'].filter((side) => child(border, side)?.getAttribute('style')).map((side) => side[0]).join('') || undefined
    }
  })
  return { styles, formats }
}

/** 글 (서식이 섞인 글도 이어 붙인다. 한자 읽는 법은 뺀다) */
const richText = (node: Element | undefined): string =>
  all(node, 't').filter((item) => item.parentElement?.localName !== 'rPh').map((item) => item.textContent ?? '').join('')

interface CellContext {
  shared: readonly string[]
  formats: readonly (string | undefined)[]
  is1904: boolean
}

function readCell(node: Element, { shared, formats, is1904 }: CellContext): SheetCell {
  const style = Number(node.getAttribute('s') ?? 0)
  const type = node.getAttribute('t') ?? 'n'
  const value = child(node, 'v')?.textContent ?? ''
  const text = (content: string): SheetCell => ({ text: content, isNumber: false, style })
  if (type === 's') return text(shared[Number(value)] ?? '')
  if (type === 'inlineStr') return text(richText(child(node, 'is')))
  if (type === 'str' || type === 'e' || type === 'd') return text(value)
  if (type === 'b') return { text: value === '1' ? 'TRUE' : 'FALSE', isNumber: false, style }
  if (value === '' || !Number.isFinite(Number(value))) return text(value)
  return { text: formatNumber(Number(value), formats[style], is1904), isNumber: true, style }
}

/** 합친 칸: 첫 칸에 폭을 주고 나머지는 가린다 */
function applyMerges(rows: SheetData['rows'], xml: Document | null, columns: number): void {
  let covered = 0
  for (const merge of all(xml, 'mergeCell')) {
    const [from, to] = (merge.getAttribute('ref') ?? '').split(':').map((part) => cellPosition(part))
    if (!from || !to || from[0] >= rows.length || from[1] >= columns) continue
    const [lastRow, lastColumn] = [Math.min(to[0], rows.length - 1), Math.min(to[1], columns - 1)]
    covered += Math.max(0, lastRow - from[0] + 1) * Math.max(0, lastColumn - from[1] + 1)
    if (covered > MAX_MERGED_CELLS) return
    const lead = rows[from[0]].cells[from[1]] ?? { text: '', isNumber: false, style: 0 }
    for (let row = from[0]; row <= lastRow; row++) {
      for (let column = from[1]; column <= lastColumn; column++) rows[row].cells[column] = { text: '', isNumber: false, style: lead.style, isCovered: true }
    }
    rows[from[0]].cells[from[1]] = { ...lead, colSpan: lastColumn - from[1] + 1, rowSpan: lastRow - from[0] + 1 }
  }
}

function readSheet(xml: Document | null, name: string, context: CellContext): SheetData {
  const rows: SheetData['rows'] = []
  let columns = 0
  let isTruncated = false
  for (const node of children(first(xml, 'sheetData'), 'row')) {
    const at = Number(node.getAttribute('r') ?? rows.length + 1) - 1
    if (at >= MAX_SHEET_ROWS) {
      isTruncated = true
      break
    }
    while (rows.length <= at) rows.push({ cells: [] })
    const height = node.getAttribute('hidden') === '1' ? 0 : Number(node.getAttribute('ht') ?? Number.NaN) * PX_PER_POINT
    if (!Number.isNaN(height)) rows[at].height = height
    let next = 0
    for (const cell of children(node, 'c')) {
      const column = cellPosition(cell.getAttribute('r') ?? '')?.[1] ?? next
      next = column + 1
      if (column >= MAX_SHEET_COLUMNS) isTruncated = true
      else rows[at].cells[column] = readCell(cell, context)
    }
    columns = Math.max(columns, Math.min(next, MAX_SHEET_COLUMNS))
  }
  const widths: (number | undefined)[] = []
  for (const item of children(first(xml, 'cols'), 'col')) {
    const width = item.getAttribute('hidden') === '1' ? 0 : Math.round(Number(item.getAttribute('width') ?? 8.43) * PX_PER_CHAR + 5)
    const [start, end] = ['min', 'max'].map((name) => Math.min(MAX_SHEET_COLUMNS, Math.max(1, Math.trunc(Number(item.getAttribute(name))) || 1)))
    for (let column = start - 1; column < end; column++) widths[column] = Number.isFinite(width) ? Math.min(MAX_COLUMN_PX, Math.max(0, width)) : undefined
  }
  applyMerges(rows, xml, columns)
  return { name, widths, columns, rows, isTruncated }
}

export function readWorkbook(data: Uint8Array): Workbook {
  const zip = openOfficeZip(data)
  const book = zip.xml('xl/workbook.xml')
  if (!book) throw new Error('not a workbook')
  const relations = relationsOf(zip, 'xl/workbook.xml')
  const { styles, formats } = readStyles(zip)
  const context: CellContext = {
    shared: children(first(zip.xml('xl/sharedStrings.xml'), 'sst'), 'si').map(richText),
    formats,
    is1904: ['1', 'true'].includes(first(book, 'workbookPr')?.getAttribute('date1904') ?? '')
  }
  const sheets = all(book, 'sheet')
    .filter((item) => !item.getAttribute('state')?.includes('idden'))
    .slice(0, MAX_SHEETS)
    .map((item) => {
      const id = [...item.attributes].find((attribute) => attribute.localName === 'id')?.value ?? ''
      return readSheet(zip.xml(relations.get(id) ?? ''), item.getAttribute('name') ?? '', context)
    })
  return { sheets, styles }
}
