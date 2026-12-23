// 화면 테마(다크·화이트)와, 메인이 그리는 창 부분(바탕·제목줄)의 색
export type Theme = 'dark' | 'light'
export const THEMES: readonly Theme[] = ['dark', 'light']
export const DEFAULT_THEME: Theme = 'dark'

export const isTheme = (value: unknown): value is Theme => THEMES.includes(value as Theme)

export interface WindowColors {
  /** 화면이 그려지기 전의 창 바탕 (theme.css의 --bg) */
  background: string
  /** 창 단추가 놓인 자리 (theme.css의 --panel 과 같아야 막대에 자연스럽게 붙는다) */
  titleBar: string
  /** 최소화·최대화·닫기 기호 (theme.css의 --text-dim) */
  symbol: string
}

export const WINDOW_COLORS: Record<Theme, WindowColors> = {
  dark: { background: '#121017', titleBar: '#1c1c1f', symbol: '#bcbcc4' },
  light: { background: '#ffffff', titleBar: '#f3f3f5', symbol: '#4a4a54' }
}
