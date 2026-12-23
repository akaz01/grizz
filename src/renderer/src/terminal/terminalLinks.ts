// 터미널에 나온 주소와 파일 이름을 눌러서 연다.
// 마우스를 올린 줄만 그때 살펴보므로 출력이 많아도 느려지지 않는다. 파일은 프로젝트 안에 정말 있을 때만 누를 수 있다.
import type { IBuffer, IBufferLine, IBufferRange, ILink, ILinkProvider, Terminal } from '@xterm/xterm'
import { openOnClick } from './linkClick'

/** 글 안의 한 부분 (end는 바로 다음 자리) */
export interface TextSpan {
  start: number
  end: number
  text: string
}

/** 파일을 확인하고 여는 곳 (App이 등록한다. 프로젝트가 없는 PowerShell 탭 등에서는 빈 목록이 온다) */
export interface FileLinks {
  /** 적힌 경로 중 프로젝트 안에 있는 파일만: 적힌 글 → 프로젝트 기준 경로 */
  find(tabId: string, written: readonly string[]): Promise<ReadonlyMap<string, string>>
  open(tabId: string, path: string): void
}

/** 한 줄에서 확인할 경로 수 */
const MAX_CANDIDATES = 40
const MAX_PATH_LENGTH = 260
/** 이보다 긴 덩어리(암호문·로그)는 경로로 살펴보지 않는다 */
const MAX_TOKEN_LENGTH = 520
/** 화면 폭에 맞춰 접힌 줄을 위아래로 이만큼(칸)까지 이어 본다. 열 수 있는 가장 긴 주소(2048자)가 들어간다. */
const MAX_WRAPPED_CELLS = 2048
/** 파일이 있는지 확인한 답을 기억하는 시간. (같은 줄이 다시 그려지거나 같은 이름이 또 나와도 디스크를 다시 보지 않게) */
const KNOWN_FILE_MS = 3000
const MAX_KNOWN_FILES = 500

// 주소에 쓰는 글자. 한글은 "주소에서", "주소입니다"처럼 바로 붙은 말일 때가 많다.
// (이에요는 이·에·요로도 읽히므로 넣지 않는다. 넣으면 되풀이될 때 계산이 두 배씩 늘어난다)
// 그래서 / = _ - 뒤에 오는 조사 아닌 말만 주소로 보고, 서버 이름 바로 뒤의 / 다음 한글(http://localhost:5173/입니다)도 뺀다.
const URL_CHARS = '[A-Za-z0-9\\-._~:/?#\\[\\]@!$&()*+,;=%]'
const PARTICLE =
  '(?:입니다|예요|이며|이고|인데|에서|에게|부터|까지|으로|로|에|을|를|은|는|이|가|와|과|의|도|만|요)+(?![가-힣])'
const URL_HANGUL = `(?<=[/=_-])(?<!//[^/\\s]+/)(?!${PARTICLE})[가-힣]+`
const URL_PATTERN = new RegExp(`https?://${URL_CHARS}+(?:${URL_HANGUL}${URL_CHARS}*)*`, 'g')
const URL_TAIL = /[.,;:!?*_~]/

const count = (text: string, char: string): number => text.split(char).length - 1

/** 끝에 붙은 문장 부호와 짝이 없는 닫는 괄호를 뗀다: "(http://a.b/c)." → http://a.b/c */
function trimUrl(raw: string): string {
  const spare: Record<string, number> = { ')': count(raw, ')') - count(raw, '('), ']': count(raw, ']') - count(raw, '[') }
  let end = raw.length
  while (end > 0) {
    const last = raw[end - 1]
    if (spare[last] > 0) spare[last]--
    else if (!URL_TAIL.test(last)) break
    end--
  }
  return raw.slice(0, end)
}

export function findUrls(line: string): TextSpan[] {
  const found: TextSpan[] = []
  for (const match of line.matchAll(URL_PATTERN)) {
    const text = trimUrl(match[0])
    if (URL.canParse(text)) found.push({ start: match.index, end: match.index + text.length, text })
  }
  return found
}

// 띄어쓰기, 따옴표, 파일 이름에 못 쓰는 글자, 상자 선·화살표로 끊는다. (C:\ 의 : 는 이어 준다)
const PATH_TOKEN = /(?:[A-Za-z]:[\\/])?[^\s"'`“”‘’<>|*?:;,\u2190-\u21ff\u2500-\u257f]+/g
const BRACKETS = /[()[\]{}=]/
const PATH_LEAD = /^[^\p{L}\p{N}_.\\/$-]+/u
const PATH_TAIL = /[^\p{L}\p{N}_)\]$-]+$/u
const HANGUL_AFTER_EXTENSION = /^(.*\.[A-Za-z0-9]{1,10})[가-힣]+$/
const LOOKS_LIKE_PATH = /[\\/]|\.[A-Za-z][A-Za-z0-9]{0,9}$/

function trimmed(start: number, raw: string): TextSpan {
  const lead = PATH_LEAD.exec(raw)?.[0].length ?? 0
  const text = raw.slice(lead).replace(PATH_TAIL, '')
  return { start: start + lead, end: start + lead + text.length, text }
}

/** 괄호로 나눈 조각들: Update(src/a.ts) → "Update", "src/a.ts" */
function bracketPieces(start: number, raw: string): TextSpan[] {
  if (!BRACKETS.test(raw)) return []
  let offset = start
  return raw.split(BRACKETS).map((piece) => {
    const span = trimmed(offset, piece)
    offset += piece.length + 1
    return span
  })
}

/** 파일 경로일 수 있는 글들. 정말 있는 파일인지는 따로 확인한다. (겹치는 것은 긴 것이 먼저) */
export function findPathCandidates(line: string, urls: readonly TextSpan[] = findUrls(line)): TextSpan[] {
  const text = urls.reduce((rest, url) => rest.slice(0, url.start) + ' '.repeat(url.end - url.start) + rest.slice(url.end), line)
  const found: TextSpan[] = []
  for (const match of text.matchAll(PATH_TOKEN)) {
    if (match[0].length > MAX_TOKEN_LENGTH) continue
    for (const span of [trimmed(match.index, match[0]), ...bracketPieces(match.index, match[0])]) {
      const beforeHangul = HANGUL_AFTER_EXTENSION.exec(span.text)?.[1]
      const shorter = beforeHangul ? [{ start: span.start, end: span.start + beforeHangul.length, text: beforeHangul }] : []
      for (const candidate of [span, ...shorter]) {
        if (candidate.text.length <= MAX_PATH_LENGTH && LOOKS_LIKE_PATH.test(candidate.text)) found.push(candidate)
      }
    }
  }
  return found.slice(0, MAX_CANDIDATES).sort((a, b) => b.text.length - a.text.length)
}

interface Cell {
  /** 0부터 세는 칸과 줄 */
  x: number
  y: number
  width: number
}

interface LogicalLine {
  text: string
  /** 글의 자리마다 화면의 칸 (한글은 두 칸) */
  cells: Cell[]
  /** 너무 길어 앞이나 뒤를 다 잇지 못했는지 (그 끝에 닿은 주소는 잘린 것이다) */
  isCutStart: boolean
  isCutEnd: boolean
}

function readRow(line: IBufferLine, y: number, cols: number, isContinued: boolean): Array<Cell & { chars: string }> {
  const row: Array<Cell & { chars: string }> = []
  for (let x = 0; x < Math.min(cols, line.length); x++) {
    const cell = line.getCell(x)
    if (!cell || cell.getWidth() === 0) continue
    const chars = cell.getChars()
    // 두 칸짜리 글자가 끝 칸에 안 들어가 다음 줄로 넘어간 빈칸은 글에 넣지 않는다.
    if (chars === '' && isContinued && x === cols - 1) continue
    row.push({ x, y, width: cell.getWidth(), chars: chars || ' ' })
  }
  return row
}

/** 화면 폭 때문에 여러 줄로 접힌 글을 한 줄로 잇는다. */
export function readLogicalLine(buffer: IBuffer, y: number, cols: number): LogicalLine {
  const maxRows = Math.ceil(MAX_WRAPPED_CELLS / cols)
  const isWrapped = (row: number): boolean => buffer.getLine(row)?.isWrapped ?? false
  let first = y
  while (first > 0 && y - first < maxRows && isWrapped(first)) first--
  let last = y
  while (last - y < maxRows && isWrapped(last + 1)) last++
  const read: Array<Cell & { chars: string }> = []
  for (let row = first; row <= last; row++) {
    const line = buffer.getLine(row)
    if (line) read.push(...readRow(line, row, cols, row < last))
  }
  return {
    text: read.map((cell) => cell.chars).join(''),
    // 한 칸에 글자 단위가 여럿이면(이모지 등) 그 수만큼 같은 칸을 가리킨다.
    cells: read.flatMap((cell) => Array.from({ length: cell.chars.length }, () => cell)),
    isCutStart: first > 0 && isWrapped(first),
    isCutEnd: isWrapped(last + 1)
  }
}

function rangeOf(span: TextSpan, cells: readonly Cell[]): IBufferRange {
  const first = cells[span.start]
  const last = cells[span.end - 1]
  // xterm의 자리는 1부터 세고 끝 칸을 포함한다.
  return { start: { x: first.x + 1, y: first.y + 1 }, end: { x: last.x + last.width, y: last.y + 1 } }
}

const overlaps = (a: TextSpan, b: TextSpan): boolean => a.start < b.end && b.start < a.end

export class TerminalLinkProvider implements ILinkProvider {
  private asked = 0
  /** 적힌 글 → 프로젝트 기준 경로 (없는 파일이면 null) */
  private known = new Map<string, { path: string | null; until: number }>()

  constructor(
    private readonly term: Terminal,
    private readonly tabId: string,
    private readonly files: () => FileLinks | null
  ) {}

  /**
   * 주소와 이미 아는 파일은 바로 답하고, 모르는 파일은 확인한 뒤 한 번 더 답한다.
   * (xterm은 그 줄이 다시 그려질 때마다 링크를 지우고 다시 묻는다. 늦게 답하면 그 사이의 클릭이 사라진다)
   */
  provideLinks(lineNumber: number, callback: (links: ILink[] | undefined) => void): void {
    const ask = ++this.asked
    const line = readLogicalLine(this.term.buffer.active, lineNumber - 1, this.term.cols)
    const isWhole = (span: TextSpan): boolean => !(line.isCutStart && span.start === 0) && !(line.isCutEnd && span.end === line.text.length)
    const urls = findUrls(line.text)
    const urlLinks = urls.filter(isWhole).map((span) => this.link(span, line.cells, () => window.multiterm.shell.openExternal(span.text)))
    const files = this.files()
    const candidates = files ? findPathCandidates(line.text, urls).filter(isWhole) : []
    const pathsNow = (): string => candidates.map(({ text }) => this.known.get(text)?.path ?? '').join('\n')
    let answered = ''
    const reply = (): void => {
      answered = pathsNow()
      const links = files ? [...urlLinks, ...this.fileLinks(candidates, line.cells, files)] : urlLinks
      // 접힌 글의 다른 줄에 있는 링크까지 주면 xterm이 겹친 것으로 보고 이 줄의 링크를 지운다.
      callback(links.filter(({ range }) => range.start.y <= lineNumber && range.end.y >= lineNumber))
    }
    reply()

    const now = Date.now()
    const unknown = [...new Set(candidates.map((candidate) => candidate.text))].filter((text) => (this.known.get(text)?.until ?? 0) <= now)
    if (!files || unknown.length === 0) return
    const learn = (existing: ReadonlyMap<string, string>): void => {
      this.remember(unknown, existing)
      // 확인하는 사이 마우스가 다른 줄로 갔으면 늦은 답은 버린다. (엉뚱한 줄에 밑줄이 생기지 않게)
      // 앞줄의 확인이 먼저 끝나 이미 아는 답이 되었어도, 이 줄에 아직 알리지 않았으면 다시 답한다.
      if (ask === this.asked && pathsNow() !== answered) reply()
    }
    files.find(this.tabId, unknown).then(learn, () => learn(new Map()))
  }

  /** 확인한 답을 적어 둔다. */
  private remember(texts: readonly string[], existing: ReadonlyMap<string, string>): void {
    if (this.known.size > MAX_KNOWN_FILES) this.known = new Map()
    const until = Date.now() + KNOWN_FILE_MS
    for (const text of texts) this.known.set(text, { path: existing.get(text) ?? null, until })
  }

  private fileLinks(candidates: readonly TextSpan[], cells: readonly Cell[], files: FileLinks): ILink[] {
    const chosen: TextSpan[] = []
    const links: ILink[] = []
    for (const span of candidates) {
      const path = this.known.get(span.text)?.path
      if (!path || chosen.some((other) => overlaps(other, span))) continue
      chosen.push(span)
      links.push(this.link(span, cells, () => files.open(this.tabId, path)))
    }
    return links
  }

  private link(span: TextSpan, cells: readonly Cell[], open: () => void): ILink {
    const range = rangeOf(span, cells)
    return {
      range,
      text: span.text,
      activate: (event) => {
        // 그 사이 화면의 글이 바뀌었으면 보이는 것과 다른 것이 열리므로 열지 않는다.
        if (this.isStillThere(span.text, range)) openOnClick(event, this.term, open)
      }
    }
  }

  private isStillThere(text: string, { start }: IBufferRange): boolean {
    const line = readLogicalLine(this.term.buffer.active, start.y - 1, this.term.cols)
    const index = line.cells.findIndex((cell) => cell.x === start.x - 1 && cell.y === start.y - 1)
    return index >= 0 && line.text.startsWith(text, index)
  }
}
