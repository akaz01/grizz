// 지휘 채팅을 켜지 못했을 때: 까닭은 한 번만 보인다
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_CHAT } from '../../src/renderer/src/state/chatItems'
import { useChat } from '../../src/renderer/src/state/chatStore'

const startWith = (error: string): void => {
  vi.stubGlobal('window', { multiterm: { chat: { start: async () => ({ ok: false, error }) } } })
}
const texts = (): string[] => useChat.getState().chats.orch.items.flatMap((item) => (item.kind === 'notice' ? [item.text] : []))

describe('지휘 채팅 켜기', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    useChat.setState({ chats: {} })
  })

  it('상태로 이미 온 까닭은 되풀이하지 않는다', async () => {
    startWith('Claude Code가 없어요')
    useChat.setState({ chats: { orch: { ...EMPTY_CHAT, status: 'error', statusMessage: 'Claude Code가 없어요' } } })
    await useChat.getState().restart('orch')
    expect(texts()).toEqual([])
  })

  it('상태로 오지 않은 까닭은 알린다', async () => {
    startWith('지휘 탭이 없어요')
    useChat.setState({ chats: { orch: EMPTY_CHAT } })
    await useChat.getState().restart('orch')
    expect(texts()).toEqual(['지휘 탭이 없어요'])
  })
})
