// 자동 업데이트: 뒤에서 받아 두기만 하고, 사용자가 눌렀을 때만 저장·정리를 마친 뒤 바꾼다.
import { describe, expect, it, vi } from 'vitest'
import { CHECK_INTERVAL_MS, RETRY_INTERVAL_MS, UpdateManager, type Updater } from '../../src/main/update/updateManager'
import { stallGuard } from '../../src/main/update/stallGuard'
import type { UpdateState } from '../../src/shared/update'

function setup(overrides: Partial<Updater> = {}) {
  const updater = { check: vi.fn(async (): Promise<string | null> => '0.3.0'), download: vi.fn(async () => {}), isDownloaded: vi.fn(() => true), install: vi.fn(), ...overrides }
  const seen: UpdateState[] = []
  const quit = vi.fn()
  const clock = { now: 1_000 }
  const updates = new UpdateManager({ version: '0.2.0', updater, onChange: (state) => void seen.push(state), quit, now: () => clock.now })
  return { updater, updates, seen, quit, clock }
}

describe('stallGuard', () => {
  it('소식이 끊긴 채 한도가 지나면 끊고 실패로 끝내며, 소식이 오면 기다린다', async () => {
    vi.useFakeTimers()
    try {
      const stop = vi.fn()
      const guard = stallGuard(1_000, stop)
      const result = guard.watch(new Promise<void>(() => {})).then(
        () => 'done',
        (error: Error) => error.message
      )
      await vi.advanceTimersByTimeAsync(900)
      guard.alive()
      await vi.advanceTimersByTimeAsync(900)
      expect(stop).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(200)
      expect(stop).toHaveBeenCalledTimes(1)
      expect(await result).toContain('stalled')

      const calm = vi.fn()
      expect(await stallGuard(1_000, calm).watch(Promise.resolve('ok'))).toBe('ok')
      await vi.advanceTimersByTimeAsync(5_000)
      expect(calm).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0) // 끝나면 타이머를 남기지 않는다
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('UpdateManager', () => {
  it('새 버전이 있으면 받아 두고 알리기만 한다', async () => {
    const { updates, updater, seen, quit } = setup()
    await updates.check()
    expect(seen.map((state) => state.status)).toEqual(['checking', 'downloading', 'ready'])
    expect(updates.get()).toEqual({ status: 'ready', version: '0.2.0', next: '0.3.0' })
    expect(quit).not.toHaveBeenCalled()
    expect(updates.finishQuit()).toBe(false) // 그냥 끄면 바꾸지 않는다
    expect(updater.install).not.toHaveBeenCalled()
    await updates.check() // 받아 둔 뒤에는 다시 보지 않는다
    expect(updater.check).toHaveBeenCalledTimes(1)
  })

  it('누르면 앱을 끄기 시작하고, 정리가 끝난 뒤에 한 번만 설치한다', async () => {
    const { updates, updater, quit } = setup()
    updates.install() // 받아 둔 것이 없으면 아무 일도 없다
    expect(quit).not.toHaveBeenCalled()
    await updates.check()
    updates.install()
    updates.install()
    expect(quit).toHaveBeenCalledTimes(1)
    expect(updater.install).not.toHaveBeenCalled()
    expect(updates.finishQuit()).toBe(true)
    expect(updater.install).toHaveBeenCalledTimes(1)
  })

  it('새 버전이 없거나 인터넷이 끊겨도 앱은 그대로 쓴다', async () => {
    const latest = setup({ check: async () => null })
    await latest.updates.check()
    expect(latest.updates.get()).toEqual({ status: 'latest', version: '0.2.0' })
    const offline = setup({ check: async () => Promise.reject(new Error('offline')) })
    await offline.updates.check()
    expect(offline.updates.get().status).toBe('failed')
    const broken = setup({ download: async () => Promise.reject(new Error('sha512 mismatch')) })
    await broken.updates.check()
    broken.updates.install()
    expect(broken.updates.get().status).toBe('failed')
    expect(broken.quit).not.toHaveBeenCalled()
  })

  it('창을 볼 때마다 불러도 정한 간격에 한 번만 본다', async () => {
    const { updates, updater, clock } = setup({ check: vi.fn(async () => null) })
    updates.checkIfDue()
    await vi.waitFor(() => expect(updates.get().status).toBe('latest'))
    clock.now += CHECK_INTERVAL_MS - 1
    updates.checkIfDue()
    expect(updater.check).toHaveBeenCalledTimes(1)
    clock.now += 1
    updates.checkIfDue()
    expect(updater.check).toHaveBeenCalledTimes(2)
  })

  it('확인하지 못했으면 조금 뒤에 다시 본다', async () => {
    const { updates, updater, clock } = setup({ check: vi.fn(async () => Promise.reject(new Error('offline'))) })
    updates.checkIfDue()
    await vi.waitFor(() => expect(updates.get().status).toBe('failed'))
    clock.now += RETRY_INTERVAL_MS - 1
    updates.checkIfDue()
    expect(updater.check).toHaveBeenCalledTimes(1)
    clock.now += 1
    updates.checkIfDue()
    expect(updater.check).toHaveBeenCalledTimes(2)
  })

  it('받아 둔 설치 파일이 사라졌으면 앱을 끄지 않고, 다시 받을 수 있게 한다', async () => {
    const { updates, quit, updater } = setup({ isDownloaded: vi.fn(() => false) })
    await updates.check()
    updates.install()
    expect(quit).not.toHaveBeenCalled()
    expect(updates.get().status).toBe('failed')
    updater.isDownloaded = vi.fn(() => true)
    await updates.check()
    updates.install()
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('개발 중에는 업데이트하지 않는다', async () => {
    const updates = new UpdateManager({ version: '0.2.0', updater: null, onChange: vi.fn(), quit: vi.fn() })
    await updates.check()
    expect(updates.get()).toEqual({ status: 'off', version: '0.2.0' })
  })
})
