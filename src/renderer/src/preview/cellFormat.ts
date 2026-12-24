// 엑셀 칸의 숫자를 정해 둔 모양(표시 형식)대로 글로 바꾼다. 다루지 못하는 형식(분수 등)은 반쯤 바꾸지 않고 숫자 그대로 보인다.

/** 번호만 적는 기본 형식 (한국어 엑셀 기준) */
const BUILT_IN: Record<number, string> = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm',
  27: 'yyyy"年" m"月" d"日"', 28: 'mm-dd', 29: 'mm-dd', 30: 'mm-dd-yy', 31: 'yyyy"년" m"월" d"일"', 32: 'h"시" mm"분"', 33: 'h"시" mm"분" ss"초"',
  34: 'yyyy-mm-dd', 35: 'yyyy-mm-dd', 36: 'yyyy"年" m"月" d"日"',
  37: '#,##0_ ;\\-#,##0\\ ', 38: '#,##0_ ;[Red]\\-#,##0\\ ', 39: '#,##0.00_ ;\\-#,##0.00\\ ', 40: '#,##0.00_ ;[Red]\\-#,##0.00\\ ',
  41: '_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-', 42: '_-"₩"* #,##0_-;\\-"₩"* #,##0_-;_-"₩"* "-"_-;_-@_-',
  43: '_-* #,##0.00_-;\\-* #,##0.00_-;_-* "-"??_-;_-@_-', 44: '_-"₩"* #,##0.00_-;\\-"₩"* #,##0.00_-;_-"₩"* "-"??_-;_-@_-',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0', 49: '@',
  50: 'yyyy"年" m"月" d"日"', 51: 'mm-dd', 52: 'yyyy-mm-dd', 53: 'yyyy-mm-dd', 54: 'mm-dd', 55: 'yyyy-mm-dd', 56: 'yyyy-mm-dd', 57: 'yyyy"年" m"月" d"日"', 58: 'mm-dd'
}

/** 엑셀의 옛 색 번호 64개 (0~63) */
export const INDEXED_COLORS: readonly string[] = (
  '000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff ' +
  '800000 008000 000080 808000 800080 008080 c0c0c0 808080 9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff ' +
  '000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff 00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99 ' +
  '3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333'
).split(' ')

const NAMED_COLORS: Record<string, string> = { black: '000000', blue: '0000ff', cyan: '00ffff', green: '00ff00', magenta: 'ff00ff', red: 'ff0000', white: 'ffffff', yellow: 'ffff00' }
const DAY_MS = 86_400_000
const DAY_SECONDS = 86_400
/** 9999년 12월 31일. 이보다 큰 날짜는 엑셀도 보이지 못한다 */
const MAX_DATE_SERIAL = 2_958_465
const NOT_A_DATE = '#######'
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']
const WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MAX_PLAIN_DIGITS = 11
/** 엑셀이 지키는 숫자의 자릿수 (이보다 뒤는 계산 오차) */
const EXCEL_DIGITS = 15
const MAX_DECIMALS = 20

export const builtInFormat = (id: number): string | undefined => BUILT_IN[id]

type Token =
  | { kind: 'text'; text: string }
  /** 자리 (0 # ?) */
  | { kind: 'digit'; text: string }
  /** . , % @ / 등 뜻이 쓰임새에 따라 갈리는 글자 */
  | { kind: 'mark'; text: string }
  | { kind: 'general'; text: string }
  /** E+ E- */
  | { kind: 'exponent'; text: string }
  /** y m d h s a(요일) n(오전·오후), 대문자는 하루를 넘겨 세는 [h] [m] [s] */
  | { kind: 'date'; text: string; unit: string; size: number; decimals: number }

interface Section {
  tokens: Token[]
  color?: string
  /** [>=100] 처럼 적은 조건 */
  test?: (value: number) => boolean
  kind: 'number' | 'date' | 'text' | 'unknown'
}

const TOKEN = /"([^"]*)"?|\\(.)|_.|\*.|\[([^\]]*)\]|(general)|(am\/pm|a\/p)|([0#?])|(e[+-])|(y+|m+|d+|h+|a{3,4})|(s+)(?:\.(0+))?|([\s\S])/gi
const COMPARE: Record<string, (value: number, limit: number) => boolean> = {
  '=': (value, limit) => value === limit,
  '<>': (value, limit) => value !== limit,
  '<': (value, limit) => value < limit,
  '<=': (value, limit) => value <= limit,
  '>': (value, limit) => value > limit,
  '>=': (value, limit) => value >= limit
}

/** 대괄호 안: 색, 조건, 통화 기호, 하루를 넘겨 세는 시간 */
function readBracket(inside: string, section: Section): void {
  const elapsed = /^(h+|m+|s+)$/i.exec(inside)
  const compare = /^(<=|>=|<>|=|<|>)\s*(-?\d+(?:\.\d+)?)$/.exec(inside)
  const numbered = /^color\s*(\d+)$/i.exec(inside)
  if (elapsed) section.tokens.push({ kind: 'date', text: '', unit: inside[0].toUpperCase(), size: inside.length, decimals: 0 })
  else if (compare) section.test = (value) => COMPARE[compare[1]](value, Number(compare[2]))
  else if (inside.startsWith('$')) section.tokens.push({ kind: 'text', text: inside.slice(1).split('-')[0] })
  else if (numbered) section.color = INDEXED_COLORS[Number(numbered[1]) + 7] ?? section.color
  else section.color = NAMED_COLORS[inside.toLowerCase()] ?? section.color
}

function readSection(source: string): Section {
  const section: Section = { tokens: [], kind: 'number' }
  for (const match of source.matchAll(TOKEN)) {
    const [all, quoted, escaped, bracket, general, noon, digit, exponent, date, seconds, decimals, other] = match
    if (quoted !== undefined || escaped !== undefined) section.tokens.push({ kind: 'text', text: quoted ?? escaped })
    else if (bracket !== undefined) readBracket(bracket, section)
    else if (general) section.tokens.push({ kind: 'general', text: all })
    else if (noon) section.tokens.push({ kind: 'date', text: all, unit: 'n', size: all.length, decimals: 0 })
    else if (digit) section.tokens.push({ kind: 'digit', text: digit })
    else if (exponent) section.tokens.push({ kind: 'exponent', text: all })
    else if (date) section.tokens.push({ kind: 'date', text: all, unit: date[0].toLowerCase(), size: date.length, decimals: 0 })
    else if (seconds) section.tokens.push({ kind: 'date', text: all, unit: 's', size: seconds.length, decimals: decimals?.length ?? 0 })
    else if (other !== undefined) section.tokens.push(/[.,%@/]/.test(other) ? { kind: 'mark', text: other } : { kind: 'text', text: other })
    // 폭 맞추기(_x)와 채우기(*x)는 버린다
  }
  const has = (kind: Token['kind'], text?: string): boolean => section.tokens.some((token) => token.kind === kind && (text === undefined || token.text === text))
  const isDate = has('date')
  const isFraction = has('digit') && has('mark', '/')
  if (has('mark', '@')) section.kind = 'text'
  else if (isDate) section.kind = has('digit') || has('general') || has('exponent') ? 'unknown' : 'date'
  else if (isFraction || (has('general') && has('digit'))) section.kind = 'unknown'
  return section
}

/** 따옴표·대괄호 밖의 ; 에서 나눈다 */
function splitSections(format: string): string[] {
  const parts = format.match(/(?:"[^"]*"?|\\.|_.|\*.|\[[^\]]*\]|[^;])*/g) ?? [format]
  // 빈 글 조각은 ; 다음마다 하나씩 따라온다
  return parts.filter((part, index) => part !== '' || index === 0 || parts[index - 1] === '')
}

/** 형식마다 한 번만 읽는다 (칸마다 읽으면 숫자가 많은 표가 느려진다) */
const parsed = new Map<string, Section[]>()

function sectionsOf(format: string): Section[] {
  let sections = parsed.get(format)
  if (!sections) {
    sections = splitSections(format).map(readSection)
    parsed.set(format, sections)
  }
  return sections
}

export const isDateFormat = (format: string): boolean => sectionsOf(format)[0]?.kind === 'date'

/** 값에 맞는 구역: 조건이 적혀 있으면 조건으로, 없으면 양수;음수;0 순서 */
function chooseSection(all: readonly Section[], value: number): Section {
  // 글에 쓰는 마지막 구역(@)은 숫자에 쓰지 않는다
  const sections = all.length > 1 && all[all.length - 1].kind === 'text' ? all.slice(0, -1) : all
  const [first, second, third] = sections
  if (first.test || second?.test) {
    if (first.test ? first.test(value) : value > 0) return first
    if (!second) return first
    if (second.test ? second.test(value) : value < 0) return second
    return third ?? second
  }
  if (value < 0) return second ?? first
  return value === 0 ? (third ?? first) : first
}

/** 엑셀처럼 15자리까지만 믿고 반올림한다 (0.285 × 100 = 28.499999… 를 28.5로 보고 29로) */
function rounded(value: number, decimals: number): string | null {
  const clean = Number(value.toPrecision(EXCEL_DIGITS))
  const text = String(clean)
  const places = Math.min(MAX_DECIMALS, decimals)
  const result = text.includes('e') ? clean.toFixed(places) : Number(`${Math.round(Number(`${text}e${places}`))}e-${places}`).toFixed(places)
  return /^\d+(\.\d+)?$/.test(result) ? result : null
}

function plainNumber(value: number): string {
  const text = Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(MAX_PLAIN_DIGITS)))
  const power = /^(.+)e([+-])(\d+)$/.exec(text)
  return power ? `${power[1]}E${power[2]}${power[3].padStart(2, '0')}` : text
}

interface NumberShape {
  /** 소수점 자리 (없으면 -1) */
  point: number
  /** 천 단위 쉼표를 찍는지 */
  isGrouped: boolean
  /** 자리 뒤에 붙어 천 단위로 줄이는 쉼표들의 자리 */
  scales: Set<number>
  /** 형식에 적힌 천 단위 쉼표들의 자리 (그대로 쓰지 않는다) */
  groupers: Set<number>
  wholes: number[]
  decimals: number[]
}

function shapeOf(tokens: readonly Token[]): NumberShape {
  const digits = tokens.flatMap((token, index) => (token.kind === 'digit' ? [index] : []))
  const firstPoint = tokens.findIndex((token) => token.kind === 'mark' && token.text === '.')
  const point = firstPoint >= 0 && (digits.length === 0 || digits.some((index) => index > firstPoint) || digits.some((index) => index < firstPoint)) ? firstPoint : -1
  const wholes = digits.filter((index) => point < 0 || index < point)
  const decimals = digits.filter((index) => point >= 0 && index > point)
  const scales = new Set<number>()
  const groupers = new Set<number>()
  tokens.forEach((token, index) => {
    if (token.kind !== 'mark' || token.text !== ',') return
    const previous = tokens[index - 1]
    const part = point >= 0 && index > point ? decimals : wholes
    if (previous?.kind !== 'digit' && !scales.has(index - 1)) return
    if (!part.some((at) => at > index)) scales.add(index)
    else if (part === wholes) groupers.add(index)
  })
  return { point, isGrouped: groupers.size > 0, scales, groupers, wholes, decimals }
}

/** 정수 부분의 숫자를 오른쪽 자리부터 채운다. 자리보다 길면 맨 왼쪽 자리에 몰아 넣는다. */
function fillWhole(tokens: readonly Token[], { wholes, isGrouped }: NumberShape, whole: string): Map<number, string> {
  const filled = new Map<number, string>()
  wholes.forEach((at, order) => {
    const fromRight = wholes.length - 1 - order
    const end = whole.length - fromRight
    const own = order === 0 ? whole.slice(0, Math.max(0, end)) : end > 0 ? whole[end - 1] : ''
    const padded = own || (tokens[at].text === '0' ? '0' : tokens[at].text === '?' ? ' ' : '')
    // 쉼표는 오른쪽에서 세 자리마다, 숫자의 앞에
    const text = [...padded].map((char, index) => {
      const place = fromRight + padded.length - 1 - index
      return isGrouped && char !== ' ' && place > 0 && place % 3 === 0 ? `${char},` : char
    })
    filled.set(at, text.join(''))
  })
  return filled
}

function fillDecimals(tokens: readonly Token[], { decimals }: NumberShape, fraction: string): Map<number, string> {
  const filled = new Map<number, string>()
  // 뒤쪽의 0은 꼭 보이라는 자리(0)까지만 남긴다
  const last = decimals.findLastIndex((at, order) => tokens[at].text === '0' || fraction.slice(order).replace(/0+$/, '') !== '')
  decimals.forEach((at, order) => filled.set(at, order <= last ? (fraction[order] ?? '0') : tokens[at].text === '?' ? ' ' : ''))
  return filled
}

/** 1.23E+04 꼴. 정수 자리가 하나일 때만 다룬다 */
function writeExponent(tokens: readonly Token[], shape: NumberShape, value: number): string | null {
  const at = tokens.findIndex((token) => token.kind === 'exponent')
  const mantissa = shape.decimals.filter((index) => index < at)
  const powers = [...shape.wholes, ...shape.decimals].filter((index) => index > at)
  const isSimple = shape.wholes.filter((index) => index < at).length === 1 && powers.length > 0 && shape.scales.size === 0 && !shape.isGrouped
  if (!isSimple || !Number.isFinite(value)) return null
  const [digits, power] = value.toExponential(Math.min(MAX_DECIMALS, mantissa.length)).split('e')
  const sign = power.startsWith('-') ? '-' : tokens[at].text.endsWith('+') ? '+' : ''
  const number = `${digits}E${sign}${power.replace(/^[+-]/, '').padStart(powers.length, '0')}`
  const first = tokens.findIndex((token) => token.kind === 'digit')
  return tokens.map((token, index) => (index === first ? number : token.kind === 'text' || token.text === '%' ? token.text : '')).join('')
}

/** 숫자 구역. 다루지 못하면 null */
function writeNumber(tokens: readonly Token[], value: number): string | null {
  const shape = shapeOf(tokens)
  const percents = tokens.filter((token) => token.kind === 'mark' && token.text === '%').length
  const scaled = (value * 100 ** percents) / 1000 ** shape.scales.size
  if (tokens.some((token) => token.kind === 'exponent')) return writeExponent(tokens, shape, scaled)
  const digits = rounded(scaled, shape.decimals.length)
  if (digits === null) return null
  const [whole, fraction = ''] = digits.split('.')
  const significant = whole.replace(/^0+/, '')
  const wholes = fillWhole(tokens, shape, significant)
  const decimals = fillDecimals(tokens, shape, fraction)
  return tokens
    .map((token, index) => {
      if (token.kind === 'text') return token.text
      if (token.kind === 'general') return plainNumber(value)
      if (token.kind === 'digit') return wholes.get(index) ?? decimals.get(index) ?? ''
      if (shape.scales.has(index) || shape.groupers.has(index)) return ''
      // 정수 자리를 적지 않은 형식(.00)은 소수점 앞에 정수를 쓴다
      if (index === shape.point) return shape.wholes.length === 0 ? `${significant}.` : '.'
      return token.text
    })
    .join('')
}

interface DateParts {
  year: number
  month: number
  day: number
  weekday: number
}

/** 엑셀의 날짜 번호를 그 날짜로 (0은 1월 0일, 60은 없는 날인 1900년 2월 29일로 치는 옛 규칙 포함) */
function dateOf(days: number, is1904: boolean): DateParts {
  if (!is1904 && days === 0) return { year: 1900, month: 1, day: 0, weekday: 6 }
  if (!is1904 && days === 60) return { year: 1900, month: 2, day: 29, weekday: 3 }
  const start = is1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days < 60 ? 31 : 30)
  const date = new Date(start + days * DAY_MS)
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), weekday: date.getUTCDay() }
}

const padded = (value: number, size: number): string => String(value).padStart(size, '0')

function writeDate(tokens: readonly Token[], serial: number, is1904: boolean): string {
  if (serial < 0 || serial > MAX_DATE_SERIAL) return NOT_A_DATE
  // 보이는 가장 작은 단위(초, 또는 초의 소수)에서 반올림한다: 23:59:59.9는 다음 날 0시
  const decimals = Math.max(0, ...tokens.map((token) => (token.kind === 'date' ? token.decimals : 0)))
  const ticks = 10 ** decimals
  const total = Math.round(serial * DAY_SECONDS * ticks)
  const days = Math.floor(total / (DAY_SECONDS * ticks))
  const inDay = total - days * DAY_SECONDS * ticks
  const seconds = Math.floor(inDay / ticks)
  const date = dateOf(days, is1904)
  const hour = Math.floor(seconds / 3600)
  const hasNoon = tokens.some((token) => token.kind === 'date' && token.unit === 'n')
  const units = tokens.map((token) => (token.kind === 'date' ? token.unit : ''))
  /** 시(h) 바로 뒤나 초(s) 앞의 m은 분 */
  const isMinute = (index: number): boolean => {
    const before = units.slice(0, index).findLast((unit) => unit && unit !== 'n')
    const after = units.slice(index + 1).find((unit) => unit && unit !== 'n')
    return before?.toLowerCase() === 'h' || after?.toLowerCase() === 's'
  }
  return tokens
    .map((token, index) => {
      if (token.kind !== 'date') return token.text
      const { unit, size } = token
      if (unit === 'y') return size <= 2 ? padded(date.year % 100, 2) : String(date.year)
      if (unit === 'd') return size <= 2 ? padded(date.day, size) : WEEKDAYS_EN[date.weekday].slice(0, size === 3 ? 3 : undefined)
      if (unit === 'a') return WEEKDAYS[date.weekday] + (size === 4 ? '요일' : '')
      if (unit === 'n') return hour < 12 ? '오전' : '오후'
      if (unit === 'h') return padded(hasNoon ? hour % 12 || 12 : hour, Math.min(size, 2))
      if (unit === 's') return padded(seconds % 60, Math.min(size, 2)) + (token.decimals ? `.${padded(inDay % ticks, decimals).slice(0, token.decimals)}` : '')
      if (unit === 'H') return padded(days * 24 + hour, size)
      if (unit === 'M') return padded(days * 1440 + Math.floor(seconds / 60), size)
      if (unit === 'S') return padded(days * DAY_SECONDS + seconds, size)
      if (isMinute(index)) return padded(Math.floor(seconds / 60) % 60, Math.min(size, 2))
      if (size <= 2) return padded(date.month, size)
      return size === 5 ? MONTHS_EN[date.month - 1][0] : MONTHS_EN[date.month - 1].slice(0, size === 3 ? 3 : undefined)
    })
    .join('')
}

export interface FormattedCell {
  text: string
  /** 형식에 적힌 색 ([Red] 등) */
  color?: string
}

export function formatCell(value: number, format: string | undefined, is1904 = false): FormattedCell {
  if (!format || /^general$/i.test(format) || format === '@') return { text: plainNumber(value) }
  const sections = sectionsOf(format)
  const section = chooseSection(sections, value)
  const colored = (text: string): FormattedCell => (section.color ? { text, color: `#${section.color}` } : { text })
  if (section.kind === 'date') return colored(writeDate(section.tokens, value, is1904))
  if (section.kind !== 'number') return { text: plainNumber(value) }
  // 구역을 나눠 적은 형식은 음수 부호를 형식이 정한다
  const isSigned = value < 0 && sections.length === 1
  const text = writeNumber(section.tokens, Math.abs(value))
  if (text === null) return { text: plainNumber(value) }
  return colored((isSigned ? `-${text}` : text).trim())
}

export const formatNumber = (value: number, format: string | undefined, is1904 = false): string => formatCell(value, format, is1904).text
