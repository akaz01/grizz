// 맥에서 보이는 키 이름. 글과 번역은 Windows의 키(Ctrl+Shift+B)로 한 벌만 두고, 맥에서는 보여 줄 때 바꾼다.
// (실제로 듣는 키는 shortcutMap.ts의 macShortcut과 맞아야 한다)
import { IS_MAC } from '../../../shared/platform'
import { t } from '../../../shared/i18n'

/** 긴 것부터 견준다 (Ctrl+Shift+1 이 Ctrl+... 의 일부로 바뀌지 않게) */
const MAC_KEYS: readonly (readonly [windows: string, mac: string])[] = [
  ['Ctrl+Shift+Tab', '⌃⇧Tab'],
  ['Ctrl+Shift+F', '⌘F'],
  ['Ctrl+Shift+P', '⌘P'],
  ['Ctrl+Shift+1', '⌘T'],
  ['Ctrl+Shift+W', '⌘W'],
  ['Ctrl+Shift+B', '⌘B'],
  ['Ctrl+Shift+', '⌘⇧'],
  ['Ctrl+Tab', '⌃Tab'],
  ['Ctrl+`', '⌃`'],
  ['Ctrl+', '⌘'],
  ['Ctrl', '⌘'],
  ['Alt+Enter', '⌥Enter']
]

export const toMacKeys = (text: string): string => MAC_KEYS.reduce((changed, [windows, mac]) => changed.replaceAll(windows, mac), text)

/** 키 이름이 든 글을 이 컴퓨터의 키로 */
export const keysOf = (text: string): string => (IS_MAC ? toMacKeys(text) : text)

/** 키 이름이 든 글의 번역 */
export const tKeys = (...args: Parameters<typeof t>): string => keysOf(t(...args))
