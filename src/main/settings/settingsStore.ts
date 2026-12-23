// settings.json 읽기·쓰기. (작은 파일이라 바뀔 때마다 바로 쓴다)
// 사용자가 쓴 글(자주 쓰는 부탁)이 들어 있으므로, 못 읽은 파일을 기본값으로 덮어쓰지 않는다.
import { rename } from 'node:fs/promises'
import type { Result } from '../../shared/ipc'
import { saveRequest } from '../../shared/savedRequests'
import { DEFAULT_SETTINGS, type Settings } from '../../shared/settings'
import { readWithRetry, writeWithRetry } from '../safeFile'
import { mergeSettings, parseSettings } from './settingsModel'
import { t, type Language } from '../../shared/i18n'

const DEFAULT_READ_RETRY_MS = 300

interface Loaded {
  settings: Settings
  /** true면 이번 실행에서는 파일에 쓰지 않는다. (원래 파일을 지키기 위해) */
  isReadOnly: boolean
  /** 창이 뜬 뒤 사용자에게 알릴 말 */
  warning: string | null
}

async function load(filePath: string, retryDelayMs: number, systemLanguage: Language): Promise<Loaded> {
  const defaults: Settings = { ...DEFAULT_SETTINGS, language: systemLanguage }
  let text: string | null
  try {
    text = await readWithRetry(filePath, retryDelayMs)
  } catch (error) {
    console.error('[Grizz] 설정을 읽지 못해 이번에는 저장하지 않는다:', error)
    return {
      settings: defaults,
      isReadOnly: true,
      warning: t('설정과 자주 쓰는 부탁을 읽지 못했어요. 저장된 내용을 지키기 위해 이번에는 바꾼 설정을 저장하지 않아요. 앱을 다시 켜 주세요.')
    }
  }
  if (text === null) return { settings: defaults, isReadOnly: false, warning: null } // 처음 실행
  try {
    return { settings: parseSettings(JSON.parse(text), systemLanguage), isReadOnly: false, warning: null }
  } catch {
    // 망가진 파일은 저장한 부탁을 되찾을 수 있게 따로 남긴다. 옮기지 못하면 덮어쓰지 않는다.
    const isKept = await rename(filePath, `${filePath}.broken-${Date.now()}`).then(
      () => true,
      () => false
    )
    return {
      settings: defaults,
      isReadOnly: !isKept,
      warning: isKept
        ? t('설정 파일이 망가져서 기본 설정으로 시작해요. 이전 파일은 따로 보관해 두었어요.')
        : t('설정 파일이 망가져서 기본 설정으로 시작해요. 이전 파일을 지키기 위해 이번에는 바꾼 설정을 저장하지 않아요.')
    }
  }
}

export class SettingsStore {
  private writing: Promise<void> = Promise.resolve()
  /** 아직 파일에 쓰지 못한 변경이 있음 */
  private isDirty = false

  private constructor(
    private readonly filePath: string,
    private settings: Settings,
    private readonly isReadOnly: boolean,
    readonly loadWarning: string | null
  ) {}

  /** systemLanguage: 저장된 언어가 없을 때 쓸 언어 */
  static async open(
    filePath: string,
    readRetryDelayMs = DEFAULT_READ_RETRY_MS,
    systemLanguage: Language = DEFAULT_SETTINGS.language
  ): Promise<SettingsStore> {
    const { settings, isReadOnly, warning } = await load(filePath, readRetryDelayMs, systemLanguage)
    return new SettingsStore(filePath, settings, isReadOnly, warning)
  }

  get(): Settings {
    return this.settings
  }

  update(patch: unknown): Result<Settings> {
    const result = mergeSettings(this.settings, patch)
    return result.ok ? this.apply(result.data) : result
  }

  /** 자주 쓰는 부탁 하나를 저장하거나 지운다. (화면의 옛 목록으로 덮이지 않게 바뀐 것 하나만 받는다) */
  changeRequest(action: unknown, text: unknown): Result<Settings> {
    if (typeof text !== 'string' || (action !== 'save' && action !== 'remove')) return { ok: false, error: t('저장할 부탁이 올바르지 않아요.') }
    if (this.isReadOnly) return { ok: false, error: t('설정 파일을 읽지 못해서 지금은 바꿀 수 없어요. 앱을 다시 켜 주세요.') }
    const { savedRequests } = this.settings
    if (action === 'remove') return this.apply({ ...this.settings, savedRequests: savedRequests.filter((saved) => saved !== text) })
    const saved = saveRequest(savedRequests, text)
    return saved.ok ? this.apply({ ...this.settings, savedRequests: saved.data }) : saved
  }

  /** 남은 변경을 쓰고 끝날 때까지 기다린다. (앱 종료 때. 앞에서 쓰지 못한 것도 다시 써 본다) */
  flush(): Promise<void> {
    this.queueWrite()
    return this.writing
  }

  private apply(settings: Settings): Result<Settings> {
    this.settings = settings
    this.isDirty = true
    this.queueWrite()
    return { ok: true, data: settings }
  }

  private queueWrite(): void {
    this.writing = this.writing.then(async () => {
      if (this.isReadOnly || !this.isDirty) return
      const snapshot = this.settings
      try {
        await writeWithRetry(this.filePath, JSON.stringify(snapshot, null, 2))
        if (this.settings === snapshot) this.isDirty = false
      } catch (error) {
        console.error('[Grizz] 설정 저장 실패 (다음 변경이나 종료 때 다시 시도):', error)
      }
    })
  }
}
