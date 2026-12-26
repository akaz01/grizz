// 메인이 정한 값(파일 경로 등) 하나를 셸 명령줄의 인자 하나로 안전하게 감싼다.
// 안전하게 감쌀 수 없는 글자가 있으면 null을 돌려준다. (그때는 실행하지 않는다)
import type { ShellKind } from '../../shared/ipc'

const BACKSLASH = String.fromCharCode(0x5c)
// 제어 문자(줄바꿈 등)와 큰따옴표는 어느 셸에서도 받지 않는다. (Windows 경로에는 원래 올 수 없다)
const NEVER_ALLOWED = /[\x00-\x1f\x7f"]/
// cmd는 따옴표 안에서도 %이름% 을 환경 변수로 바꾸고, 지연 확장이 켜져 있으면 !이름! 도 바꾼다.
const CMD_EXPANDS = /[%!]/
// PowerShell은 굽은 작은따옴표(‘ ’ ‚ ‛)도 작은따옴표로 읽는다. (원문에 글자를 직접 쓰지 않으려고 번호로 만든다)
const POWERSHELL_SINGLE_QUOTES = new RegExp(`['${String.fromCharCode(0x2018, 0x2019, 0x201a, 0x201b)}]`, 'g')

/** 셸에 맞게 감싼 인자 하나. 감쌀 수 없으면 null */
export function quoteShellArg(value: string, shell: ShellKind): string | null {
  if (value.length === 0 || NEVER_ALLOWED.test(value)) return null
  switch (shell) {
    case 'powershell':
      // 작은따옴표 글 안에서는 작은따옴표를 두 번 쓰면 글자 하나가 된다.
      return `'${value.replace(POWERSHELL_SINGLE_QUOTES, (quote) => quote + quote)}'`
    case 'cmd':
      return CMD_EXPANDS.test(value) ? null : `"${value}"`
    case 'gitbash':
    case 'zsh':
      // 작은따옴표 글 안은 모두 글자 그대로다. 작은따옴표만 '\'' 로 끊어 넣는다.
      return `'${value.replace(/'/g, `'${BACKSLASH}''`)}'`
  }
}
