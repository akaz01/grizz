// 앱 끄기: 저장이 끝나면 바로 끄고, 정리가 어디선가 멈춰도 앱이 안 꺼진 채 남지 않는다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLEANUP_LIMIT_MS, FORCE_EXIT_AFTER_MS, quitAfterCleanup } from '../../src/main/quitCleanup'

function fakeApp() {
  let listener: ((event: { preventDefault(): void }) => void) | null = null
  const app = {
    on: (_name: 'before-quit', added: (event: { preventDefault(): void }) => void) => void (listener = added),
    quit: vi.fn(),
    exit: vi.fn()
  }
  const pressQuit = (): boolean => {
    const preventDefault = vi.fn()
    listener?.({ preventDefault })
    return preventDefault.mock.calls.length > 0
  }
  return { app, pressQuit }
}

describe('quitAfterCleanup', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('정리가 끝날 때까지 붙잡았다가 끄고, 정리는 한 번만 한다', async () => {
    const { app, pressQuit } = fakeApp()
    let finish = (): void => {}
    const cleanup = vi.fn(() => [new Promise<void>((resolve) => (finish = resolve))])
    quitAfterCleanup(app, [], cleanup)
    expect(pressQuit()).toBe(true)
    expect(pressQuit()).toBe(true) // 기다리는 사이에 또 눌러도
    expect(cleanup).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(100)
    expect(app.quit).not.toHaveBeenCalled()
    finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(app.quit).toHaveBeenCalledTimes(1)
    expect(pressQuit()).toBe(false)
  })

  it('마무리를 따로 주면 정리가 끝난 뒤 끄기 대신 그것을 한 번 부른다 (새 버전 설치)', async () => {
    const { app, pressQuit } = fakeApp()
    const finish = vi.fn()
    quitAfterCleanup(app, [], () => [new Promise<void>((resolve) => setTimeout(resolve, 300))], finish)
    pressQuit()
    await vi.advanceTimersByTimeAsync(299)
    expect(finish).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(finish).toHaveBeenCalledTimes(1)
    expect(app.quit).not.toHaveBeenCalled()
  })

  it('마무리가 오류를 내도 앱은 꺼진다', async () => {
    const { app, pressQuit } = fakeApp()
    quitAfterCleanup(app, [], () => [], () => {
      throw new Error('installer')
    })
    pressQuit()
    await vi.advanceTimersByTimeAsync(FORCE_EXIT_AFTER_MS)
    expect(app.exit).toHaveBeenCalledWith(0)
  })

  it('마무리가 더 기다려 달라고 하면 그만큼 기다린 뒤에만 강제로 끈다 (맥의 업데이트)', async () => {
    const { app, pressQuit } = fakeApp()
    quitAfterCleanup(app, [], () => [], () => FORCE_EXIT_AFTER_MS * 6)
    pressQuit()
    await vi.advanceTimersByTimeAsync(FORCE_EXIT_AFTER_MS * 6 - 1)
    expect(app.exit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(app.exit).toHaveBeenCalledWith(0)
  })

  it('정리 하나가 실패해도 나머지를 기다린 뒤 끈다', async () => {
    const { app, pressQuit } = fakeApp()
    quitAfterCleanup(app, [], () => [Promise.reject(new Error('x')), new Promise<void>((resolve) => setTimeout(resolve, 500))])
    pressQuit()
    await vi.advanceTimersByTimeAsync(499)
    expect(app.quit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(app.quit).toHaveBeenCalledTimes(1)
  })

  it('정리가 끝나지 않으면 한도에서 끄고, 그래도 안 꺼지면 강제로 끈다', async () => {
    const { app, pressQuit } = fakeApp()
    quitAfterCleanup(app, [], () => [new Promise<void>(() => {})])
    pressQuit()
    await vi.advanceTimersByTimeAsync(CLEANUP_LIMIT_MS - 1)
    expect(app.quit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(app.quit).toHaveBeenCalledTimes(1)
    expect(app.exit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(FORCE_EXIT_AFTER_MS)
    expect(app.exit).toHaveBeenCalledWith(0)
  })

  it('멈추기 하나가 오류를 내도 나머지를 멈추고, 그다음에 저장한다', async () => {
    const { app, pressQuit } = fakeApp()
    const order: string[] = []
    const broken = (): void => {
      throw new Error('x')
    }
    quitAfterCleanup(app, [broken, () => void order.push('멈춤')], () => [Promise.resolve(order.push('저장'))])
    pressQuit()
    await vi.advanceTimersByTimeAsync(0)
    expect(order).toEqual(['멈춤', '저장'])
    expect(app.quit).toHaveBeenCalledTimes(1)
  })

  it('저장을 시작하다 오류가 나도 끈다', async () => {
    const { app, pressQuit } = fakeApp()
    quitAfterCleanup(app, [], () => {
      throw new Error('x')
    })
    pressQuit()
    await vi.advanceTimersByTimeAsync(0)
    expect(app.quit).toHaveBeenCalledTimes(1)
  })
})
