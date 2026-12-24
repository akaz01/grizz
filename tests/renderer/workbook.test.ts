import { randomBytes } from 'node:crypto'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { INDEXED_COLORS } from '../../src/renderer/src/preview/cellFormat'
import { isTooLarge, openOfficeZip, repackZip } from '../../src/renderer/src/preview/officeZip'
import { applyMerges, cutRows, type SheetData } from '../../src/renderer/src/preview/workbook'

type Rows = SheetData['rows']

/** 줄마다 'A1' 같은 글이 든 표 (hidden: 숨긴 줄) */
function grid(height: number, width: number, hidden: readonly number[] = []): Rows {
  return Array.from({ length: height }, (_, row) => ({
    ...(hidden.includes(row) ? { height: 0 } : {}),
    cells: Array.from({ length: width }, (_, column) => ({ text: `${'ABCDEF'[column]}${row + 1}`, isNumber: false, style: 0 }))
  }))
}

/** 그려지는 칸만: 줄마다 [열, 글, 가로 폭, 세로 폭] */
function drawn(rows: Rows, hiddenColumns: readonly number[] = []): [number, string, number, number][][] {
  return rows
    .filter((row) => row.height !== 0)
    .map((row) => row.cells.flatMap((cell, column) => (!cell || cell.isCovered || hiddenColumns.includes(column) ? [] : [[column, cell.text, cell.colSpan ?? 1, cell.rowSpan ?? 1] as [number, string, number, number]])))
}

/** 합친 칸까지 쳐서 줄마다 차지하는 칸 수 (모든 줄이 같아야 뒤 칸이 밀리지 않는다) */
function widthsOf(rows: Rows, hiddenColumns: readonly number[] = []): number[] {
  const lines = drawn(rows, hiddenColumns)
  const used = lines.map(() => 0)
  lines.forEach((line, at) => line.forEach(([, , colSpan, rowSpan]) => { for (let down = 0; down < rowSpan && at + down < used.length; down++) used[at + down] += colSpan }))
  return used
}

describe('합친 칸', () => {
  it('첫 칸에 폭을 주고 나머지는 가린다', () => {
    const rows = grid(3, 3)
    applyMerges(rows, ['A1:B2'], 3, [])
    expect(drawn(rows)).toEqual([[[0, 'A1', 2, 2], [2, 'C1', 1, 1]], [[2, 'C2', 1, 1]], [[0, 'A3', 1, 1], [1, 'B3', 1, 1], [2, 'C3', 1, 1]]])
  })

  it('안에 숨긴 줄이 있으면 보이는 줄 수만 센다', () => {
    const rows = grid(5, 3, [1, 2])
    applyMerges(rows, ['A1:A4'], 3, [])
    expect(drawn(rows)[0][0]).toEqual([0, 'A1', 1, 2])
    expect(widthsOf(rows)).toEqual([3, 3, 3])
  })

  it('첫 줄이 숨겨졌으면 첫 보이는 줄에 대표 칸을 둔다', () => {
    const rows = grid(4, 3, [0])
    applyMerges(rows, ['A1:B3'], 3, [])
    expect(drawn(rows)[0]).toEqual([[0, 'A1', 2, 2], [2, 'C2', 1, 1]])
    expect(widthsOf(rows)).toEqual([3, 3, 3])
  })

  it('모두 숨겨진 합친 칸은 그리지 않는다', () => {
    const rows = grid(3, 2, [0, 1])
    applyMerges(rows, ['A1:A2'], 2, [])
    expect(drawn(rows)).toEqual([[[0, 'A3', 1, 1], [1, 'B3', 1, 1]]])
  })

  it('숨긴 열도 같은 방식으로: 보이는 열 수만 세고, 첫 보이는 열에 대표 칸', () => {
    const rows = grid(2, 4)
    applyMerges(rows, ['A1:C1', 'B2:D2'], 4, [0, undefined, 0])
    expect(drawn(rows, [0, 2])).toEqual([[[1, 'A1', 1, 1], [3, 'D1', 1, 1]], [[1, 'B2', 2, 1]]])
    expect(widthsOf(rows, [0, 2])).toEqual([2, 2])
  })

  it('표 밖으로 나가는 범위는 표 안까지만', () => {
    const rows = grid(2, 2)
    applyMerges(rows, ['A1:Z99', 'bad', 'C5:D6'], 2, [])
    expect(drawn(rows)).toEqual([[[0, 'A1', 2, 2]], []])
  })
})

describe('긴 시트는 한도까지만 읽는다', () => {
  const sheet = (rows: number, prefix = ''): string =>
    `<worksheet><cols/><${prefix}sheetData>${Array.from({ length: rows }, (_, at) => `<${prefix}row r="${at + 1}"><${prefix}c/></${prefix}row>`).join('')}</${prefix}sheetData><mergeCells/></worksheet>`

  it('한도 뒤의 줄을 잘라 내고, 뒤따르는 내용(합친 칸 등)은 남긴다', () => {
    const { xml, isCut } = cutRows(sheet(10), 3)
    expect(isCut).toBe(true)
    expect(xml).toBe(sheet(3))
  })

  it('이름 공간 앞글자가 붙어도 자른다', () => {
    expect(cutRows(sheet(5, 'x:'), 2)).toEqual({ xml: sheet(2, 'x:'), isCut: true })
  })

  it('한도 안이면 그대로', () => {
    expect(cutRows(sheet(3), 3)).toEqual({ xml: sheet(3), isCut: false })
  })
})

describe('묶음 파일', () => {
  const MB = 1024 * 1024

  /** 묶음 안 파일의 "푼 크기"라고 적힌 값을 바꾼다 */
  function claim(zip: Uint8Array, name: string, size: number): Uint8Array {
    const bytes = Buffer.from(zip)
    const needle = Buffer.from(name)
    for (let at = bytes.indexOf(needle); at >= 0; at = bytes.indexOf(needle, at + 1)) {
      if (at >= 46 && bytes.readUInt32LE(at - 46) === 0x02014b50) bytes.writeUInt32LE(size, at - 46 + 24)
      else if (at >= 30 && bytes.readUInt32LE(at - 30) === 0x04034b50) bytes.writeUInt32LE(size, at - 30 + 22)
    }
    return new Uint8Array(bytes)
  }

  it('같은 그림을 여러 번 써도 한 번만 풀고 크기도 한 번만 센다', () => {
    const zip = openOfficeZip(zipSync({ 'ppt/media/logo.png': new Uint8Array(3 * MB) }, { level: 1 }))
    const first = zip.bytes('ppt/media/logo.png')
    for (let count = 0; count < 100; count++) expect(zip.bytes('ppt/media/logo.png')).toBe(first)
    expect(first?.length).toBe(3 * MB)
    expect(zip.bytes('ppt/media/none.png')).toBeUndefined()
  })

  it('모두 합쳐 한도를 넘으면 너무 크다고 알린다', () => {
    const zip = openOfficeZip(zipSync({ 'a.bin': new Uint8Array(120 * MB), 'b.bin': new Uint8Array(120 * MB) }, { level: 1 }))
    zip.bytes('a.bin')
    let thrown: unknown
    try {
      zip.bytes('b.bin')
    } catch (error) {
      thrown = error
    }
    expect(isTooLarge(thrown)).toBe(true)
    expect(isTooLarge(new Error('other'))).toBe(false)
  })

  it('다시 묶은 문서는 내용이 같다', async () => {
    const files = { 'word/document.xml': strToU8('<w:document/>'), 'word/media/a.png': new Uint8Array([1, 2, 3]) }
    expect(unzipSync(await repackZip(zipSync(files)))).toEqual(files)
  })

  it('적힌 크기가 거짓인 문서는 적힌 만큼만 풀려, 다시 묶은 것은 작다', async () => {
    const lie = claim(zipSync({ 'word/document.xml': new Uint8Array(40 * MB).fill(32) }, { level: 1 }), 'word/document.xml', 1000)
    const safe = unzipSync(await repackZip(lie))
    expect(safe['word/document.xml'].length).toBeLessThanOrEqual(1000)
  })

  it('크다고 적힌 문서는 풀지 않고 너무 크다고 알린다', async () => {
    // 잘 줄지 않는 내용이어야 한다 (줄어든 크기의 1032배를 넘게 적으면 묶음부터 틀린 것으로 본다)
    const noise = new Uint8Array(randomBytes(400_000))
    const huge = claim(zipSync({ 'word/document.xml': noise }, { level: 1 }), 'word/document.xml', 300 * MB)
    await expect(repackZip(huge)).rejects.toSatisfy(isTooLarge)
  })
})

describe('엑셀의 옛 색 번호', () => {
  it('64개가 모두 있다', () => {
    expect(INDEXED_COLORS).toHaveLength(64)
    expect(INDEXED_COLORS.every((color) => /^[0-9a-f]{6}$/.test(color))).toBe(true)
    expect([INDEXED_COLORS[16], INDEXED_COLORS[30], INDEXED_COLORS[63]]).toEqual(['800000', '0066cc', '333333'])
  })
})
