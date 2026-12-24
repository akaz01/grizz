import { describe, expect, it } from 'vitest'
import { builtInFormat, formatCell, formatNumber, isDateFormat } from '../../src/renderer/src/preview/cellFormat'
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

  it.each([
    [1234567890, '#,##0.0,,"백만"', '1,234.6백만'],
    [1234567, '#,##0.0,', '1,234.6'],
    [5, 'General"원"', '5원'],
    [1200, 'General"명"', '1200명'],
    [-5, 'General;[Red]-General', '-5'],
    [1012345678, '000-0000-0000', '010-1234-5678'],
    [9001011234567, '000000-0000000', '900101-1234567'],
    [6234, '000-000', '006-234'],
    [212345678, '[<=9999999]###-####;(0##) ###-####', '(021) 234-5678'],
    [0.285, '0%', '29%'],
    [0.575, '0%', '58%'],
    [0.00285, '0.0%', '0.3%'],
    [0.0115, '0.0%', '1.2%'],
    [1.005, '0.00', '1.01'],
    [0, '#,###', ''],
    [0, '#', ''],
    [5, '#,##0"원/개"', '5원/개'],
    [50, '[>=100]"큼";[<100]"작음"', '작음'],
    [150, '[>=100]"큼";[<100]"작음"', '큼'],
    [0, '_-* #,##0_-;-* #,##0_-;_-* "-"_-;_-@_-', '-'],
    [1234, '#,##0_);\\(#,##0\\)', '1,234'],
    [-1234, '#,##0_);\\(#,##0\\)', '(1,234)'],
    [1234.5, '0.00_ ;[Red]\\-0.00\\ ', '1234.50'],
    [12345, '0.00E+00', '1.23E+04'],
    [1e21, undefined, '1E+21'],
    [1.5, '#.#', '1.5'],
    [5, '0.0#', '5.0']
  ])('%s 를 %s 로: %s', (value, format, text) => {
    expect(formatNumber(value, format)).toBe(text)
  })

  it('형식에 적힌 색을 글자색으로 넘긴다', () => {
    expect(formatCell(-1200, '#,##0;[Red]#,##0')).toEqual({ text: '1,200', color: '#ff0000' })
    expect(formatCell(1200, '#,##0;[Red]#,##0')).toEqual({ text: '1,200' })
    expect(formatCell(-3, builtInFormat(38)).color).toBe('#ff0000')
    expect(formatCell(7, '[Color10]0').color).toBe('#008000')
  })

  it('다루지 못하는 형식은 반쯤 바꾸지 않고 숫자 그대로 보인다', () => {
    expect([formatNumber(0.5, '# ?/?'), formatNumber(12345, '##0.0E+0'), formatNumber(3, 'yyyy 0')]).toEqual(['0.5', '12345', '3'])
  })

  it.each([
    [11, 12345, '1.23E+04'],
    [32, 0.5, '12시 00분'],
    [33, 0.5, '12시 00분 00초'],
    [34, 46379, '2026-12-23'],
    [27, 46379, '2026年 12月 23日'],
    [30, 46379, '12-23-26'],
    [45, 0.0625, '30:00'],
    [46, 1.5, '36:00:00'],
    [47, 0.0004, '00:34.6'],
    [55, 46379, '2026-12-23'],
    [58, 46379, '12-23']
  ])('기본 형식 %s번: %s → %s', (id, value, text) => {
    expect(formatNumber(value, builtInFormat(id))).toBe(text)
  })

  it.each([
    [0, 'yyyy-mm-dd', '1900-01-00'],
    [1, 'yyyy-mm-dd', '1900-01-01'],
    [59, 'yyyy-mm-dd', '1900-02-28'],
    [60, 'yyyy-mm-dd', '1900-02-29'],
    [61, 'yyyy-mm-dd', '1900-03-01'],
    [-46379.5, 'yyyy-mm-dd', '#######'],
    [-0.5, '[h]:mm', '#######'],
    [46379.999999, 'yyyy-mm-dd hh:mm:ss', '2026-12-24 00:00:00'],
    [46379, 'yyyy\\-mm\\-dd;@', '2026-12-23'],
    [46379, 'yy.mm.dd', '26.12.23'],
    [46379.4, 'yyyy-mm-dd AM/PM h:mm', '2026-12-23 오전 9:36'],
    [46379.5, 'yyyy-mm-dd "at" h:mm', '2026-12-23 at 12:00'],
    [46379, 'mmm-yy', 'Dec-26'],
    [46379, 'd-mmm-yy ddd', '23-Dec-26 Wed'],
    [2.25, '[h]"시간" mm"분"', '54시간 00분']
  ])('날짜 %s 를 %s 로: %s', (value, format, text) => {
    expect(formatNumber(value, format)).toBe(text)
  })

  it('1904년부터 세는 파일의 날짜', () => {
    expect(formatNumber(44917, 'yyyy-mm-dd', true)).toBe('2026-12-23')
  })

  it('날짜 형식인지 가린다', () => {
    expect([isDateFormat('yyyy-mm-dd'), isDateFormat('mm:ss.0'), isDateFormat('#,##0"day"'), isDateFormat('[Red]0.00')]).toEqual([true, true, false, false])
  })

  it('칸 이름과 자리를 바꾼다', () => {
    expect([cellPosition('A1'), cellPosition('AB12'), cellPosition('1A')]).toEqual([[0, 0], [11, 27], null])
    expect([0, 25, 26, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA'])
  })
})
