// 엑셀 파일(xlsx)을 화면에 그릴 표로 읽는다: 저장된 값(계산식의 결과 포함), 표시 형식, 글꼴·칸 색·맞춤·테두리, 합친 칸, 열 너비.
// 그래프·그림·조건부 서식은 읽지 않는다.
import { builtInFormat, formatCell, INDEXED_COLORS } from './cellFormat'
import { all, child, children, first, isBrokenXml, openOfficeZip, parseXml, relationsOf, themeColors, tinted, type OfficeZip } from './officeZip'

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
  /** 표시 형식이 정한 글자색 (음수는 빨강 등). 칸의 글자색보다 먼저다 */
  color?: string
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
  /** 파일이 중간에 잘려 읽은 데까지만 담았는지 */
  isDamaged?: boolean
}

export interface Workbook {
  /** 시트 이름들 */
  names: string[]
  styles: CellStyle[]
  /** 시트 하나를 읽는다 (고를 때 처음 읽고, 그 뒤로는 기억해 둔 것을 준다) */
  sheet(index: number): SheetData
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

function colorReader(zip: OfficeZip, styles: Document | null): ColorOf {
  const theme = themeColors(zip.xml('xl/theme/theme1.xml'))
  // 파일이 색 번호표를 바꿔 적었으면 그것을 쓴다
  const custom = children(first(styles, 'indexedColors'), 'rgbColor').map((item) => item.getAttribute('rgb')?.slice(-6))
  return (node) => {
    if (!node || node.getAttribute('auto') === '1') return undefined
    const [rgb, themed, indexed] = ['rgb', 'theme', 'indexed'].map((name) => node.getAttribute(name))
    const base = rgb ? rgb.slice(-6) : themed ? theme[THEME_ORDER[Number(themed)]] : indexed ? (custom[Number(indexed)] ?? INDEXED_COLORS[Number(indexed)]) : undefined
    return base && /^[0-9a-f]{6}$/i.test(base) ? `#${tinted(base, Number(node.getAttribute('tint') ?? 0))}` : undefined
  }
}

/** 칸 바탕색. 그라데이션은 첫 색으로 채운다 (비워 두면 흰 글씨가 흰 바탕에 묻힌다) */
function fillOf(fill: Element | undefined, colorOf: ColorOf): string | undefined {
  const pattern = child(fill, 'patternFill')
  if (pattern) return ['none', null].includes(pattern.getAttribute('patternType')) ? undefined : colorOf(child(pattern, 'fgColor'))
  return children(child(fill, 'gradientFill'), 'stop').map((stop) => colorOf(child(stop, 'color'))).find(Boolean)
}

function readStyles(zip: OfficeZip): { styles: CellStyle[]; formats: (string | undefined)[]; isDamaged: boolean } {
  const xml = zip.xml('xl/styles.xml')
  const sheet = xml?.documentElement
  const colorOf = colorReader(zip, xml)
  // 조건부 서식(dxfs) 안에도 numFmt가 있다. 번호가 같아도 다른 것이라 맨 위의 것만 읽는다
  const custom = new Map(children(child(sheet, 'numFmts'), 'numFmt').map((item) => [Number(item.getAttribute('numFmtId')), item.getAttribute('formatCode') ?? undefined]))
  const fonts = children(child(sheet, 'fonts'), 'font')
  const fills = children(child(sheet, 'fills'), 'fill')
  const borders = children(child(sheet, 'borders'), 'border')
  const isOn = (font: Element | undefined, name: string): boolean => {
    const mark = child(font, name)
    return !!mark && !['0', 'false'].includes(mark.getAttribute('val') ?? '1')
  }
  const formats: (string | undefined)[] = []
  const styles = children(child(sheet, 'cellXfs'), 'xf').map((xf): CellStyle => {
    const formatId = Number(xf.getAttribute('numFmtId') ?? 0)
    formats.push(custom.get(formatId) ?? builtInFormat(formatId))
    const font = fonts[Number(xf.getAttribute('fontId') ?? 0)]
    const border = borders[Number(xf.getAttribute('borderId') ?? 0)]
    const alignment = child(xf, 'alignment')
    const horizontal = alignment?.getAttribute('horizontal') ?? ''
    return {
      isBold: isOn(font, 'b'),
      isItalic: isOn(font, 'i'),
      isWrapped: alignment?.getAttribute('wrapText') === '1',
      color: colorOf(child(font, 'color')),
      fill: fillOf(fills[Number(xf.getAttribute('fillId') ?? 0)], colorOf),
      size: Number(child(font, 'sz')?.getAttribute('val') ?? 11),
      align: horizontal.startsWith('center') ? 'center' : horizontal === 'left' || horizontal === 'right' ? horizontal : undefined,
      borders: ['top', 'right', 'bottom', 'left'].filter((side) => child(border, side)?.getAttribute('style')).map((side) => side[0]).join('') || undefined
    }
  })
  return { styles, formats, isDamaged: isBrokenXml(xml) }
}

/** 글 (서식이 섞인 글도 이어 붙인다. 한자 읽는 법은 뺀다) */
const richText = (node: Element | undefined): string =>
  all(node, 't').filter((item) => item.parentElement?.localName !== 'rPh').map((item) => item.textContent ?? '').join('')

interface CellContext {
  /** 여러 칸이 함께 쓰는 글 (번호로 찾는다) */
  shared(index: number): string
  formats: readonly (string | undefined)[]
  is1904: boolean
  /** 함께 쓰는 글이나 모양 파일이 잘렸는지 */
  isDamaged: boolean
}

function readCell(node: Element, { shared, formats, is1904 }: CellContext): SheetCell {
  const style = Number(node.getAttribute('s') ?? 0)
  const type = node.getAttribute('t') ?? 'n'
  const value = child(node, 'v')?.textContent ?? ''
  const text = (content: string): SheetCell => ({ text: content, isNumber: false, style })
  // 값이 없는 칸은 빈칸 (0번 글로 읽지 않는다)
  if (type === 's') return text(value.trim() === '' ? '' : shared(Number(value)))
  if (type === 'inlineStr') return text(richText(child(node, 'is')))
  if (type === 'str' || type === 'e' || type === 'd') return text(value)
  if (type === 'b') return { text: value === '1' ? 'TRUE' : 'FALSE', isNumber: false, style }
  if (value === '' || !Number.isFinite(Number(value))) return text(value)
  return { ...formatCell(Number(value), formats[style], is1904), isNumber: true, style }
}

/** 처음부터 끝까지 가운데 보이는 것들 (숨긴 줄·열은 그리지 않으므로 합친 칸의 폭에서 뺀다) */
function shownBetween(from: number, to: number, isHidden: (at: number) => boolean): number[] {
  const shown: number[] = []
  for (let at = from; at <= to; at++) if (!isHidden(at)) shown.push(at)
  return shown
}

/**
 * 합친 칸: 대표 칸에 폭을 주고 나머지는 가린다. (rows를 고친다)
 * 폭은 보이는 줄·열만 세고, 첫 줄(열)이 숨겨졌으면 처음 보이는 줄(열)에 대표 칸을 둔다.
 * @param refs 'A1:B2' 같은 범위들
 * @param widths 열 너비. 0이면 숨긴 열
 */
export function applyMerges(rows: SheetData['rows'], refs: readonly string[], columns: number, widths: readonly (number | undefined)[]): void {
  let covered = 0
  for (const ref of refs) {
    const [from, to] = ref.split(':').map((part) => cellPosition(part))
    if (!from || !to || from[0] >= rows.length || from[1] >= columns) continue
    const [lastRow, lastColumn] = [Math.min(to[0], rows.length - 1), Math.min(to[1], columns - 1)]
    covered += Math.max(0, lastRow - from[0] + 1) * Math.max(0, lastColumn - from[1] + 1)
    if (covered > MAX_MERGED_CELLS) return
    const lead = rows[from[0]].cells[from[1]] ?? { text: '', isNumber: false, style: 0 }
    for (let row = from[0]; row <= lastRow; row++) {
      for (let column = from[1]; column <= lastColumn; column++) rows[row].cells[column] = { text: '', isNumber: false, style: lead.style, isCovered: true }
    }
    const shownRows = shownBetween(from[0], lastRow, (row) => rows[row].height === 0)
    const shownColumns = shownBetween(from[1], lastColumn, (column) => widths[column] === 0)
    if (shownRows.length > 0 && shownColumns.length > 0) rows[shownRows[0]].cells[shownColumns[0]] = { ...lead, colSpan: shownColumns.length, rowSpan: shownRows.length }
  }
}

/**
 * 시트의 글에서 한도 뒤의 줄을 잘라 낸다. 몇만 줄을 다 해석하면 화면이 멈추는데, 어차피 한도까지만 보인다.
 * (줄 뒤에 오는 합친 칸 등은 남긴다)
 */
export function cutRows(xml: string, max: number): { xml: string; isCut: boolean } {
  const opener = /<(?:[\w.-]+:)?row[\s/>]/g
  let count = 0
  for (let match = opener.exec(xml); match; match = opener.exec(xml)) {
    if (++count <= max) continue
    const closer = /<\/(?:[\w.-]+:)?sheetData\s*>/g
    closer.lastIndex = match.index
    const end = closer.exec(xml)
    return end ? { xml: xml.slice(0, match.index) + xml.slice(end.index), isCut: true } : { xml, isCut: false }
  }
  return { xml, isCut: false }
}

function readSheet(source: string | undefined, name: string, context: CellContext): SheetData {
  const cut = cutRows(source ?? '', MAX_SHEET_ROWS)
  const xml = source === undefined ? null : parseXml(cut.xml)
  const rows: SheetData['rows'] = []
  let columns = 0
  let isTruncated = cut.isCut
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
  applyMerges(rows, all(xml, 'mergeCell').map((merge) => merge.getAttribute('ref') ?? ''), columns, widths)
  return { name, widths, columns, rows, isTruncated, isDamaged: context.isDamaged || isBrokenXml(xml) }
}

export function readWorkbook(data: Uint8Array): Workbook {
  const zip = openOfficeZip(data)
  const book = zip.xml('xl/workbook.xml')
  if (!book) throw new Error('not a workbook')
  const relations = relationsOf(zip, 'xl/workbook.xml')
  const { styles, formats, isDamaged } = readStyles(zip)
  const strings = zip.xml('xl/sharedStrings.xml')
  // 글은 쓰이는 것만 그때그때 꺼낸다 (시트를 고를 때마다 다 읽지 않게)
  const items = children(first(strings, 'sst'), 'si')
  const texts: (string | undefined)[] = []
  const context: CellContext = {
    shared: (index) => (texts[index] ??= richText(items[index])),
    formats,
    is1904: ['1', 'true'].includes(first(book, 'workbookPr')?.getAttribute('date1904') ?? ''),
    isDamaged: isDamaged || isBrokenXml(strings)
  }
  const found = all(book, 'sheet')
    .filter((item) => !item.getAttribute('state')?.includes('idden'))
    .slice(0, MAX_SHEETS)
    .map((item) => ({ name: item.getAttribute('name') ?? '', path: relations.get([...item.attributes].find((attribute) => attribute.localName === 'id')?.value ?? '') ?? '' }))
  // 고른 시트만 읽는다: 한꺼번에 다 읽으면 큰 파일에서 화면이 몇 초씩 멈춘다
  const sheets = new Map<number, SheetData>()
  return {
    names: found.map((item) => item.name),
    styles,
    sheet(index) {
      const kept = sheets.get(index)
      if (kept) return kept
      const sheet = readSheet(zip.text(found[index].path), found[index].name, context)
      sheets.set(index, sheet)
      return sheet
    }
  }
}
