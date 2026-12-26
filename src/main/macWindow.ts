// 맥의 습관: 창의 빨간 단추는 앱을 끄지 않는다. 창만 숨기고 터미널과 AI는 계속 돈다. Dock 아이콘을 누르면 다시 보이고, ⌘Q가 앱을 끈다.
import type { App, BrowserWindow } from 'electron'

type ClosingWindow = Pick<BrowserWindow, 'on' | 'once' | 'hide' | 'show' | 'isFullScreen' | 'setFullScreen' | 'isDestroyed'>

/** 앱을 끄는 중이 아닐 때 창을 닫으면 숨기기만 한다. */
export function keepRunningOnClose(app: Pick<App, 'on'>, win: ClosingWindow): void {
  let isQuitting = false
  app.on('before-quit', () => (isQuitting = true))
  win.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    if (!win.isFullScreen()) return win.hide()
    // 전체 화면인 채로 숨기면 검은 화면이 남는다
    win.once('leave-full-screen', () => win.hide())
    win.setFullScreen(false)
  })
  app.on('activate', () => {
    if (!win.isDestroyed()) win.show()
  })
}
