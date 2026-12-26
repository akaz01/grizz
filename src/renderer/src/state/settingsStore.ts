// 메인이 저장하는 사용자 설정을 화면에서 쓰기 위한 저장소
import { create } from 'zustand'
import { DEFAULT_SETTINGS, type AvailableShells, type Settings, type SettingsPatch } from '../../../shared/settings'
import { changeLanguage } from './language'
import { getTheme } from './theme'
import { applyFontSize, applyTheme } from '../terminal/sessionRegistry'
import { IS_MAC } from '../../../shared/platform'
import { getLanguage, t } from '../../../shared/i18n'

interface SettingsUiState {
  settings: Settings
  shells: AvailableShells
  error: string | null
  load(): Promise<void>
  update(patch: SettingsPatch): Promise<void>
  /** 자주 쓰는 부탁 하나를 저장하거나 지운다. 안 되면 까닭을 돌려준다. */
  changeRequest(action: 'save' | 'remove', text: string): Promise<string | null>
}

export const useSettings = create<SettingsUiState>((set) => ({
  settings: { ...DEFAULT_SETTINGS, language: getLanguage(), theme: getTheme() },
  shells: { powershell: !IS_MAC, cmd: !IS_MAC, gitbash: false, zsh: IS_MAC },
  error: null,
  async load() {
    try {
      const [settings, shells] = await Promise.all([
        window.multiterm.settings.get(),
        window.multiterm.settings.availableShells()
      ])
      applyFontSize(settings.fontSize)
      changeLanguage(settings.language)
      applyTheme(settings.theme)
      set({ settings, shells })
    } catch {
      set({ error: t('설정을 불러오지 못했어요. 기본값으로 동작해요.') })
    }
  },
  async update(patch) {
    const result = await window.multiterm.settings.update(patch)
    if (!result.ok) {
      set({ error: result.error })
      return
    }
    applyFontSize(result.data.fontSize)
    changeLanguage(result.data.language)
    applyTheme(result.data.theme)
    set({ settings: result.data, error: null })
  },
  async changeRequest(action, text) {
    const result = await window.multiterm.settings.changeRequest(action, text)
    if (!result.ok) return result.error
    applyFontSize(result.data.fontSize) // 처음에 설정을 못 불러왔다면 이때 제대로 된 설정이 온다
    set({ settings: result.data, error: null })
    return null
  }
}))
