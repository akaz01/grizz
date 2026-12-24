// 작은 선 아이콘들 (글꼴·이미지 파일 없이 화면에 바로 그린다. 색은 글자색을 따른다)
import type { ReactNode } from 'react'

interface IconProps {
  size?: number
  className?: string
}

function Svg({ size = 16, className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className ? `icon ${className}` : 'icon'}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

/** 펼침 화살표 (아래를 가리킴. 접힌 상태는 CSS로 돌린다) */
export const ChevronIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M4.5 6.5 8 10l3.5-3.5" />
  </Svg>
)

/** 옆 패널 접기·펴기 (side: 패널이 붙은 쪽) */
export const PanelIcon = ({ side, ...props }: IconProps & { side: 'left' | 'right' }) => (
  <Svg {...props}>
    <rect x="2.5" y="3" width="11" height="10" rx="2" />
    <path d={side === 'left' ? 'M6.5 3v10' : 'M9.5 3v10'} />
  </Svg>
)

/** 설정 (조절 막대 두 개) */
export const SettingsIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M2 5h7M12.5 5H14M2 11h1.5M7 11h7" />
    <circle cx="10.8" cy="5" r="1.7" />
    <circle cx="5.2" cy="11" r="1.7" />
  </Svg>
)

/** 찾기 (돋보기) */
export const SearchIcon = (props: IconProps) => (
  <Svg {...props}>
    <circle cx="7" cy="7" r="4" />
    <path d="m10 10 3.5 3.5" />
  </Svg>
)

/** 폴더 */
export const FolderIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M2 4.5h4l1.5 1.7H14v6.3H2z" />
  </Svg>
)

/** 허락 방식 (방패) */
export const ShieldIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M8 2.5l5 1.8v3.6c0 2.9-2.1 4.8-5 5.8-2.9-1-5-2.9-5-5.8V4.3z" />
  </Svg>
)

/** 자주 쓰는 부탁 */
export const BookmarkIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M4.5 2.5h7v11L8 10.8l-3.5 2.7z" />
  </Svg>
)

/** 보내기 */
export const SendIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M8 13V3.5M4 7.2 8 3.2l4 4" />
  </Svg>
)

export const PlusIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M8 3.5v9M3.5 8h9" />
  </Svg>
)

/** 격자 보기 */
export const GridIcon = (props: IconProps) => (
  <Svg {...props}>
    <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
    <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
    <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
    <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
  </Svg>
)

export const CheckIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="m3.5 8.5 3 3 6-7" />
  </Svg>
)

export const WarnIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M8 2.5 14 13H2L8 2.5Z" />
    <path d="M8 6.5v3M8 11.3v.2" />
  </Svg>
)

/** 고정 표시 (닫을 수 없는 탭) */
export const PinIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M6 2.5h4l-.6 4 2.1 2H4.5l2.1-2-.6-4ZM8 8.5v5" />
  </Svg>
)

/** 같은 대화를 터미널로 보기 */
export const TerminalIcon = (props: IconProps) => (
  <Svg {...props}>
    <rect x="2" y="3" width="12" height="10" rx="1.5" />
    <path d="m4.5 6.5 2 1.5-2 1.5M8 10h3" />
  </Svg>
)

/** 대화(채팅)로 보기 */
export const ChatIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h7A1.5 1.5 0 0 1 13 4.5v5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.5V11h.5" />
  </Svg>
)

/** 다시 켜기 (전원) */
export const PowerIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M8 2.5v5M5 4.5a4.5 4.5 0 1 0 6 0" />
  </Svg>
)

/** Orchestrator를 돌리는 AI(Claude) 표시: 주황 네 갈래 별 (상표 로고가 아닌 단순한 별) */
export const AiMark = ({ size = 14 }: { size?: number }) => (
  <svg className="icon ai-mark" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 1.5 9.3 6.7 14.5 8 9.3 9.3 8 14.5 6.7 9.3 1.5 8 6.7 6.7Z" fill="currentColor" />
  </svg>
)
