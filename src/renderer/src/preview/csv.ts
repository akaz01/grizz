/** 쉼표(또는 탭·세미콜론)로 나눈 표. 큰따옴표로 감싼 칸 안의 쉼표·줄바꿈·"" 를 지킨다. */
export function parseCsv(source: string, maxRows: number, maxColumns = 120): { rows: string[][]; isTruncated: boolean } {
  const text = source.replace(/^\ufeff/, '')
  const firstLine = text.slice(0, text.search(/\r?\n|$/))
  const count = (mark: string): number => firstLine.split(mark).length
  const mark = count('\t') > 1 ? '\t' : count(';') > count(',') ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let isQuoted = false
  /** 넓어서 버린 칸에 글이 있었는지 */
  let isCut = false
  const endCell = (): void => {
    if (row.length < maxColumns) row.push(cell)
    else if (cell !== '') isCut = true
    cell = ''
  }
  const endRow = (): void => {
    endCell()
    rows.push(row)
    row = []
  }
  for (let index = 0; index < text.length; index++) {
    if (rows.length >= maxRows) return { rows, isTruncated: true }
    const char = text[index]
    if (isQuoted) {
      if (char !== '"') cell += char
      else if (text[index + 1] === '"') cell += text[++index]
      else isQuoted = false
    } else if (char === '"' && cell === '') isQuoted = true
    else if (char === mark) endCell()
    else if (char === '\n') endRow()
    else if (char !== '\r') cell += char
  }
  if (cell !== '' || row.length > 0) endRow()
  return { rows, isTruncated: isCut }
}
