// 앱이 붙인 터미널 이름("터미널 1"). 저장은 만들 때의 언어 그대로 두고, 보일 때만 지금 언어로 바꾼다.
import { t } from './i18n'

const AUTO_SHELL_TITLE = /^(?:터미널|Terminal) (\d+)$/

export const shellTitle = (n: number): string => `${t('터미널')} ${n}`

/** 앱이 붙인 이름이면 지금 언어의 이름, 아니면 그대로 */
export function localTabTitle(title: string): string {
  const number = AUTO_SHELL_TITLE.exec(title)?.[1]
  return number === undefined ? title : shellTitle(Number(number))
}
