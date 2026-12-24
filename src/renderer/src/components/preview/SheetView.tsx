// 엑셀·csv: 어두운 모드에서도 원래 엑셀처럼 흰 바탕의 표로. 줄은 내려가면서 이어 그린다.
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import { decodeText } from '../../../../shared/decodeText'
import type { PreviewInfo } from '../../../../shared/previewKind'
import { parseCsv } from '../../preview/csv'
import { columnName, MAX_SHEET_ROWS, readWorkbook, type CellStyle, type SheetCell, type SheetData, type Workbook } from '../../preview/workbook'
import { PreviewNote } from './PreviewNote'
import { useDocument } from './usePreview'
import { t } from '../../../../shared/i18n'

/** 한 번에 더 그리는 줄 수 */
const ROW_STEP = 200
/** 내용이 적어도 엑셀처럼 빈 칸을 보인다 */
const MIN_ROWS = 40
const MIN_COLUMNS = 14
const DEFAULT_WIDTH = 72
const MAX_WIDTH = 480
const SIDES: Record<string, keyof CSSProperties> = { t: 'borderTopColor', r: 'borderRightColor', b: 'borderBottomColor', l: 'borderLeftColor' }

function readCsv(bytes: Uint8Array): Workbook {
  const { rows, isTruncated } = parseCsv(decodeText(bytes), MAX_SHEET_ROWS)
  const isNumber = (value: string): boolean => /^-?[\d,]+(\.\d+)?%?$/.test(value.trim())
  const sheet: SheetData = {
    name: '',
    widths: [],
    columns: Math.max(0, ...rows.map((row) => row.length)),
    rows: rows.map((row) => ({ cells: row.map((value) => ({ text: value, isNumber: isNumber(value), style: 0 })) })),
    isTruncated
  }
  // 열 너비는 앞쪽 줄의 글 길이로 정한다
  for (let column = 0; column < sheet.columns; column++) {
    const longest = Math.max(...rows.slice(0, 100).map((row) => [...(row[column] ?? '').split('\n')[0]].reduce((width, char) => width + (char.charCodeAt(0) > 255 ? 13 : 7.5), 0)))
    sheet.widths[column] = Math.min(MAX_WIDTH, Math.max(DEFAULT_WIDTH, Math.ceil(longest) + 16))
  }
  return { sheets: [sheet], styles: [{}] }
}

function cssOf(style: CellStyle | undefined, cell: SheetCell | undefined): CSSProperties {
  const css: CSSProperties = {
    fontWeight: style?.isBold ? 700 : undefined,
    fontStyle: style?.isItalic ? 'italic' : undefined,
    whiteSpace: style?.isWrapped ? 'pre-wrap' : undefined,
    color: style?.color,
    background: style?.fill,
    fontSize: style?.size && style.size !== 11 ? `${style.size * 1.18}px` : undefined,
    textAlign: style?.align ?? (cell?.isNumber ? 'right' : undefined)
  }
  for (const side of style?.borders ?? '') Object.assign(css, { [SIDES[side]]: '#5f5f5f' })
  return css
}

interface RowProps {
  row: SheetData['rows'][number] | undefined
  index: number
  columns: number
  styles: readonly CellStyle[]
  /** 고른 칸의 열 (이 줄이 아니면 -1) */
  selected: number
  onSelect(row: number, column: number): void
}

const Row = memo(function Row({ row, index, columns, styles, selected, onSelect }: RowProps) {
  if (row?.height === 0) return null
  return (
    <tr style={{ height: row?.height }}>
      <th className={selected >= 0 ? 'sheet-table__on' : undefined}>{index + 1}</th>
      {Array.from({ length: columns }, (_, column) => {
        const cell = row?.cells[column]
        if (cell?.isCovered) return null
        return (
          // 표의 칸을 누르면 위쪽 줄에 그 내용을 보여 준다. (보기 전용이라 마우스로만 고른다)
          // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
          <td key={column} colSpan={cell?.colSpan} rowSpan={cell?.rowSpan} className={column === selected ? 'sheet-table__cell--on' : undefined} style={cssOf(styles[cell?.style ?? -1], cell)} onClick={() => onSelect(index, column)}>
            {cell?.text}
          </td>
        )
      })}
    </tr>
  )
})

function Grid({ sheet, styles }: { sheet: SheetData; styles: readonly CellStyle[] }) {
  const [shown, setShown] = useState(ROW_STEP)
  const [[row, column], setSelected] = useState<[number, number]>([0, 0])
  const endRef = useRef<HTMLDivElement>(null)
  const total = Math.max(MIN_ROWS, sheet.rows.length)
  const columns = Math.max(MIN_COLUMNS, sheet.columns)
  const count = Math.min(shown, total)

  useEffect(() => {
    const end = endRef.current
    if (!end || count >= total) return
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setShown((current) => current + ROW_STEP), { root: end.closest('.sheet-view__scroll'), rootMargin: '600px' })
    observer.observe(end)
    return () => observer.disconnect()
  }, [count, total])

  const [select] = useState(() => (nextRow: number, nextColumn: number) => setSelected([nextRow, nextColumn]))
  const width = 44 + Array.from({ length: columns }, (_, index) => sheet.widths[index] ?? DEFAULT_WIDTH).reduce((sum, size) => sum + size, 0)
  return (
    <>
      <div className="sheet-view__bar">
        <span className="sheet-view__name">{`${columnName(column)}${row + 1}`}</span>
        <i>fx</i>
        <span className="sheet-view__value">{sheet.rows[row]?.cells[column]?.text}</span>
      </div>
      <div className="sheet-view__scroll">
        <table className="sheet-table" style={{ width }}>
          <colgroup>
            <col style={{ width: 44 }} />
            {Array.from({ length: columns }, (_, index) => (
              <col key={index} style={{ width: sheet.widths[index] ?? DEFAULT_WIDTH }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th aria-label={t('줄 번호')} />
              {Array.from({ length: columns }, (_, index) => (
                <th key={index} className={index === column ? 'sheet-table__on' : undefined}>
                  {columnName(index)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: count }, (_, index) => (
              <Row key={index} row={sheet.rows[index]} index={index} columns={columns} styles={styles} selected={index === row ? column : -1} onSelect={select} />
            ))}
          </tbody>
        </table>
        <div ref={endRef} />
        {sheet.isTruncated && count >= total && <p className="sheet-view__note">{t('너무 길어서 앞부분만 보여 드려요.')}</p>}
      </div>
    </>
  )
}

export default function SheetView({ info, isCsv }: { info: PreviewInfo; isCsv: boolean }) {
  const loaded = useDocument(info, isCsv ? readCsv : readWorkbook)
  const [chosen, setChosen] = useState(0)
  if (loaded.state !== 'ready') return <PreviewNote loaded={loaded} />
  const { sheets, styles } = loaded.data
  const sheet = sheets[chosen]
  return (
    <div className="sheet-view">
      {sheet && <Grid key={chosen} sheet={sheet} styles={styles} />}
      {!isCsv && (
        <div className="sheet-view__tabs" role="group" aria-label={t('시트')}>
          {sheets.map((item, index) => (
            <button key={index} type="button" aria-pressed={index === chosen} onClick={() => setChosen(index)}>
              {item.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
