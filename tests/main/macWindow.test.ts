import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { keepRunningOnClose } from '../../src/main/macWindow'

function setup(isFullScreen = false) {
  const app = new EventEmitter()
  const win = Object.assign(new EventEmitter(), { hide: vi.fn(), show: vi.fn(), isFullScreen: () => isFullScreen, setFullScreen: vi.fn(), isDestroyed: () => false })
  keepRunningOnClose(app as never, win as never)
  const close = (): boolean => {
    const preventDefault = vi.fn()
    win.emit('close', { preventDefault })
    return preventDefault.mock.calls.length > 0
  }
  return { app, win, close }
}

describe('맥에서 창 닫기', () => {
  it('창만 숨기고, Dock을 누르면 다시 보인다', () => {
    const { app, win, close } = setup()
    expect(close()).toBe(true)
    expect(win.hide).toHaveBeenCalledTimes(1)
    app.emit('activate')
    expect(win.show).toHaveBeenCalledTimes(1)
  })

  it('앱을 끄는 중에는 닫히게 둔다', () => {
    const { app, win, close } = setup()
    app.emit('before-quit')
    expect(close()).toBe(false)
    expect(win.hide).not.toHaveBeenCalled()
  })

  it('전체 화면이면 전체 화면을 끝낸 뒤 숨긴다', () => {
    const { win, close } = setup(true)
    close()
    expect(win.setFullScreen).toHaveBeenCalledWith(false)
    expect(win.hide).not.toHaveBeenCalled()
    win.emit('leave-full-screen')
    expect(win.hide).toHaveBeenCalledTimes(1)
  })
})
