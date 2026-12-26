// 맥(zsh)에서만 뜻이 달라지는 명령을 걸러내기 위해 명령을 낱말로 나눈다. (autoAccept.ts의 규칙을 이미 통과한 명령만 받는다)

export interface ZshWord {
  text: string
  /** 따옴표 밖에 * 나 ? 가 있어 셸이 파일 이름으로 펼치는 낱말인지 */
  isGlob: boolean
}
export interface ZshCommand {
  words: readonly ZshWord[]
  /** 앞이나 뒤가 | 로 이어졌는지 */
  isPiped: boolean
  /** 앞의 명령이 어떻게 끝났느냐에 따라 돌지 않을 수도 있는지 (&& 와 || 뒤) */
  isConditional: boolean
}

/** 따옴표 밖의 이음 글자로 나눈 명령들 (2>&1 의 & 는 이음 글자가 아니다) */
export function zshCommands(line: string): ZshCommand[] {
  const commands: ZshCommand[] = []
  let words: ZshWord[] = []
  let word: ZshWord | null = null
  let quote = ''
  let before = ''
  const add = (char: string, isGlob = false): void => {
    word = { text: (word?.text ?? '') + char, isGlob: isGlob || (word?.isGlob ?? false) }
  }
  const endWord = (): void => {
    if (word) words = [...words, word]
    word = null
  }
  const endCommand = (joint: string): void => {
    endWord()
    // 이음 글자 뒤에서 줄을 바꾸면 빈 명령이 생긴다: 앞의 이음 글자를 그대로 둔다
    if (words.length === 0) return
    commands.push({ words, isPiped: before === '|' || joint === '|', isConditional: before === '&&' || before === '||' })
    words = []
    before = joint
  }
  for (let at = 0; at < line.length; at++) {
    const char = line[at]
    if (quote) {
      if (char === quote) quote = ''
      else add(char)
    } else if (char === '"' || char === "'") {
      quote = char
      add('')
    } else if (char === '|' || (char === '&' && line[at - 1] !== '>')) {
      const isDouble = line[at + 1] === char
      endCommand(isDouble ? char + char : char)
      if (isDouble) at++
    } else if (/[;\n]/.test(char)) endCommand(char)
    else if (/\s/.test(char)) endWord()
    else add(char, char === '*' || char === '?')
  }
  endCommand('')
  return commands
}

export const SEARCH_TOOL = /^(?:[ef]?grep|rg)$/
/**
 * 찾는 도구에 붙여도 되는 옵션 글자. 규칙은 대소문자를 가리지 않으므로 대문자는 여기서 고른다.
 * 맥의 Claude는 grep 대신 ugrep을 쓴다: -O는 확장자 고르기(.env도 나온다), -R과 -S는 링크 따라가기다. rg의 -L도 링크를 따라간다. (grep의 -L은 맞지 않는 파일의 이름이다)
 */
const PLAIN_FLAGS = /^-[a-zABCEFHI0-9]*$/

/**
 * zsh에서만 위험한 모양인지.
 * - 줄 끝의 \r: zsh는 낱말의 글자로 읽는다. (a.js 가 아니라 이름이 "a.js\r"인 파일)
 * - ls의 -L과 -H: 링크 너머의 폴더를 보여 준다
 * - git의 -c: 설정을 바꾼다 (규칙은 -C 폴더로 읽는다)
 * - 대문자가 든 명령 이름: 디스크가 대소문자를 가리지 않아 CD는 폴더를 옮기지 않는 다른 프로그램(/usr/bin/cd)이 된다
 */
export function isRiskyInZsh(command: string): boolean {
  if (command.includes('\r')) return true
  return zshCommands(command).some(({ words: [head, ...rest] }) => {
    if (/[A-Z]/.test(head.text)) return true
    if (head.text === 'ls' && rest.some(({ text }) => /^-[a-zA-Z0-9]*[LH]/.test(text))) return true
    if (head.text === 'git' && rest.some(({ text }) => text === '-c')) return true
    return SEARCH_TOOL.test(head.text) && rest.some(({ text }) => /^-[a-z0-9]*[A-Z]/.test(text) && !PLAIN_FLAGS.test(head.text === 'rg' ? text : text.replaceAll('L', '')))
  })
}
