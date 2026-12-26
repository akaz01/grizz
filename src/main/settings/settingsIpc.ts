// 화면의 설정 요청을 처리한다.
import { ipcMain } from 'electron'
import { IPC, type Result } from '../../shared/ipc'
import type { AvailableShells, Settings } from '../../shared/settings'
import { fromMainFrame } from '../ipcGuards'
import { resolveShellLaunch, type ShellEnvironment } from '../pty/shell'
import type { SettingsStore } from './settingsStore'
import { IS_MAC } from '../../shared/platform'
import { getLanguage, setLanguage, t } from '../../shared/i18n'
import type { Theme } from '../../shared/theme'

/** 이 컴퓨터에서 실제로 실행할 수 있는 셸 (Git Bash는 설치되어 있어야 함) */
export function availableShells(shellEnv: ShellEnvironment): AvailableShells {
  return {
    powershell: !IS_MAC,
    cmd: !IS_MAC,
    zsh: IS_MAC,
    gitbash: resolveShellLaunch('gitbash', undefined, shellEnv).ok
  }
}

export interface SettingsChangeListeners {
  onLanguageChange(): void
  onThemeChange(theme: Theme): void
}

export function registerSettingsIpc(settings: SettingsStore, shellEnv: ShellEnvironment, listeners: SettingsChangeListeners): void {
  ipcMain.handle(IPC.settingsGet, (event) => (fromMainFrame(event) ? settings.get() : null))

  ipcMain.handle(IPC.settingsUpdate, (event, patch: unknown): Result<Settings> => {
    if (!fromMainFrame(event)) return { ok: false, error: t('허용되지 않은 요청이에요.') }
    const { theme } = settings.get()
    const result = settings.update(patch)
    // 메인이 알려 주는 글도 바로 그 언어로
    if (result.ok && result.data.language !== getLanguage()) {
      setLanguage(result.data.language)
      listeners.onLanguageChange()
    }
    if (result.ok && result.data.theme !== theme) listeners.onThemeChange(result.data.theme)
    return result
  })

  ipcMain.handle(IPC.settingsChangeRequest, (event, action: unknown, text: unknown): Result<Settings> => {
    if (!fromMainFrame(event)) return { ok: false, error: t('허용되지 않은 요청이에요.') }
    return settings.changeRequest(action, text)
  })

  ipcMain.handle(IPC.settingsShells, (event) => (fromMainFrame(event) ? availableShells(shellEnv) : null))
}
