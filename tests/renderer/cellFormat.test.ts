import { describe, expect, it } from 'vitest'
import { builtInFormat, formatNumber, isDateFormat } from '../../src/renderer/src/preview/cellFormat'
import { cellPosition, columnName } from '../../src/renderer/src/preview/workbook'

describe('엑셀 숫자의 표시 형식', () => {
  it.each([
    [576000, '"₩"#,##0', '₩576,000'],
    [576000, '#,##0"원"', '576,000원'],
    [0.853, '0.0%', '85.3%'],
    [1234.5, '#,##0.00', '1,234.50'],
    [-1200, '#,##0;(#,##0)', '(1,200)'],
    [-1200, '#,##0', '-1,200'],
    [0, '#,##0;-#,##0;"-"', '-'],
    [7, '000', '007'],
    [1234567, '#,##0,', '1,235'],
    [0.1 + 0.2, undefined, '0.3'],
    [42, '[$₩-412]#,##0', '₩42'],
    [42, '_-* #,##0_-', '42'],
    [1.5, '[h]:mm', '36:00'],
    [1.5, '[h]:mm:ss', '36:00:00'],
    [0.0625, '[mm]:ss', '90:00']
  ])('%s 를 %s 로: %s', (value, format, text) => {
    expect(formatNumber(value, format)).toBe(text)
  })

  it.each([
    [46379, 'yyyy-mm-dd', '2026-12-23'],
    [46379, builtInFormat(31), '2026년 12월 23일'],
    [46379.75, 'yyyy/m/d h:mm', '2026/12/23 18:00'],
    [46379.5625, 'h:mm AM/PM', '1:30 오후'],
    [46379, 'm"월" d"일" aaaa', '12월 23일 수요일']
  ])('날짜 %s 를 %s 로: %s', (value, format, text) => {
    expect(formatNumber(value, format)).toBe(text)
  })

  it('날짜 형식인지 가린다', () => {
    expect([isDateFormat('yyyy-mm-dd'), isDateFormat('mm:ss.0'), isDateFormat('#,##0"day"'), isDateFormat('[Red]0.00')]).toEqual([true, true, false, false])
  })

  it('칸 이름과 자리를 바꾼다', () => {
    expect([cellPosition('A1'), cellPosition('AB12'), cellPosition('1A')]).toEqual([[0, 0], [11, 27], null])
    expect([0, 25, 26, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA'])
  })
})
