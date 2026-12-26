// 시험이 도는 컴퓨터에서 Claude와 앱이 실제로 쓰는 셸과 도구 이름, 전체 경로의 모양
import type { ShellKind } from '../../src/shared/ipc'

export const IS_WINDOWS = process.platform === 'win32'
/** Claude의 Bash 도구가 쓰는 셸 */
export const BASH_SHELL: ShellKind = IS_WINDOWS ? 'gitbash' : 'zsh'
/** 지휘자가 가장 흔히 쓰는 셸과 도구 */
export const MAIN_SHELL: ShellKind = IS_WINDOWS ? 'powershell' : 'zsh'
export const MAIN_TOOL = IS_WINDOWS ? 'PowerShell' : 'Bash'
/** 드라이브부터 적은 경로 (맥은 / 부터) */
export const fullPath = (...parts: string[]): string => (IS_WINDOWS ? ['C:', ...parts].join('\\') : `/${parts.join('/')}`)
