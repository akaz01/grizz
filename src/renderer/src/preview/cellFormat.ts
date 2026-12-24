// 엑셀 칸의 숫자를 정해 둔 모양(표시 형식)대로 글로 바꾼다. 자주 쓰는 형식만 다루고, 모르는 형식은 숫자 그대로 보인다.

const BUILT_IN: Record<number, string> = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss',
  22: 'yyyy-mm-dd h:mm', 31: 'yyyy"년" m"월" d"일"', 37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00', 41: '#,##0', 42: '"₩"#,##0', 43: '#,##0.00', 44: '"₩"#,##0.00', 45: 'mm:ss', 49: '@'
}
const DAY_MS = 86_400_000
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']
const MAX_PLAIN_DIGITS = 11

export const builtInFormat = (id: number): string | undefined => BUILT_IN[id]

/** 따옴표 글·색·폭 맞추기 표시를 뺀 알맹이 */
const bare = (format: string): string => format.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, '')
export const isDateFormat = (format: string): boolean => /[ymdhs]/i.test(bare(format)) && !/[0#?]/.test(bare(format).replace(/s\.0+/gi, ''))

/** 엑셀의 날짜 번호를 그 날짜로 (1900년 2월 29일이 있다고 치는 옛 규칙 포함) */
function dateOf(serial: number, is1904: boolean): Date {
  const days = is1904 ? serial + 1462 : serial < 60 ? serial + 1 : serial
  return new Date(Math.round((days - 25_569) * DAY_MS))
}

/** 24시간을 넘기는 시간([h]:mm 등): 하루를 넘어도 이어서 센다 */
function formatElapsed(value: number, format: string): string {
  const seconds = Math.round(Math.abs(value) * 86_400)
  const units: Record<string, [number, number]> = { h: [3600, Number.POSITIVE_INFINITY], m: [60, 60], s: [1, 60] }
  const text = format.replace(/"([^"]*)"|\\(.)|\[(h+|m+|s+)\]|h+|m+|s+/gi, (token, quoted?: string, escaped?: string, total?: string) => {
    if (quoted !== undefined || escaped !== undefined) return quoted ?? escaped ?? ''
    const letters = total ?? token
    const [size, wrap] = units[letters[0].toLowerCase()]
    const amount = Math.floor(seconds / size)
    return String(total ? amount : amount % wrap).padStart(letters.length >= 2 ? 2 : 1, '0')
  })
  return value < 0 ? `-${text}` : text
}

function formatDate(value: number, format: string, is1904: boolean): string {
  const date = dateOf(value, is1904)
  const hasNoon = /AM\/PM|A\/P/i.test(format)
  const hour = date.getUTCHours()
  const two = (number: number, size: number): string => String(number).padStart(size >= 2 ? 2 : 1, '0')
  const tokens = format.replace(/\[\$[^\]]*\]|\[[a-z]+\]/gi, '').match(/"[^"]*"|\\.|AM\/PM|A\/P|y+|m+|d+|h+|s+|a{3,4}|./gi) ?? []
  let isAfterHour = false
  return tokens
    .map((token, index) => {
      const lower = token.toLowerCase()
      if (token.startsWith('"')) return token.slice(1, -1)
      if (token.startsWith('\\')) return token.slice(1)
      if (lower === 'am/pm' || lower === 'a/p') return hour < 12 ? '오전' : '오후'
      if (/^y+$/.test(lower)) return token.length <= 2 ? String(date.getUTCFullYear()).slice(-2) : String(date.getUTCFullYear())
      if (/^d+$/.test(lower)) return token.length >= 3 ? WEEKDAYS[date.getUTCDay()] : two(date.getUTCDate(), token.length)
      if (/^a{3,4}$/.test(lower)) return WEEKDAYS[date.getUTCDay()] + (token.length === 4 ? '요일' : '')
      if (/^h+$/.test(lower)) {
        isAfterHour = true
        return two(hasNoon ? hour % 12 || 12 : hour, token.length)
      }
      if (/^s+$/.test(lower)) return two(date.getUTCSeconds(), token.length)
      if (/^m+$/.test(lower)) {
        // 시(h) 바로 뒤나 초(s) 앞의 m은 분
        const isMinute = isAfterHour || /^s+$/i.test(tokens.slice(index + 1).find((next) => /[a-z]/i.test(next)) ?? '')
        isAfterHour = false
        if (isMinute) return two(date.getUTCMinutes(), token.length)
        return token.length >= 3 ? `${date.getUTCMonth() + 1}월` : two(date.getUTCMonth() + 1, token.length)
      }
      return token
    })
    .join('')
}

function plainNumber(value: number): string {
  if (Number.isInteger(value)) return String(value)
  return String(Number(value.toPrecision(MAX_PLAIN_DIGITS)))
}

/** 형식마다 한 번만 만든다 (칸마다 만들면 숫자가 많은 표가 느려진다) */
const writers = new Map<string, Intl.NumberFormat>()

function formatDigits(value: number, format: string): string {
  const shape = bare(format)
  const pattern = /[#0?][#0?,]*(?:\.[#0?]+)?/.exec(shape)?.[0]
  if (!pattern) return ''
  const [whole, decimals = ''] = pattern.split('.')
  // 끝의 쉼표는 천 단위로 줄여 보이라는 뜻
  const scale = /,+$/.exec(whole)?.[0].length ?? 0
  const scaled = (/%/.test(shape) ? value * 100 : value) / 1000 ** scale
  const least = (decimals.match(/0/g) ?? []).length
  let writer = writers.get(pattern)
  if (!writer) {
    writer = new Intl.NumberFormat('en-US', {
      useGrouping: whole.replace(/,+$/, '').includes(','),
      minimumFractionDigits: Math.min(20, least),
      maximumFractionDigits: Math.min(20, decimals.length),
      minimumIntegerDigits: Math.min(20, Math.max(1, (whole.match(/0/g) ?? []).length))
    })
    writers.set(pattern, writer)
  }
  return writer.format(scaled)
}

/** 형식의 글자(₩, 원, % 등)를 숫자 앞뒤에 붙인다 */
function withLiterals(digits: string, format: string): string {
  let isPlaced = false
  const text = format
    .replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"')
    .replace(/\[[^\]]*\]|_.|\*./g, '')
    .replace(/"([^"]*)"|\\(.)|([#0?][#0?,.]*)/g, (_all, quoted?: string, escaped?: string, number?: string) => {
      if (number === undefined) return quoted ?? escaped ?? ''
      if (isPlaced) return ''
      isPlaced = true
      return digits
    })
  return text.trim()
}

export function formatNumber(value: number, format: string | undefined, is1904 = false): string {
  if (!format || /^general$/i.test(format) || format === '@') return plainNumber(value)
  if (/\[(h+|m+|s+)\]/i.test(format)) return formatElapsed(value, format.split(';')[0])
  if (isDateFormat(format)) return formatDate(value, format.split(';')[0], is1904)
  const [positive, negative, zero] = format.split(';')
  if (/E[+-]/i.test(bare(positive)) || positive.includes('/')) return plainNumber(value)
  if (value < 0 && negative !== undefined) return withLiterals(formatDigits(-value, negative) || '', negative) || '-'
  if (value === 0 && zero !== undefined) return withLiterals(formatDigits(0, zero), zero)
  const text = withLiterals(formatDigits(Math.abs(value), positive), positive)
  return value < 0 ? `-${text}` : text
}
