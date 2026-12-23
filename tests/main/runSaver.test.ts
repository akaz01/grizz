// 작업판 저장: 묶어서 저장하고, 실패한 저장은 버리지 않으며, 끌 때는 쓰는 중인 저장까지 기다린다.
import { describe, expect, it, vi } from 'vitest'
import { RunSaver } from '../../src/main/orchestration/runSaver'

describe('RunSaver', () => {
  it('실패한 저장은 남겨 두었다가 다시 저장하고, 성공하면 더 쓰지 않는다', async () => {
    const write = vi.fn(async () => {}).mockRejectedValueOnce(new Error('busy'))
    const saver = new RunSaver(write)
    saver.schedule('r1')
    await saver.flush()
    expect(write).toHaveBeenCalledTimes(1)
    saver.retry()
    await saver.flush()
    expect(write.mock.calls.length).toBeGreaterThan(1)
    const calls = write.mock.calls.length
    await saver.flush()
    expect(write).toHaveBeenCalledTimes(calls)
  })

  it('이미 쓰는 중인 저장이 끝날 때까지 기다리고, 같은 지휘는 한 번에 하나씩 쓴다', async () => {
    let active = 0
    let most = 0
    const saver = new RunSaver(async () => {
      most = Math.max(most, ++active)
      await new Promise((resolve) => setTimeout(resolve, 20))
      active--
    })
    saver.schedule('r1')
    const first = saver.flush()
    saver.schedule('r1')
    await saver.flush()
    expect(active).toBe(0)
    expect(most).toBe(1)
    await first
  })
})
