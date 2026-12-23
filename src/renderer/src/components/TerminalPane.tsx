import { useEffect, useRef } from 'react'
import { isPushedChange } from '../state/pushedChange'
import type { TerminalSession } from '../terminal/terminalSession'

interface TerminalPaneProps {
  session: TerminalSession
  /** false면 아직 시작 안 한 셸을 자동으로 켜지 않는다. (격자 보기) */
  autoStart?: boolean
  /** 화면에 붙을 때 키보드 입력을 이 터미널로 가져올지 */
  focusOnAttach?: boolean
}

/** 터미널 하나를 화면에 붙이고, 크기가 바뀌면 다시 맞춘다. */
export function TerminalPane({ session, autoStart = true, focusOnAttach = true }: TerminalPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    session.attach(container, autoStart)
    if (focusOnAttach && !isPushedChange()) session.focus()

    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => session.fit())
    })
    observer.observe(container)

    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      session.detach()
    }
    // 붙이는 동작은 터미널이 바뀔 때만 다시 한다. (초점·자동 시작 값이 바뀌어도 다시 붙이지 않음)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session])

  // 빈 곳을 눌러도 터미널에 입력되게 한다. 키보드 초점은 터미널 입력칸(xterm)이 직접 받는다.
  // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
  return <div className="terminal-pane" ref={containerRef} onMouseDown={() => session.focus()} />
}
