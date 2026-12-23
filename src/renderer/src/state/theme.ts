// 화면의 테마: 창을 열 때 메인이 주소(?theme=)로 알려 준 색으로 시작하고, 설정에서 바꾸면 곧바로 바뀐다.
import { DEFAULT_THEME, isTheme, type Theme } from '../../../shared/theme'

let current: Theme = DEFAULT_THEME

export const getTheme = (): Theme => current

/** 화면 색을 바꾼다. (색은 theme.css가 정한다. 이미 떠 있는 터미널은 sessionRegistry.applyTheme이 바꾼다) */
export function showTheme(theme: Theme): void {
  current = theme
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme
}

// 첫 그림부터 맞는 색으로 나오게 이 파일을 불러올 때 바로 정한다. (다른 색이 번쩍이지 않게)
if (typeof window !== 'undefined') {
  const first = new URLSearchParams(window.location?.search).get('theme')
  if (isTheme(first)) showTheme(first)
}
