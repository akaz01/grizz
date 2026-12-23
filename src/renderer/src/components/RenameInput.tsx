import { useState } from 'react'

interface RenameInputProps {
  className: string
  label: string
  /** 지금 이름 */
  name: string
  /** 새 이름. 바꾸지 않고 나왔으면 null */
  onFinish: (name: string | null) => void
}

/** 이름을 그 자리에서 고치는 칸: Enter나 바깥을 누르면 끝, Esc는 취소 */
export function RenameInput({ className, label, name, onFinish }: RenameInputProps) {
  // 연 순간의 이름과 비교한다. (고치는 사이에 AI가 터미널 이름을 바꿔도, 손대지 않았으면 계속 그 이름을 따라가게)
  const [startName] = useState(name)
  const finish = (value: string): void => onFinish(value.trim() && value.trim() !== startName ? value : null)
  return (
    <input
      className={className}
      aria-label={label}
      defaultValue={startName}
      autoFocus
      onBlur={(event) => finish(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') finish(event.currentTarget.value)
        if (event.key === 'Escape') onFinish(null)
      }}
    />
  )
}
