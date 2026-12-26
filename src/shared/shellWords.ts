// 명령 한 줄을 셸(Git Bash·PowerShell·cmd)이 읽는 그대로 낱말로 나눈다. 프로젝트 밖의 일인지 볼 때 쓴다. (main/orchestration/insideCommand.ts)
// 뜻을 확실히 아는 모양만 읽는다. 변수, 치환($(...)·`), 묶음(( ) { }), 특이한 글자가 하나라도 있으면 null: 부르는 쪽은 사용자에게 묻는다.
// (scriptRuns.ts의 나누기는 자동 수락이 이미 아는 모양이라고 판정한 명령만 받는 간단한 것이다)
import type { ShellKind } from './ipc'

export interface ShellWord {
  /** 따옴표와 이스케이프를 푼 글 */
  text: string
  /** 따옴표로 감싸거나 숨긴 곳이 있는지 */
  isQuoted: boolean
  /** 감싸지 않은 별표나 {a,b} 가 있어 셸이 여러 이름으로 펼친다 (Git Bash). 글 자리에 있어도 파일 이름이 된다 */
  isExpanded: boolean
}

/** 앞 명령과 이어진 방식 */
export type StepJoint = ';' | '&&' | '||' | '|' | '&'

export interface ShellCommand {
  words: readonly ShellWord[]
  /** 출력·입력을 잇는 파일 (버리는 곳은 뺀다) */
  files: readonly string[]
  joint: StepJoint
  /** & 로 끝나 뒤에서 돈다 (앞의 && 묶음까지 모두) */
  isBackground: boolean
}

/** 보이지 않거나 셸마다 다르게 읽는 글자: 제어 글자, 특수한 빈칸, 너비 없는 글자, 글 방향을 바꾸는 글자 */
const ODD_CHARS = /[\x00-\x08\x0B-\x1F\x7F-\xA0\u061C\u1680\u180E\u2000-\u200F\u2028-\u202F\u205F-\u206F\u3000\uFEFF\uFFF9-\uFFFF]/
/** PowerShell이 따옴표나 - 로 읽는 다른 글자 */
const POWERSHELL_LOOKALIKES = /[\u2010-\u2015\u2018-\u201F\u2212]/
/** cmd의 지연 확장 !이름! */
const CMD_DELAYED = /![^!\s]+!/
const BASH_HEREDOC_TEXT = /\$\(cat <<(['"])([A-Za-z_]\w*)\1\n/y
const HEREDOC_MARK = /(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n$`\\]+)"|([A-Za-z_]\w*))/y
const BASH_LITERAL_BRACES = /\{\w*\}/y
/** 앞이 정해져 있어 옵션이 될 수 없는 이름의 묶음: src/{a,b}.ts */
const BASH_NAME_BRACES = /\{[\w.,@/-]*\}/y
/** 값이 정해져 있어 경로를 숨길 수 없는 PowerShell 변수 */
const POWERSHELL_CONSTANT = /\$(?:\?|(?:LASTEXITCODE|true|false|null)(?![\w:.[]))/iy
/** 큰따옴표 안에서 변수가 아닌 $ */
const LONE_DOLLAR = /\$(?=[\s".,:%/)])/y

class Unreadable extends Error {}
const fail = (): never => {
  throw new Unreadable()
}

interface Heredoc {
  tag: string
  /** <<- : 끝 표시 앞의 탭을 뗀다 */
  isIndented: boolean
  /** 끝 표시를 따옴표로 감쌌다: 글 속의 $ 를 바꾸지 않는다 */
  isLiteral: boolean
}

class Reader {
  private at = 0
  private readonly commands: ShellCommand[] = []
  private words: ShellWord[] = []
  private files: string[] = []
  private joint: StepJoint = ';'
  private heredocs: Heredoc[] = []

  constructor(
    private readonly text: string,
    private readonly shell: ShellKind
  ) {}

  read(): ShellCommand[] {
    while (this.at < this.text.length) {
      const char = this.text[this.at]
      if (char === ' ' || char === '\t') this.at++
      // Git Bash: 줄 끝의 역슬래시는 다음 줄로 잇는다
      else if (this.shell === 'gitbash' && this.text.startsWith('\\\n', this.at)) this.at += 2
      else if (char === '\n') this.endLine()
      else if (char === '#' && this.shell !== 'cmd') this.skipComment()
      else if (!this.readOperator(char)) this.readArgument()
    }
    if (this.heredocs.length > 0) fail()
    this.endCommand(';')
    return this.commands
  }

  /** 자리를 옮기지 않고 이 자리에서 맞춰 본다. 맞으면 그 뒤로 옮긴다 */
  private take(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.at
    const found = pattern.exec(this.text)
    if (found) this.at += found[0].length
    return found
  }

  private endCommand(next: StepJoint): void {
    if (this.words.length > 0 || this.files.length > 0) {
      this.commands.push({ words: this.words, files: this.files, joint: this.joint, isBackground: next === '&' })
      this.joint = next
    } else if (next !== ';') {
      // 앞이 빈 이음 (&& 로 시작하기 등)
      fail()
    }
    this.words = []
    this.files = []
  }

  private endLine(): void {
    if (this.shell === 'cmd') fail()
    this.at++
    // && 나 | 뒤의 줄바꿈은 명령을 끝내지 않는다
    if (this.words.length > 0 || this.files.length > 0) this.endCommand(';')
    for (const heredoc of this.heredocs) this.skipHeredoc(heredoc)
    this.heredocs = []
  }

  private skipComment(): void {
    const end = this.text.indexOf('\n', this.at)
    this.at = end < 0 ? this.text.length : end
  }

  private skipHeredoc({ tag, isIndented, isLiteral }: Heredoc): void {
    for (;;) {
      if (this.at >= this.text.length) fail()
      const end = this.text.indexOf('\n', this.at)
      const line = this.text.slice(this.at, end < 0 ? undefined : end)
      this.at = end < 0 ? this.text.length : end + 1
      if ((isIndented ? line.replace(/^\t+/, '') : line) === tag) return
      if (!isLiteral && /[$`\\]/.test(line)) fail()
    }
  }

  /** 명령을 잇거나 파일로 잇는 글자면 처리하고 true */
  private readOperator(char: string): boolean {
    const isDouble = this.text[this.at + 1] === char
    if (char === ';' && this.shell !== 'cmd') {
      this.at++
      if (this.words.length > 0 || this.files.length > 0) this.endCommand(';')
      return true
    }
    if (char === '&') {
      if (this.text[this.at + 1] === '>' && this.shell === 'gitbash') {
        this.at++
        this.readRedirect('>')
        return true
      }
      if (!isDouble && this.shell === 'powershell') fail()
      this.at += isDouble ? 2 : 1
      this.endCommand(isDouble ? '&&' : this.shell === 'cmd' ? ';' : '&')
      return true
    }
    if (char === '|') {
      if (this.text[this.at + 1] === '&') fail()
      this.at += isDouble ? 2 : 1
      this.endCommand(isDouble ? '||' : '|')
      return true
    }
    if (char === '(' || char === ')') fail()
    if (char !== '<' && char !== '>') return false
    this.readRedirect(char)
    return true
  }

  private readRedirect(char: '<' | '>'): void {
    this.at++
    const next = this.text[this.at]
    if (char === '<') {
      if (this.shell === 'powershell' || next === '(' || next === '>' || next === '&') fail()
      if (next === '<') {
        if (this.shell === 'cmd' || this.text[this.at + 1] === '<') fail()
        this.at++
        const mark = this.take(HEREDOC_MARK) ?? fail()
        // EOF-x 처럼 이어지면 끝 표시가 다르다
        if (this.at < this.text.length && !/[\s;&|<>]/.test(this.text[this.at])) fail()
        this.heredocs.push({ tag: mark[2] ?? mark[3] ?? mark[4], isIndented: mark[1] === '-', isLiteral: mark[4] === undefined })
        return
      }
    } else {
      if (next === '>') this.at++
      else if (next === '|' || next === '(') fail()
      if (this.text[this.at] === '&') {
        this.at++
        if (!this.take(/[0-9](?=[\s;|&]|$)/y)) fail()
        return
      }
    }
    this.take(/[ \t]+/y)
    const isDiscard = this.shell === 'powershell' && this.take(/\$null(?=[\s;|]|$)/iy) !== null
    if (isDiscard) return
    if (this.at >= this.text.length || /[\s;&|<>()]/.test(this.text[this.at])) fail()
    const { text, isQuoted } = this.readWord()
    if (text === '' && !isQuoted) fail()
    const discard = this.shell === 'cmd' ? /^nul$/i : /^\/dev\/null$/
    if (this.shell === 'powershell' || !discard.test(text)) this.files.push(text)
  }

  private readArgument(): void {
    const start = this.at
    const word = this.readWord()
    if (this.at === start) fail()
    const next = this.text[this.at]
    // 2> 처럼 바로 붙은 숫자는 낱말이 아니라 출력의 번호다
    const isStream = !word.isQuoted && (next === '>' || next === '<') && (/^[0-9]$/.test(word.text) || (word.text === '*' && this.shell === 'powershell'))
    if (!isStream) this.words.push(word)
  }

  private readWord(): ShellWord {
    if (this.shell === 'gitbash') return this.readBashWord()
    return this.shell === 'powershell' ? this.readPowerShellWord() : this.readCmdWord()
  }

  private readBashWord(): ShellWord {
    let text = ''
    let isQuoted = false
    let isExpanded = false
    while (this.at < this.text.length) {
      const char = this.text[this.at]
      if (/[\s;&|<>()]/.test(char)) break
      if (char === "'") {
        const end = this.text.indexOf("'", this.at + 1)
        if (end < 0) fail()
        text += this.text.slice(this.at + 1, end)
        this.at = end + 1
        isQuoted = true
      } else if (char === '"') {
        text += this.readBashDouble()
        isQuoted = true
      } else if (char === '\\') {
        const next = this.text[this.at + 1] ?? fail()
        this.at += 2
        if (next === '\n') continue
        text += next
        isQuoted = true
      } else if (char === '$') {
        if (this.text[this.at + 1] !== '?') fail()
        text += '0'
        this.at += 2
      } else if (char === '`') fail()
      else if (char === '{') {
        const plain = this.take(BASH_LITERAL_BRACES)
        const names = plain ?? (/^[\w.@/]/.test(text) && !isQuoted ? this.take(BASH_NAME_BRACES) : null) ?? fail()
        // {Y..a} 는 두 글자 사이의 모든 글자가 된다: 그 사이에는 \\ 와 ` 도 있다
        if (names[0].includes('..')) fail()
        text += names[0]
        isExpanded ||= !plain
      } else {
        isExpanded ||= /[*?[]/.test(char)
        text += char
        this.at++
      }
    }
    return { text, isQuoted, isExpanded }
  }

  private readBashDouble(): string {
    let text = ''
    this.at++
    for (;;) {
      const char = this.text[this.at]
      if (char === undefined || char === '`') fail()
      if (char === '"') {
        this.at++
        return text
      }
      if (char === '$') {
        const mark = this.take(BASH_HEREDOC_TEXT)
        if (mark) text += this.readHeredocText(mark[2])
        else if (this.text[this.at + 1] === '?') {
          text += '0'
          this.at += 2
        } else text += (this.take(LONE_DOLLAR) ?? fail())[0]
        continue
      }
      if (char === '\\') {
        const next = this.text[this.at + 1] ?? fail()
        if (next === '\n') fail()
        text += /["\\$`]/.test(next) ? next : char + next
        this.at += 2
        continue
      }
      text += char
      this.at++
    }
  }

  /** "$(cat <<'EOF' … EOF )": 글을 그대로 옮기는 것뿐이라 변수가 아니다. (AI가 커밋 글을 적는 흔한 모양) */
  private readHeredocText(tag: string): string {
    const start = this.at
    this.skipHeredoc({ tag, isIndented: false, isLiteral: true })
    const body = this.text.slice(start, this.at).replace(/\n$/, '').slice(0, -tag.length)
    // $( ) 안에서는 EOF 로 시작하기만 해도 끝으로 읽는 bash가 있다: 그러면 나머지가 명령이 된다
    if (body.split('\n').some((line) => line.trimStart().startsWith(tag))) fail()
    if (!this.take(/[ \t\n]*\)/y)) fail()
    return body.replace(/\n+$/, '')
  }

  private readPowerShellWord(): ShellWord {
    let text = ''
    let isQuoted = false
    /** 낱말의 맨 앞이나 쉼표 바로 뒤 */
    let isStart = true
    while (this.at < this.text.length) {
      const char = this.text[this.at]
      if (/[\s;&|<>]/.test(char)) break
      if (char === "'" || char === '"') {
        text += this.readPowerShellQuote(char)
        isQuoted = true
        // "a"b 는 두 낱말로 읽힌다
        const next = this.text[this.at]
        if (isStart && next !== undefined && !/[\s;,|<>]/.test(next)) fail()
        isStart = false
        continue
      }
      if (isStart && char === '$') {
        if (!this.take(POWERSHELL_CONSTANT)) fail()
        text += '0'
      } else if (isStart && char === '@') {
        text += this.readHereString()
        isQuoted = true
      } else if (/[$`(){}]/.test(char)) fail()
      else {
        text += char
        this.at++
      }
      isStart = char === ','
    }
    if (text === '--%') fail()
    return { text, isQuoted, isExpanded: false }
  }

  private readPowerShellQuote(quote: string): string {
    let text = ''
    this.at++
    for (;;) {
      const char = this.text[this.at]
      if (char === undefined) fail()
      if (char === quote) {
        this.at++
        if (this.text[this.at] !== quote) return text
      } else if (quote === '"' && char === '`') fail()
      else if (quote === '"' && char === '$') {
        text += (this.take(/\$(?=[\s"])/y) ?? fail())[0]
        continue
      }
      text += char
      this.at++
    }
  }

  /** @' … '@ 와, 변수가 없는 @" … "@ */
  private readHereString(): string {
    const quote = this.text[this.at + 1]
    if ((quote !== "'" && quote !== '"') || this.text[this.at + 2] !== '\n') fail()
    const end = this.text.indexOf(`\n${quote}@`, this.at + 2)
    if (end < 0) fail()
    const text = this.text.slice(this.at + 3, end)
    if (quote === '"' && /[$`]/.test(text)) fail()
    this.at = end + 3
    if (this.at < this.text.length && !/[\s;|]/.test(this.text[this.at])) fail()
    return text
  }

  private readCmdWord(): ShellWord {
    let text = ''
    let isQuoted = false
    while (this.at < this.text.length) {
      const char = this.text[this.at]
      if (/[\s&|<>()]/.test(char)) break
      if (char === '"') {
        const end = this.text.indexOf('"', this.at + 1)
        if (end < 0) fail()
        text += this.text.slice(this.at + 1, end)
        this.at = end + 1
        isQuoted = true
      } else {
        text += char
        this.at++
      }
    }
    return { text, isQuoted, isExpanded: false }
  }
}

/** 명령 한 줄의 명령들. 확실히 읽을 수 없으면 null */
export function readShellCommands(line: string, shell: ShellKind): ShellCommand[] | null {
  // 줄 끝의 역슬래시 뒤에 \r 이 있으면 잇지 않고 명령이 끝난다
  if (shell === 'gitbash' && line.includes('\\\r')) return null
  const text = line.replaceAll('\r\n', '\n')
  if (ODD_CHARS.test(text)) return null
  if (shell === 'powershell' && POWERSHELL_LOOKALIKES.test(text)) return null
  // cmd는 % 를 따옴표 안에서도 바꾸고, ^ 는 뒤 글자를 숨긴다
  // \" 와 "" 는 cmd와 프로그램이 따옴표의 끝을 다르게 읽는다
  if (shell === 'cmd' && (/[%^\n]|\\"|""/.test(text) || CMD_DELAYED.test(text))) return null
  try {
    return new Reader(text, shell).read()
  } catch (error) {
    if (error instanceof Unreadable) return null
    throw error
  }
}
