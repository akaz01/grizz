import { describe, expect, it, vi } from 'vitest'
import { createQuit, WorkingTabs } from '../../src/main/quitQuestion'

const tab = (id: string, kind = 'claude') => ({ id, kind }) as never
const signal = (activity: 'busy' | 'quiet', isRunning = true, isAwaitingApproval = false) => ({ activity, isRunning, isAwaitingApproval })

describe('일하는 AI 세기', () => {
  it('일하거나 허락을 기다리는 AI만 세고, 셸과 닫은 탭은 세지 않는다', () => {
    const working = new WorkingTabs()
    working.note('busy', signal('busy'))
    working.note('asking', signal('quiet', true, true))
    working.note('quiet', signal('quiet'))
    working.note('off', signal('busy', false))
    working.note('shell', signal('busy'))
    working.note('closed', signal('busy'))
    const tabs = [tab('busy'), tab('asking'), tab('quiet'), tab('off'), tab('shell', 'shell'), tab('chat')]
    expect(working.count({ tabs }, (id) => id === 'chat')).toBe(3)
    working.note('busy', signal('quiet'))
    expect(working.count({ tabs }, () => false)).toBe(1)
  })
})

describe('⌘Q', () => {
  it('일하는 AI가 없으면 묻지 않고 끈다', async () => {
    const [ask, quit] = [vi.fn(), vi.fn()]
    await createQuit(() => 0, ask, quit)()
    expect(ask).not.toHaveBeenCalled()
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('있으면 한 번 묻고, 끄겠다고 할 때만 끈다', async () => {
    const quit = vi.fn()
    const ask = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const choose = createQuit(() => 2, ask, quit)
    await choose()
    expect(quit).not.toHaveBeenCalled()
    expect(ask.mock.calls[0][0]).toMatchObject({ message: 'AI 2개가 일하고 있어요', buttons: ['취소', '그래도 끄기'] })
    await choose()
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('묻는 동안 또 눌러도 창은 하나다', async () => {
    let answer: (isSure: boolean) => void = () => {}
    const ask = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)))
    const choose = createQuit(() => 1, ask, vi.fn())
    const first = choose()
    await choose()
    expect(ask).toHaveBeenCalledTimes(1)
    answer(false)
    await first
  })
})
