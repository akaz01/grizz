import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

interface BrandMarkProps {
  size: number
}

/** Grizz 로고: 앱 아이콘(build/icon.svg)의 터미널 곰을 바탕 없이. 머리는 글자색, 명령 기호는 바탕색이라 테마를 따라 바뀐다. */
export function BrandMark({ size }: BrandMarkProps) {
  useLanguage()
  return (
    <svg className="brandmark" width={size} height={size} viewBox="170 170 684 684" role="img" aria-label={t('Grizz 로고')}>
      <g fill="var(--text)">
        <circle cx="322" cy="322" r="118" />
        <circle cx="702" cy="322" r="118" />
        <rect x="188" y="270" width="648" height="544" rx="196" />
      </g>
      <path d="M 354 438 L 464 544 L 354 650" fill="none" stroke="var(--bg)" strokeWidth="86" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="534" y="607" width="176" height="86" rx="40" fill="#8468ff" />
    </svg>
  )
}
