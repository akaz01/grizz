// 같은 시험을 Windows(PowerShell)와 맥(zsh)에서 돌리기 위해 다른 글만 고른다.
export const IS_WINDOWS = process.platform === 'win32'
export const byHost = (windows: string, mac: string): string => (IS_WINDOWS ? windows : mac)
/** 늘 있는 첫 탭의 이름 */
export const FIRST_SHELL = byHost('PowerShell', '터미널')

/** 맥에서 ⌘⇧로 쓰는 앱 단축키의 글자. 나머지는 ⌘만 쓴다 */
const WITH_SHIFT = /^(?:Key)?[EGO]$|^Arrow/
/** Windows의 앱 단축키(Control+Shift+KeyW)를 이 컴퓨터의 것으로 */
export function appKey(windows: string): string {
  if (IS_WINDOWS || /(?:Tab|Backquote|`)$/.test(windows)) return windows
  const key = windows.split('+').at(-1) ?? ''
  if (!windows.startsWith('Control+Shift+')) return `Meta+${key}`
  if (WITH_SHIFT.test(key)) return `Meta+Shift+${key}`
  return `Meta+${/^(?:Digit)?1$/.test(key) ? 'KeyT' : key.length === 1 ? `Key${key}` : key}`
}
