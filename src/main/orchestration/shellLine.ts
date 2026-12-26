// zsh·bash 명령 한 덩어리를 셸이 읽는 대로 낱말로 나눈다: 따옴표, \, 줄 잇기, 변수, 묶음 {a,b}, heredoc.
// 실행해 봐야 값을 아는 것(다른 명령의 답, 계산한 변수 등)이 있으면 null: 부른 쪽이 사용자에게 묻는다.

/** 낱말 하나. alts: 될 수 있는 글들 (변수와 묶음을 푼 것) */
export interface Word {
  alts: readonly string[]
  /** 따옴표 밖의 별표가 있어 셸이 파일 이름으로 바꾼다 */
  isGlob: boolean
  /** 파일 뒤에 덧붙이는지 (>>) */
  isAppended?: boolean
}
export interface Simple {
  words: readonly Word[]
  /** 읽고 쓰는 파일 (< > 뒤) */
  files: readonly Word[]
  /** 표준 입력으로 넣는 글 (<< <<<) */
  input: string | null
  /** 그 글에 든 변수: many는 될 수 있는 글을 모두 이어 적은 것, unknown은 값을 모르는 것이 있음 */
  doubt?: Doubt
}
export type Doubt = 'many' | 'unknown'
export type Step = { kind: 'run'; command: Simple } | { kind: 'mark'; mark: string }

const MAX_ALTS = 64
/** 따옴표 없는 heredoc에서 셸이 바꾸는 것: \$ 와 변수 */
const HOLE = /\\([\\$`])|\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*)|([\d@*])|([?$!#-])|\{)/g
/** 변수를 푼 글이 이보다 길어지면 풀지 않고 모르는 것으로 본다 */
const MAX_FILLED = 200_000
/** 따옴표 밖의 { , } 자리 표시: 낱말을 다 읽은 뒤 묶음을 푼다 */
const [OPEN, COMMA, CLOSE] = ['\uE000', '\uE001', '\uE002']
const NAME = /^[A-Za-z_]\w*/
const ASSIGNMENT = /^([A-Za-z_]\w*)=([\s\S]*)$/
/** 이름=값 을 인자로 받아 변수를 정하는 명령 */
const DECLARES: readonly string[] = ['export', 'local', 'declare', 'typeset', 'readonly']
/** 변수에 무엇을 넣을지 실행해 봐야 아는 명령 */
const READS: readonly string[] = ['read', 'mapfile', 'readarray', 'getopts', 'vared', 'unset']
/** 답이 경로가 아닌 짧은 이름이나 번호임을 아는 명령 */
const NAME_ANSWER = /^(?:git\s+(?:branch\s+--show-current|rev-parse\s+(?:--short\s+|--abbrev-ref\s+)?HEAD)|lsof\s+-ti\s*(?:tcp)?:\d+)$/
/** 이 낱말이 나온 뒤에는 변수를 정하는 줄이 실행될지 알 수 없다 */
const UNSURE: readonly string[] = ['if', 'then', 'else', 'elif', 'for', 'while', 'until', 'do', 'case', 'select', 'repeat', 'function', '{', '!']

/** 뒤에 명령이나 묶음이 바로 오는 낱말 */
const OPENERS: readonly string[] = ['if', 'then', 'else', 'elif', 'while', 'until', 'do', '!', '{', '}', 'time']

class Unreadable extends Error {}
const giveUp = (): never => {
  throw new Unreadable()
}

/** 묶음 {a,b}를 푼다. 쉼표가 없는 {a}와 {1..3}은 글로 둔다 */
function expandBraces(text: string): string[] {
  const close = text.indexOf(CLOSE)
  const open = close < 0 ? -1 : text.lastIndexOf(OPEN, close)
  if (open < 0) return [text.replaceAll(OPEN, '{').replaceAll(COMMA, ',').replaceAll(CLOSE, '}')]
  const [before, inside, after] = [text.slice(0, open), text.slice(open + 1, close), text.slice(close + 1)]
  const parts = inside.split(COMMA)
  // {-../} 같은 글자 범위는 . 과 / 를 만들어 낸다
  if (parts.length === 1 && inside.includes('..') && !/^\d+\.\.\d+(?:\.\.\d+)?$/.test(inside)) giveUp()
  const found = parts.length > 1 ? parts.flatMap((part) => expandBraces(before + part + after)) : expandBraces(`${before}{${inside}}${after}`)
  return found.length > MAX_ALTS ? giveUp() : found
}

class Reader {
  private at = 0
  private readonly steps: Step[] = []
  private words: Word[] = []
  private files: Word[] = []
  private input: string | null = null
  private doubt: Doubt | undefined
  private alts: string[] | null = null
  private isGlob = false
  /** 다음 낱말의 쓰임: 인자, 파일, <<< 의 글, << 의 끝 표시 */
  private next: 'word' | 'file' | 'text' = 'word'
  private isAppended = false
  private readonly variables = new Map<string, { alts: readonly string[]; isGlob: boolean }>()
  private readonly unknown = new Set<string>()
  /** 갈래·반복·괄호 안일 수 있다: 변수가 정해지지 않았을 수도 있다 */
  private isUnsure = false
  /** 바로 앞 명령이 정한 변수들 */
  private justSet: string[] = []
  private pending: { end: string; isQuoted: boolean; isIndented: boolean }[] = []

  constructor(
    private readonly text: string,
    /** 셸이 있는 폴더. 하나로 정할 수 없으면 null */
    private readonly here: string | null
  ) {}

  read(): Step[] {
    while (this.at < this.text.length) this.step()
    if (this.pending.length > 0) giveUp()
    this.endCommand()
    return this.steps
  }

  private add(values: readonly string[]): void {
    const alts = (this.alts ?? ['']).flatMap((before) => values.map((value) => before + value))
    this.alts = alts.length > MAX_ALTS ? giveUp() : alts
  }

  private step(): void {
    const { text, at } = this
    const char = text[at]
    if (char === '\n') return this.newLine()
    if (/\s/.test(char)) return this.skip(() => this.endWord())
    // 줄 잇기. 낱말 가운데를 끊은 것은 앞뒤를 다르게 읽을 수 있어 묻는다
    if (char === '\\' && text[at + 1] === '\n') {
      if (/\S/.test(text[at - 1] ?? ' ') && /\S/.test(text[at + 2] ?? ' ')) giveUp()
      this.at += 2
      return
    }
    if (char === '\\') {
      this.add([text[at + 1] ?? giveUp()])
      this.at += 2
      return
    }
    if (char === "'") return this.single()
    if (char === '"') return this.double()
    if (char === '$') return this.dollar(false)
    if (char === '`') giveUp()
    if (char === '<' || char === '>') return this.redirect()
    // zsh의 =ls 는 /bin/ls 이고, =( 는 다른 명령의 답이다
    if (char === '=' && (this.alts === null || this.alts.some((alt) => alt.endsWith('='))) && /^=[\w(./-]/.test(text.slice(at, at + 2))) giveUp()
    if (';&|()'.includes(char)) return this.operator()
    // 주석인지 글인지 셸의 설정에 따라 다르다: 따옴표가 있으면 뒤를 다르게 읽을 수 있다
    if (char === '#' && this.alts === null && /['"`$\\<>;&|()]/.test(text.slice(at).split('\n', 1)[0])) giveUp()
    if ('*?['.includes(char)) this.isGlob = true
    this.add([char === '{' ? OPEN : char === ',' ? COMMA : char === '}' ? CLOSE : char])
    this.at += 1
  }

  private skip(run: () => void): void {
    run()
    this.at += 1
  }

  private single(): void {
    const end = this.text.indexOf("'", this.at + 1)
    if (end < 0) giveUp()
    this.add([this.text.slice(this.at + 1, end)])
    this.at = end + 1
  }

  private double(): void {
    this.add([''])
    for (this.at += 1; this.text[this.at] !== '"'; ) {
      const char = this.text[this.at] ?? giveUp()
      if (char === '`') giveUp()
      if (char === '$') {
        this.dollar(true)
        continue
      }
      if (char === '\\' && this.text[this.at + 1] === '\n') {
        this.at += 2
        continue
      }
      const isEscape = char === '\\' && /["\\$`]/.test(this.text[this.at + 1] ?? '')
      this.add([isEscape ? this.text[this.at + 1] : char])
      this.at += isEscape ? 2 : 1
    }
    this.at += 1
  }

  private dollar(isQuoted: boolean): void {
    const rest = this.text.slice(this.at + 1, this.at + 200)
    // $=이름, $~이름은 zsh가 다시 나누고 펼친다
    if (/^(?:[=~^+]\S|\\\n)/.test(rest)) giveUp()
    if (rest.startsWith('((')) return this.sum()
    if (rest.startsWith('(')) return this.answer()
    const braced = /^\{([A-Za-z_]\w*)\}/.exec(rest)
    const name = braced?.[1] ?? NAME.exec(rest)?.[0]
    if (!name) {
      if (/^[?$!#]/.test(rest)) {
        this.add(['0'])
        this.at += 2
        return
      }
      // $'...' 와 ${...} 의 다른 모양, $1 은 읽지 않는다
      if (/^['"{\d@*-]/.test(rest) && !(isQuoted && /^['"]/.test(rest))) giveUp()
      this.add(['$'])
      this.at += 1
      return
    }
    this.at += 1 + (braced ? braced[0].length : name.length)
    // $이름[1] 은 글의 일부나 목록의 하나다
    if (!braced && /^(?:\[|:[A-Za-z&])/.test(this.text.slice(this.at, this.at + 2))) giveUp()
    const known = name === 'PWD' ? { alts: [this.here ?? giveUp()], isGlob: false } : this.variables.get(name)
    if (!known || this.unknown.has(name)) return giveUp()
    if (known.isGlob && !isQuoted) this.isGlob = true
    this.add(known.alts)
  }

  /** $((1+2)) */
  private sum(): void {
    const found = /^\$\(\([\w\s+*/%()<>=!&|-]*?\)\)/.exec(this.text.slice(this.at, this.at + 200)) ?? giveUp()
    this.add(['0'])
    this.at += found[0].length
  }

  /** $(...) 가운데 답을 아는 것: 지금 폴더, 브랜치 이름, 따옴표 친 heredoc 글 */
  private answer(): void {
    const rest = this.text.slice(this.at)
    const known = /^\$\(([^()'"`$\\;&|<>\n]*)\)/.exec(rest.slice(0, 200))
    const asked = known?.[1].trim() ?? ''
    if (known && (asked === 'pwd' || NAME_ANSWER.test(asked))) {
      this.add([asked === 'pwd' ? (this.here ?? giveUp()) : 'HEAD'])
      this.at += known[0].length
      return
    }
    const text = /^\$\(\s*cat\s+<<-?\s*(['"])(\w+)\1[ \t]*\n/.exec(rest) ?? giveUp()
    const end = new RegExp(`(?:^|\\n)\\t*${text[2]}[ \\t]*\\n?\\s*\\)`).exec(rest.slice(text[0].length)) ?? giveUp()
    this.add([rest.slice(text[0].length, text[0].length + end.index)])
    this.at += text[0].length + end.index + end[0].length
  }

  private redirect(): void {
    // 2> 의 숫자는 인자가 아니다
    if (this.alts?.every((alt) => /^\d+$/.test(alt))) this.alts = null
    this.endWord()
    if (this.next !== 'word') giveUp()
    const rest = this.text.slice(this.at, this.at + 100)
    if (/^[<>]\(/.test(rest)) giveUp()
    const copy = /^[<>]&\s*(?:\d+|-)(?=[\s;&|()]|$)/.exec(rest)
    if (copy) {
      this.at += copy[0].length
      return
    }
    const here = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|(\w+))(?=[\s;&|)<>]|$)/.exec(rest)
    if (here && !rest.startsWith('<<<')) {
      this.pending.push({ end: here[2] ?? here[3] ?? here[4], isQuoted: here[4] === undefined, isIndented: here[1] === '-' })
      this.at += here[0].length
      return
    }
    const mark = /^(?:<<<|<>|<&|<|>>\||>>&|>>!|>>|>&\||>&|>\||>!|>)/.exec(rest) ?? giveUp()
    if (mark[0] === '<' && rest.startsWith('<<')) giveUp()
    this.at += mark[0].length
    this.next = mark[0] === '<<<' ? 'text' : 'file'
    this.isAppended = mark[0].startsWith('>>')
  }

  private operator(): void {
    const { text, at } = this
    // 이름() 은 함수, *(...) 는 zsh의 파일 고르기다
    if (text[at] === '(' && this.alts !== null && !/^\(\s*\)/.test(text.slice(at, at + 20))) giveUp()
    // 명령 뒤의 (...) 는 zsh의 파일 고르기이거나 짧은 for다
    const before = this.alts === null ? this.words.at(-1)?.alts[0] : undefined
    if (text[at] === '(' && before !== undefined && !OPENERS.includes(before) && !/^\(\s*\)/.test(text.slice(at, at + 20))) giveUp()
    // &> 파일
    if (text.startsWith('&>', at)) {
      this.at += 1
      return this.redirect()
    }
    const mark = /^(?:&&|\|\||\|&|;;|&\||&!|[;&|()])/.exec(text.slice(at, at + 2))?.[0] ?? giveUp()
    this.endCommand()
    // 파이프 안이나 뒤에서 도는 줄에서 정한 값은 남지 않을 수 있다
    if (/^(?:\|&?|&[|!]?)$/.test(mark)) for (const name of [...this.justSet]) this.set(name, [], false)
    if (mark === '(') this.isUnsure = true
    this.steps.push({ kind: 'mark', mark })
    this.at += mark.length
  }

  private newLine(): void {
    this.endWord()
    this.at += 1
    for (const { end, isQuoted, isIndented } of this.pending) {
      const lines: string[] = []
      for (;;) {
        if (this.at >= this.text.length) giveUp()
        const stop = this.text.indexOf('\n', this.at)
        const line = this.text.slice(this.at, stop < 0 ? undefined : stop)
        this.at = stop < 0 ? this.text.length : stop + 1
        // 줄 잇기로 끝 표시가 가려질 수 있다
        if (!isQuoted && line.endsWith('\\')) giveUp()
        if ((isIndented ? line.replace(/^\t+/, '') : line) === end) break
        lines.push(line)
      }
      const text = lines.join('\n')
      if (!isQuoted && /`|\$\(/.test(text)) giveUp()
      const body = isQuoted ? text : this.filled(text)
      this.input = `${this.input ?? ''}${body}\n`
    }
    this.pending = []
    this.endCommand()
    this.steps.push({ kind: 'mark', mark: '\n' })
  }

  /** 따옴표 없는 heredoc의 변수를 푼 글. 값이 여럿이면 될 수 있는 글을 모두 이어 적는다 */
  private filled(text: string): string {
    const parts: (readonly string[])[] = []
    let from = 0
    for (const found of text.matchAll(HOLE)) {
      const [whole, escaped, braced, plain, argument, status] = found
      const name = braced ?? plain
      const known = name === undefined || this.unknown.has(name) ? undefined : name === 'PWD' ? (this.here === null ? undefined : [this.here]) : this.variables.get(name)?.alts
      const values = escaped !== undefined ? [escaped] : argument !== undefined ? [''] : status !== undefined ? ['0'] : known
      if (!values) this.doubt = 'unknown'
      parts.push([text.slice(from, found.index)], values ?? [whole])
      from = found.index + whole.length
    }
    parts.push([text.slice(from)])
    const count = parts.reduce((product, values) => Math.min(product * values.length, MAX_ALTS + 1), 1)
    if (count === 1) return parts.map(([value]) => value).join('')
    if (count > MAX_ALTS || count * text.length > MAX_FILLED) {
      this.doubt = 'unknown'
      return text
    }
    this.doubt ??= 'many'
    return parts.reduce<string[]>((all, values) => all.flatMap((before) => values.map((value) => before + value)), ['']).join('\n')
  }

  private endWord(): void {
    if (this.alts === null) return
    // 명령의 인자 자리에 홀로 선 { } 는 다른 명령 묶음의 시작이나 끝이다
    const isBrace = this.alts.length === 1 && [OPEN, CLOSE].includes(this.alts[0])
    if (isBrace && this.next === 'word' && this.words.length > 0 && this.words[0].alts[0] !== 'function' && !this.words.every((word) => OPENERS.includes(word.alts[0]))) giveUp()
    const word: Word = { alts: [...new Set(this.alts.flatMap(expandBraces))], isGlob: this.isGlob }
    if (word.alts.length > MAX_ALTS) giveUp()
    if (this.next === 'file') this.files.push(this.isAppended ? { ...word, isAppended: true } : word)
    else if (this.next === 'text') this.input = `${this.input ?? ''}${word.alts.join('\n')}\n`
    else this.words.push(word)
    ;[this.alts, this.isGlob, this.next] = [null, false, 'word']
  }

  private endCommand(): void {
    this.endWord()
    if (this.next !== 'word') giveUp()
    if (this.words.length > 0 || this.files.length > 0) {
      this.note(this.words)
      this.steps.push({ kind: 'run', command: { words: this.words, files: this.files, input: this.input, ...(this.doubt && { doubt: this.doubt }) } })
    }
    ;[this.words, this.files, this.input, this.doubt] = [[], [], null, undefined]
  }

  /** 이 명령이 정하는 변수들. 앞에서 정한 값도 남긴다: 어느 쪽이 쓰일지 모른다 */
  private note(words: readonly Word[]): void {
    this.justSet = []
    const names = words.map(({ alts }) => alts[0])
    if (names.some((name) => UNSURE.includes(name))) this.isUnsure = true
    const last = this.steps.at(-1)
    const isAlone = names.every((name) => ASSIGNMENT.test(name)) && (last === undefined || (last.kind === 'mark' && [';', '\n'].includes(last.mark)))
    const isSure = isAlone && !this.isUnsure
    const loop = names.findIndex((name) => name === 'for' || name === 'select')
    if (loop >= 0 && names[loop + 2] === 'in') return this.set(names[loop + 1], words.slice(loop + 3), words.length > loop + 3)
    if (names.some((name) => READS.includes(name))) for (const name of names) this.unknown.add(name)
    const isDeclaring = DECLARES.includes(names[0])
    // typeset -L2 는 값을 자른다
    if (isDeclaring && names.some((name) => /^[-+]/.test(name) && !/^-[xrg]+$/.test(name))) giveUp()
    for (const [index, word] of words.entries()) {
      const pairs = word.alts.map((alt) => ASSIGNMENT.exec(alt))
      if (!pairs[0]) {
        if (/^\w+\+=/.test(word.alts[0])) giveUp()
        if (!isDeclaring || index === 0) break
        continue
      }
      this.set(pairs[0][1], [{ alts: pairs.map((pair) => pair?.[2] ?? giveUp()), isGlob: word.isGlob }], isSure)
    }
  }

  /** isSure가 거짓이면 정해지지 않아 빈 값일 수도 있다 */
  private set(name: string, values: readonly Word[], isSure: boolean): void {
    this.justSet.push(name)
    const before = this.variables.get(name)
    const alts = [...new Set([...(before?.alts ?? []), ...values.flatMap((value) => value.alts), ...(isSure ? [] : [''])])]
    if (alts.length > MAX_ALTS) giveUp()
    this.variables.set(name, { alts, isGlob: (before?.isGlob ?? false) || values.some((value) => value.isGlob) })
  }
}

/** 명령을 읽는다. 다 알 수 없으면 null */
export function readShellLine(command: string, here: string | null): Step[] | null {
  if (/[\uE000-\uE002\0]|\\\r/.test(command)) return null
  try {
    return new Reader(command.replace(/\r\n/g, '\n'), here).read()
  } catch (error) {
    if (error instanceof Unreadable) return null
    throw error
  }
}
