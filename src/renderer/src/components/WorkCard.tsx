// "끝난 일" 카드: AI 탭이 새로 시킨 일을 오래 하고 끝나면 그 화면 맨 위에 뜬다. (기본형: 코드 대신 쉬운 말 · 직접 확인 · 다시 묻기)
import { useState } from 'react'
import type { TerminalTab } from '../../../shared/workspace'
import { toProjectRelative } from '../state/fileViewModel'
import { useSettings } from '../state/settingsStore'
import { elapsedText } from '../state/sidebarModel'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { existingSession } from '../terminal/sessionRegistry'
import type { TerminalSession } from '../terminal/terminalSession'
import { useSessionSnapshot } from '../terminal/useSessionSnapshot'
import { pickTabTitle } from '../terminal/terminalTitle'
import { t, type TextKey } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/** [시험 돌려 보기]: 그 AI 탭에 이렇게 부탁한다. */
const TEST_REQUEST: TextKey = '방금 바꾼 것이 잘 되는지 시험(테스트)을 돌려 보고, 결과를 개발자가 아닌 사람도 알 수 있게 쉬운 한국어로 알려 줘.'
/** [더 쉽게 설명해 줘]: 그 AI 탭에 이렇게 부탁한다. */
const EXPLAIN_REQUEST: TextKey =
  '방금 한 일을 개발자가 아닌 사람도 알 수 있게 쉬운 한국어로 3줄 이내로 설명해 줘. 무엇이 바뀌었는지, 내가 화면에서 무엇을 확인하면 되는지 알려 줘.'

/** 이 프로젝트의 개발 서버 주소: 이 탭에 나온 것, 없으면 같은 프로젝트의 다른 터미널에 나온 것 */
function useProjectLocalUrl(session: TerminalSession, tab: TerminalTab): string | null {
  const tabs = useWorkspace((state) => state.workspace?.tabs)
  if (session.localUrl) return session.localUrl
  for (const other of tabs ?? []) {
    if (other.projectId !== tab.projectId || other.id === tab.id) continue
    const url = existingSession(other.id)?.localUrl
    if (url) return url
  }
  return null
}

function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '')
}

export function WorkCard({ session, tab }: { session: TerminalSession; tab: TerminalTab }) {
  useLanguage()
  const { lastWork, status, activity, isAwaitingApproval, autoTitle } = useSessionSnapshot(session)
  const title = pickTabTitle(tab, autoTitle)
  const [isShowingFiles, setShowingFiles] = useState(false)
  const [refused, setRefused] = useState<{ endedAt: number; reason: string } | null>(null)
  const isExpert = useSettings((state) => state.settings.expertMode)
  const openFileView = useUi((state) => state.openFileView)
  const projectPath = useWorkspace((state) => state.workspace?.projects.find((project) => project.id === tab.projectId)?.path ?? '')
  // 새 카드가 오면 지난 안내는 보이지 않는다.
  const refusal = refused && lastWork && refused.endedAt === lastWork.endedAt ? refused.reason : null
  const url = useProjectLocalUrl(session, tab)
  // 화면 읽기 프로그램에 "일이 끝났어요"를 알리는 자리 (카드가 없어도 늘 있어야 새 글을 읽어 준다)
  const announcement = <span className="sr-only" aria-live="polite">{lastWork ? t('{0} 일이 끝났어요', title) : ''}</span>
  if (!lastWork) return announcement

  // AI가 쉬고 있을 때만 다시 부탁할 수 있다. (누르는 순간에도 askFromCard가 다시 확인한다)
  const canAsk = status === 'running' && activity === 'quiet' && !isAwaitingApproval
  const took = elapsedText(lastWork.busyMs)
  const fileCount = lastWork.files.length
  const ask = (text: string): void => {
    const result = session.askFromCard(text)
    setRefused(result.ok ? null : { endedAt: lastWork.endedAt, reason: result.reason })
  }
  const note = refusal ?? (canAsk ? null : isAwaitingApproval ? t('AI가 허락을 기다려요. 답한 뒤에 물어볼 수 있어요.') : t('AI가 일하는 중이라 끝나면 물어볼 수 있어요.'))

  return (
    <>
      {announcement}
      <section className="work-card" aria-label={t('끝난 일')}>
        <div className="work-card__head">
          <span className="work-card__ok">
            <span aria-hidden="true">✓ </span>{t('끝났어요')}
          </span>
          <span className="work-card__meta">
            {title} · {took === t('방금') ? t('1분 안에 끝남') : t('{0} 걸림', took)}
          </span>
          <button type="button" className="work-card__close" onClick={() => session.dismissWork()}>
            {t('확인했어요')}<span aria-hidden="true"> ✕</span>
          </button>
        </div>
        <p className="work-card__summary">
          {lastWork.summary ?? t('일을 마쳤어요. 무엇을 했는지 [더 쉽게 설명해 줘]로 물어볼 수 있어요.')}
        </p>
        <div className="work-card__actions">
          {url && (
            <button
              type="button"
              className="work-card__btn work-card__btn--main"
              title={t('만든 화면을 브라우저로 열어 직접 확인해요')}
              onClick={() => window.multiterm.shell.openExternal(url)}
            >
              <span aria-hidden="true">▶ </span>{t('화면에서 확인하기')}{' '}<span className="work-card__url">{shortUrl(url)}</span>
            </button>
          )}
          <button
            type="button"
            className="work-card__btn"
            disabled={!canAsk}
            aria-describedby={note ? `work-note-${tab.id}` : undefined}
            title={t('이 AI에게 시험을 돌려 보고 결과를 쉬운 말로 알려 달라고 해요')}
            onClick={() => ask(t(TEST_REQUEST))}
          >
            {t('시험 돌려 보기')}
          </button>
          <button
            type="button"
            className="work-card__btn"
            disabled={!canAsk}
            aria-describedby={note ? `work-note-${tab.id}` : undefined}
            title={t('이 AI에게 방금 한 일을 쉬운 말로 다시 설명해 달라고 해요')}
            onClick={() => ask(t(EXPLAIN_REQUEST))}
          >
            {t('더 쉽게 설명해 줘')}
          </button>
        </div>
        {note && (
          <p className="work-card__note" id={`work-note-${tab.id}`} role={refusal ? 'alert' : undefined}>
            {note}
          </p>
        )}
        {fileCount > 0 && (
          <div className="work-card__files">
            <button
              type="button"
              className="work-card__files-toggle"
              aria-expanded={isShowingFiles}
              onClick={() => setShowingFiles((current) => !current)}
            >
              {t('파일 {0}개가 바뀌었어요', fileCount)}<span aria-hidden="true"> {isShowingFiles ? '▾' : '▸'}</span>
            </button>
            {isShowingFiles && (
              <ul className="work-card__file-list">
                {lastWork.files.map((file) => {
                  // 전문가형: 파일 이름을 누르면 바뀐 줄 보기 (프로젝트 밖 경로는 누를 수 없다)
                  const relative = isExpert ? toProjectRelative(projectPath, file) : null
                  return (
                    <li key={file}>
                      {relative ? (
                        <button type="button" className="work-card__file" title={t('바뀐 줄 보기')} onClick={() => openFileView(tab.projectId, relative)}>
                          {file}
                        </button>
                      ) : (
                        file
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}
      </section>
    </>
  )
}
