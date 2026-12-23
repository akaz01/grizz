import type { GitStatus } from '../../../shared/stats'
import { useGitStatus } from '../state/statusHooks'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

function detailOf(git: Extract<GitStatus, { isRepo: true }>, sync: string): string {
  return t('브랜치 {0} · 커밋하지 않은 변경 {1}개{2}', git.branch ?? t('없음'), git.changedFiles, sync ? t(' · 원격 대비 {0}', sync) : '')
}

/** 보고 있는 프로젝트의 git: 브랜치 이름과 커밋하지 않은 파일 수. git 폴더가 아니면 아무것도 없다. */
export function GitSummary({ projectId }: { projectId: string }) {
  useLanguage()
  const git = useGitStatus(projectId)
  if (!git?.isRepo) return null
  const sync = [git.ahead > 0 ? `↑${git.ahead}` : '', git.behind > 0 ? `↓${git.behind}` : ''].join(' ').trim()
  return (
    <span className="git" title={detailOf(git, sync)}>
      <span className="git__branch">{git.branch ?? '—'}</span>
      {git.changedFiles > 0 && <span>· {git.changedFiles}</span>}
      {sync && <span>{sync}</span>}
    </span>
  )
}
