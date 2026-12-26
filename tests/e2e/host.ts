// 같은 시험을 Windows(PowerShell)와 맥(zsh)에서 돌리기 위해 다른 글만 고른다.
export const IS_WINDOWS = process.platform === 'win32'
export const byHost = (windows: string, mac: string): string => (IS_WINDOWS ? windows : mac)
/** 늘 있는 첫 탭의 이름 */
export const FIRST_SHELL = byHost('PowerShell', '터미널')
