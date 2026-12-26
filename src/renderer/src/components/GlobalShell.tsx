import { globalShellSession } from '../terminal/sessionRegistry'
import { useSessionSnapshot } from '../terminal/useSessionSnapshot'
import { TerminalFind } from './TerminalFind'
import { TerminalPane } from './TerminalPane'
import { IS_MAC } from '../../../shared/platform'
import { globalShellName } from '../../../shared/settings'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/**
 * 탭 막대 맨 앞의 PowerShell 탭을 눌렀을 때 가운데에 보이는 화면.
 * 프로젝트와 상관없는 PowerShell 하나이고, C:\Windows\System32에서 시작한다. (맥은 홈 폴더의 zsh)
 * 처음 볼 때 시작하고, 다른 탭으로 가도 셸은 계속 돈다.
 */
export function GlobalShellView() {
  useLanguage()
  const session = globalShellSession()
  const { status, message } = useSessionSnapshot(session)
  const isStopped = status === 'exited' || status === 'error'
  return (
    <div className="terminal-area" role="region" aria-label={globalShellName()}>
      <TerminalPane session={session} />
      <TerminalFind session={session} />
      {isStopped && (
        <div className="terminal-area__stopped" role="status">
          <span>{status === 'error' ? (message ?? (IS_MAC ? t('터미널을 시작하지 못했어요.') : t('PowerShell을 시작하지 못했어요.'))) : IS_MAC ? t('터미널이 끝났어요.') : t('PowerShell이 끝났어요.')}</span>
          <button type="button" onClick={() => session.restart()}>
            {t('다시 시작')}
          </button>
        </div>
      )}
    </div>
  )
}
