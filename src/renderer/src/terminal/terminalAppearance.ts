// 터미널의 글꼴·색과, 시작할 때의 버벅임을 줄이는 "글꼴 미리 데우기"
import type { ITheme } from '@xterm/xterm'
import type { Theme } from '../../../shared/theme'

export const TERMINAL_FONT_FAMILY = "'Cascadia Mono', 'D2Coding', Consolas, 'Malgun Gothic', monospace"
export const TERMINAL_FONT_SIZE = 14

const DARK: ITheme = {
  background: '#121017',
  foreground: '#dedae8',
  cursor: '#b49bf0',
  selectionBackground: '#40385a',
  // 어두운 바탕에서도 잘 읽히는 열여섯 색 (빨강·파랑이 기본값은 너무 어둡다)
  black: '#2d2839',
  red: '#ee8c94',
  green: '#8fd3b0',
  yellow: '#efc27a',
  blue: '#8fb4f0',
  magenta: '#c3a8f5',
  cyan: '#84cfd8',
  white: '#dedae8',
  brightBlack: '#8a839c',
  brightRed: '#f7a9af',
  brightGreen: '#abe3c6',
  brightYellow: '#f7d59b',
  brightBlue: '#b0cbf7',
  brightMagenta: '#d3c4f8',
  brightCyan: '#a5e0e7',
  brightWhite: '#ffffff'
}

const LIGHT: ITheme = {
  background: '#ffffff',
  foreground: '#1c1c20',
  cursor: '#6a48c4',
  selectionBackground: '#d9cdf6',
  // 흰 바탕에서 읽히게 모두 진한 쪽으로 (흰색·밝은 흰색도 글자로 쓰이므로 짙은 회색)
  black: '#1c1c20',
  red: '#b3303c',
  green: '#1f7a52',
  yellow: '#8a5a00',
  blue: '#2b5fb8',
  magenta: '#7a45b8',
  cyan: '#14707c',
  white: '#55555f',
  brightBlack: '#63636d',
  brightRed: '#c43a47',
  brightGreen: '#23855a',
  brightYellow: '#96640a',
  brightBlue: '#3069c9',
  brightMagenta: '#8650c6',
  brightCyan: '#177c89',
  brightWhite: '#1c1c20'
}

export interface TerminalColors {
  theme: ITheme
  /**
   * 글자와 바탕의 대비가 이보다 낮으면 xterm이 글자색을 고쳐 그린다. (1: 고치지 않음)
   * AI는 어두운 바탕에 맞춘 제 색을 쓰므로 흰 바탕에서는 WCAG AA(4.5)까지 진하게 한다. 다크에서는 계산을 아예 하지 않는다.
   */
  minimumContrastRatio: number
}

export const TERMINAL_COLORS: Record<Theme, TerminalColors> = {
  dark: { theme: DARK, minimumContrastRatio: 1 },
  light: { theme: LIGHT, minimumContrastRatio: 4.5 }
}

// Claude·Codex 화면에 자주 나오는데 기본 글꼴에 없어서 Windows가 다른 글꼴을 찾아야 하는 글자들.
// 처음 그릴 때 글꼴을 찾느라 화면이 0.1~0.3초 멈추므로, 앱이 한가할 때 미리 한 번 그려 둔다.
const WARMUP_TEXT = [
  '✻✶✳✢✽·•●○◐◑◒◓⏵⏺⎿›‹»«…→←↑↓⇧⌘⚠✓✔✗✘★☆♦◆▶▷◀',
  '─│┌┐└┘├┤┬┴┼╭╮╰╯═║╔╗╚╝▏▕█▓▒░▀▄',
  '✨🚀✅❌⚡🔥💡📁📄🔧⚙️👉🎉',
  '가나다라마바사아자차카타파하는을를이가에서으로합니다했습니다파일코드실행수정완료'
].join('')

/** 화면이 한가할 때 특수 기호·이모지·한글 글꼴을 미리 불러온다. (실패해도 앱 동작에는 영향 없음) */
export function warmUpTerminalFonts(): void {
  const run = (): void => {
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 32
    const context = canvas.getContext('2d')
    if (!context) return
    for (const weight of ['normal', 'bold']) {
      context.font = `${weight} ${TERMINAL_FONT_SIZE}px ${TERMINAL_FONT_FAMILY}`
      context.fillText(WARMUP_TEXT, 0, TERMINAL_FONT_SIZE)
    }
  }
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(run, { timeout: 2000 })
  } else {
    setTimeout(run, 300)
  }
}
