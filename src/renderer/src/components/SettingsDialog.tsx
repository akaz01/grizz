import { IS_MAC } from '../../../shared/platform'
import { tKeys } from '../shortcuts/macKeys'
import {
  AGENT_KINDS,
  AGENT_LABEL,
  AUTO_JOBS,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  SHELL_KINDS,
  shellLabel,
  type AgentKind,
  type AutoJob,
  type WorkerChoice
} from '../../../shared/settings'
import { useSettings } from '../state/settingsStore'
import { SpeechSettings } from './SpeechSettings'
import { VersionSettings } from './UpdateParts'
import { closeOnBackdrop, useDialogKeys } from './useDialogKeys'
import { LANGUAGES, t, type Language, type TextKey } from '../../../shared/i18n'
import { THEMES, type Theme } from '../../../shared/theme'
import { useLanguage } from '../state/language'

/** 언어 이름은 옮기지 않고 그 언어로 적는다 */
const LANGUAGE_NAME: Record<Language, string> = { ko: '한국어', en: 'English' }
const THEME_NAME: Record<Theme, TextKey> = { dark: '다크 모드', light: '화이트 모드' }

interface AgentChoiceProps<T extends WorkerChoice> {
  label: string
  value: T
  options: readonly T[]
  onChoose: (agent: T) => void
}

/** AI 하나를 고르는 줄 (AI가 늘어도 자리가 늘지 않게 펼쳐서 고른다) */
function AgentChoice<T extends WorkerChoice>({ label, value, options, onChoose }: AgentChoiceProps<T>) {
  return (
    <div className="settings__row settings__row--agent">
      <span>{label}</span>
      <select
        className="settings__select settings__select--agent"
        aria-label={label}
        value={value}
        onChange={(event) => onChoose(event.target.value as T)}
      >
        {options.map((agent) => (
          <option key={agent} value={agent}>
            {agent === 'auto' ? t('자동') : AGENT_LABEL[agent as AgentKind]}
          </option>
        ))}
      </select>
    </div>
  )
}

const WORKER_CHOICES: readonly WorkerChoice[] = ['auto', ...AGENT_KINDS]

function jobLabel(job: AutoJob): string {
  if (job === 'design') return t('설계 · 계획')
  if (job === 'build') return t('만들기 · 고치기')
  return job === 'visual' ? t('화면 꾸미기') : t('자료 조사')
}

/** 작업하는 AI. 자동이면 일마다 맡는 AI를 펼쳐서 바꿀 수 있다 (평소에는 접혀 한 줄만 차지한다) */
function WorkerChoiceRows() {
  const { settings, update } = useSettings()
  return (
    <>
      <AgentChoice
        label={t('작업하는 AI')}
        value={settings.defaultAgent}
        options={WORKER_CHOICES}
        onChoose={(defaultAgent) => void update({ defaultAgent })}
      />
      {settings.defaultAgent === 'auto' && (
        <details className="settings__jobs">
          <summary>{t('일마다 맡는 AI')}</summary>
          {AUTO_JOBS.map((job) => (
            <AgentChoice
              key={job}
              label={jobLabel(job)}
              value={settings.autoAgents[job]}
              options={AGENT_KINDS}
              onChoose={(agent) => void update({ autoAgents: { [job]: agent } })}
            />
          ))}
          <div className="settings__row settings__row--agent">
            <span>{t('검토')}</span>
            <span className="settings__fixed">{t('만든 AI가 아닌 AI')}</span>
          </div>
        </details>
      )}
    </>
  )
}

/** 설정 창 (⚙ 버튼 또는 Ctrl+,). 고르는 즉시 저장된다. */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  useLanguage()
  const { settings, shells, error, update } = useSettings()
  const dialogRef = useDialogKeys<HTMLDivElement>(onClose)

  return (
    // 배경(창 바깥)을 누르면 닫힌다. 키보드로는 Esc로 닫는다.
    <div className="help-backdrop" role="presentation" onMouseDown={(event) => closeOnBackdrop(event, onClose)}>
      <div ref={dialogRef} tabIndex={-1} className="settings" role="dialog" aria-label={t('설정')}>
        <div className="help__title">{t('설정')}</div>

        {/* 다른 언어로 되어 있어도 찾을 수 있게 맨 위에, 두 언어를 함께 적는다. */}
        <fieldset className="settings__group">
          <legend>언어 · Language</legend>
          <div className="settings__choices">
            {LANGUAGES.map((language) => (
              <label key={language} className={`settings__choice${settings.language === language ? ' settings__choice--on' : ''}`} lang={language}>
                <input
                  type="radio"
                  name="language"
                  checked={settings.language === language}
                  onChange={() => void update({ language })}
                />
                {LANGUAGE_NAME[language]}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="settings__group">
          <legend>{t('테마')}</legend>
          <div className="settings__choices">
            {THEMES.map((theme) => (
              <label key={theme} className={`settings__choice${settings.theme === theme ? ' settings__choice--on' : ''}`}>
                <input type="radio" name="theme" checked={settings.theme === theme} onChange={() => void update({ theme })} />
                {t(THEME_NAME[theme])}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="settings__group">
          <legend>Orchestrator</legend>
          <AgentChoice
            label={t('지휘하는 AI (Orchestrator)')}
            value={settings.orchestratorAgent}
            options={AGENT_KINDS}
            onChoose={(orchestratorAgent) => void update({ orchestratorAgent })}
          />
          {/* Codex는 셸 명령을 다루는 방식이 달라 한 줄 안내를 붙인다. */}
          {settings.orchestratorAgent === 'codex' && (
            <p className="settings__hint">{t('Codex Orchestrator는 파일 읽기 같은 몇 가지 명령만 그냥 하고, 나머지는 Grizz 막대에서 확인받아요.')}</p>
          )}
          <WorkerChoiceRows />
        </fieldset>

        <fieldset className="settings__group">
          <legend>{t('기본 터미널')}</legend>
          <div className="settings__choices">
            {SHELL_KINDS.map((shell) => (
              <label
                key={shell}
                className={`settings__choice${settings.defaultShell === shell ? ' settings__choice--on' : ''}${shells[shell] ? '' : ' settings__choice--off'}`}
                title={shells[shell] ? undefined : t('Git for Windows가 설치되어 있지 않아요')}
              >
                <input
                  type="radio"
                  name="defaultShell"
                  disabled={!shells[shell]}
                  checked={settings.defaultShell === shell}
                  onChange={() => void update({ defaultShell: shell })}
                />
                {shellLabel(shell)}
              </label>
            ))}
          </div>
          <p className="settings__hint">{t('새로 여는 탭부터 적용돼요.')}</p>
        </fieldset>

        <fieldset className="settings__group">
          <legend>{t('알림')}</legend>
          <label className="settings__check" title={IS_MAC ? t('알림이 안 뜨면 시스템 설정 › 알림에서 Grizz를 켜 주세요') : undefined}>
            <input
              type="checkbox"
              checked={settings.notifyWhenDone}
              onChange={(event) => void update({ notifyWhenDone: event.target.checked })}
            />
            {IS_MAC ? t('다른 창을 보는 동안 작업이 끝나거나 허락이 필요하면 알림 띄우기') : t('다른 창을 보는 동안 작업이 끝나거나 허락이 필요하면 Windows 알림 띄우기')}
          </label>
        </fieldset>

        <SpeechSettings />

        <fieldset className="settings__group">
          <legend>{t('화면')}</legend>
          <label
            className="settings__check"
            title={IS_MAC ? t('git 상태는 git이 있어야 보여요. 없으면 터미널에 xcode-select --install 을 입력해 설치할 수 있어요.') : undefined}
          >
            <input type="checkbox" checked={settings.expertMode} onChange={(event) => void update({ expertMode: event.target.checked })} />
            {tKeys('전문가형: 바뀐 줄 보기 · 파일 찾기(Ctrl+Shift+P) · 작업별 git 상태')}
          </label>
          <p className="settings__hint">{t('끄면 기본형이에요. 코드 대신 쉬운 말 요약과 확인 단추만 보여요.')}</p>
        </fieldset>

        <fieldset className="settings__group">
          <legend>{t('터미널 글자 크기')}</legend>
          <div className="settings__font">
            <input
              type="range"
              aria-label={t('터미널 글자 크기')}
              min={MIN_FONT_SIZE}
              max={MAX_FONT_SIZE}
              value={settings.fontSize}
              onChange={(event) => void update({ fontSize: Number(event.target.value) })}
            />
            <span>{settings.fontSize}px</span>
          </div>
        </fieldset>

        <VersionSettings />

        {error && <p className="settings__error">{error}</p>}
        <div className="help__foot">{t('고르는 즉시 저장돼요 · Esc 또는 바깥을 누르면 닫혀요')}</div>
      </div>
    </div>
  )
}
