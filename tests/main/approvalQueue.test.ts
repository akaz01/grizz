// 확인 질문 줄: 앱 전체에서 한 번에 하나만 화면에 보내고, 답 시간은 화면에 보낸 때부터 센다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApprovalPrompt } from '../../src/shared/ipc'
import { ApprovalQueue, type ApprovalRequest } from '../../src/main/orchestration/approvalQueue'

const ANSWER_MS = 120_000
const QUEUE_MS = 90_000

function setup(canShow = true, shouldThrow = false) {
  const shown: ApprovalPrompt[] = []
  const withdrawn: string[] = []
  let next = 0
  const queue = new ApprovalQueue({
    show: (prompt) => {
      if (shouldThrow && shown.length === 0 && prompt.requestId === 'q-1') throw new Error('window gone')
      if (!canShow) return false
      shown.push(prompt)
      return true
    },
    withdraw: (requestId) => {
      withdrawn.push(requestId)
      if (shouldThrow) throw new Error('window gone')
    },
    newId: () => `q-${++next}`,
    answerTimeoutMs: ANSWER_MS,
    queueTimeoutMs: QUEUE_MS
  })
  return { queue, shown, withdrawn }
}

const command = (text: string): ApprovalRequest => ({ kind: 'command', projectName: 'shop', command: text, cwd: 'C:/shop', shell: 'powershell', why: '' })
const worker: ApprovalRequest = { kind: 'worker', projectName: 'web', taskId: 'T1', taskTitle: '로그인', agent: 'claude' }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('확인 질문 줄', () => {
  it('앞 질문이 화면에 있는 동안 다음 질문은 보내지 않고, 앞 질문에 답하면 그때 보낸다', async () => {
    const { queue, shown } = setup()
    const first = queue.ask(command('npm run dev'), 'r-1')
    const second = queue.ask(worker, 'r-2')
    expect(shown.map((prompt) => prompt.requestId)).toEqual(['q-1'])
    // 화면에 없는 질문에 대한 답(늦게 온 클릭 등)은 받지 않는다
    queue.answer('q-2', true)
    expect(shown).toHaveLength(1)
    queue.answer('q-1', true)
    await expect(first).resolves.toBe('approved')
    expect(shown.map((prompt) => prompt.requestId)).toEqual(['q-1', 'q-2'])
    queue.answer('q-2', false)
    await expect(second).resolves.toBe('declined')
  })

  it('답 시간 120초는 화면에 보낸 때부터 센다', async () => {
    const { queue, shown, withdrawn } = setup()
    const first = queue.ask(command('a'))
    const second = queue.ask(command('b'))
    vi.advanceTimersByTime(80_000)
    queue.answer('q-1', true)
    await expect(first).resolves.toBe('approved')
    expect(shown).toHaveLength(2)
    vi.advanceTimersByTime(ANSWER_MS - 1)
    expect(withdrawn).toEqual([])
    vi.advanceTimersByTime(1)
    expect(withdrawn).toEqual(['q-2'])
    await expect(second).resolves.toBe('timeout')
  })

  it('줄에서 너무 오래 기다린 질문은 화면에 오르지 않고 거절로 끝난다', async () => {
    const { queue, shown } = setup()
    void queue.ask(command('a'))
    const waiting = queue.ask(command('b'))
    vi.advanceTimersByTime(QUEUE_MS)
    await expect(waiting).resolves.toBe('timeout')
    vi.advanceTimersByTime(ANSWER_MS)
    expect(shown.map((prompt) => prompt.requestId)).toEqual(['q-1'])
  })

  it('한 지휘의 질문을 거두면 화면의 것은 거두고(approvalCancel) 줄의 것은 버리며 다음 지휘의 질문을 보낸다', async () => {
    const { queue, shown, withdrawn } = setup()
    const shownOne = queue.ask(command('a'), 'r-1')
    const queuedSame = queue.ask(command('b'), 'r-1')
    const other = queue.ask(worker, 'r-2')
    queue.cancelGroup('r-1')
    await expect(shownOne).resolves.toBe('cancelled')
    await expect(queuedSame).resolves.toBe('cancelled')
    expect(withdrawn).toEqual(['q-1'])
    expect(shown.map((prompt) => prompt.requestId)).toEqual(['q-1', 'q-3'])
    expect(queue.currentPrompt()?.requestId).toBe('q-3')
    queue.answer('q-3', true)
    await expect(other).resolves.toBe('approved')
  })

  it('창이 없으면 바로 거절', async () => {
    const { queue } = setup(false)
    await expect(queue.ask(command('a'))).resolves.toBe('unavailable')
    expect(queue.currentPrompt()).toBeNull()
  })

  it('화면에 보내거나 거두다 오류가 나도 그 질문만 끝내고 다음 질문으로 간다', async () => {
    const { queue, shown } = setup(true, true)
    const broken = queue.ask(command('a'))
    const next = queue.ask(command('b'))
    await expect(broken).resolves.toBe('unavailable')
    expect(queue.currentPrompt()?.requestId).toBe('q-2')
    vi.advanceTimersByTime(ANSWER_MS) // 시간 초과 때 거두기가 오류를 내도
    await expect(next).resolves.toBe('timeout')
    expect(shown.map((prompt) => prompt.requestId)).toEqual(['q-2'])
  })

  it('화면을 새로 고친 뒤 다시 받아 갈 지금 질문을 알려 준다', () => {
    const { queue } = setup()
    expect(queue.currentPrompt()).toBeNull()
    void queue.ask(command('npm run dev'))
    expect(queue.currentPrompt()).toMatchObject({ requestId: 'q-1', kind: 'command', command: 'npm run dev' })
  })
})
