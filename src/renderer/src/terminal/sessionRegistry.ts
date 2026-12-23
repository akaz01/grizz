// 탭마다 터미널을 하나씩 들고 있는다. 화면(React)과 따로 살아서, 다른 탭을 봐도 셸은 계속 돈다.
// 터미널 객체는 탭 목록이 바뀔 때(syncSessions)만 만들고 지운다. 화면을 그리는 중에는 만들지 않는다.
import { GLOBAL_SHELL_ID } from '../../../shared/ipc'
import type { TerminalTab } from '../../../shared/workspace'
import type { Theme } from '../../../shared/theme'
import { getTheme, showTheme } from '../state/theme'
import { TERMINAL_COLORS } from './terminalAppearance'
import { TerminalSession } from './terminalSession'

const sessions = new Map<string, TerminalSession>()
let fontSize: number | undefined
// 프로젝트와 상관없이 늘 쓸 수 있는 PowerShell 창 하나 (처음 필요할 때 만든다)
let globalShell: TerminalSession | undefined

export function globalShellSession(): TerminalSession {
  globalShell ??= new TerminalSession(GLOBAL_SHELL_ID, 'shell', fontSize)
  return globalShell
}

/** 아직 한 번도 열지 않았으면 undefined (탭 막대의 상태 점용, 만들지 않는다) */
export function existingGlobalShell(): TerminalSession | undefined {
  return globalShell
}

/** 멈췄거나 꼬였을 때 새 PowerShell로 다시 연다. */
export function reopenGlobalShell(): void {
  const session = globalShellSession()
  session.restart()
  // 누른 단추에 초점이 남으면 바로 친 글자가 사라지고 Space·Enter가 또 다시 열기를 누른다.
  requestAnimationFrame(() => session.focus())
}

/** 설정에서 글자 크기가 바뀌면 모든 터미널에 바로 적용한다. (새로 만드는 터미널도 이 크기) */
export function applyFontSize(size: number): void {
  fontSize = size
  for (const session of sessions.values()) session.setFontSize(size)
  globalShell?.setFontSize(size)
}

/** 설정에서 테마가 바뀌면 화면과 이미 떠 있는 모든 터미널의 색을 바꾼다. (새로 만드는 터미널은 스스로 지금 테마를 본다) */
export function applyTheme(theme: Theme): void {
  if (theme === getTheme()) return
  showTheme(theme)
  for (const session of sessions.values()) session.setColors(TERMINAL_COLORS[theme])
  globalShell?.setColors(TERMINAL_COLORS[theme])
}

export function existingSession(tabId: string): TerminalSession | undefined {
  return sessions.get(tabId)
}

/** 탭 목록에 맞춰 터미널을 만들고(셸은 화면에 처음 보일 때 시작), 사라진 탭의 터미널은 정리한다. */
export function syncSessions(liveTabs: readonly TerminalTab[]): void {
  const liveTabIds = new Set(liveTabs.map((tab) => tab.id))
  for (const [tabId, session] of sessions) {
    if (!liveTabIds.has(tabId)) {
      session.dispose()
      sessions.delete(tabId)
    }
  }
  for (const tab of liveTabs) {
    const session = sessions.get(tab.id)
    if (session) session.setKind(tab.kind) // 터미널에서 직접 켠 AI를 알아보면 바뀐다.
    else sessions.set(tab.id, new TerminalSession(tab.id, tab.kind, fontSize))
  }
}
