import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'
import './theme.css'
import './styles.css'
import './layout.css'
import './chat.css'
import './state/theme'
import { App } from './App'
import { readAllScreens } from './terminal/terminalSession'
import { existingSession } from './terminal/sessionRegistry'
import type { WorkReport } from './terminal/workReport'
import { useWorkspace } from './state/workspaceStore'
import { warmUpTerminalFonts } from './terminal/terminalAppearance'
import { t } from '../../shared/i18n'

// Claude·Codex를 처음 띄울 때 멈칫하지 않도록, 특수 기호·이모지 글꼴을 미리 불러 둔다.
warmUpTerminalFonts()

// 정해진 자리(왼쪽 목록) 밖에 파일을 떨어뜨려도 창이 그 파일로 넘어가지 않게 막는다.
for (const type of ['dragover', 'drop'] as const) {
  window.addEventListener(type, (event) => event.preventDefault())
}

// 자동 테스트로 실행했을 때만 화면 글자 읽기 기능을 연다.
if (new URLSearchParams(window.location.search).has('e2e')) {
  Object.assign(window, {
    __multitermTest: {
      readAllScreens,
      run: useWorkspace.getState().run,
      // "끝난 일" 카드를 진짜 AI 없이 띄워 본다.
      showWorkReport: (tabId: string, report: WorkReport) => existingSession(tabId)?.showWorkReport(report)
    }
  })
}

const container = document.getElementById('root')
if (!container) throw new Error(t('화면을 그릴 자리(#root)를 찾지 못했어요.'))

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
)
