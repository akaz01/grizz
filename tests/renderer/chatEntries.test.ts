import { describe, expect, it } from 'vitest'
import { groupTools } from '../../src/renderer/src/state/chatEntries'
import type { ChatItem } from '../../src/renderer/src/state/chatItems'

const tool = (id: number): ChatItem => ({ kind: 'tool', id, toolUseId: `t${id}`, name: 'Read', summary: `${id}.ts` })
const user = (id: number): ChatItem => ({ kind: 'user', id, text: '안녕' })

describe('groupTools: 잇달아 한 일을 한 줄로 묶는다', () => {
  it('둘 이상 잇달아 나오면 첫 일의 번호로 묶는다', () => {
    const items = [user(1), tool(2), tool(3), user(4)]
    expect(groupTools(items)).toEqual([items[0], { kind: 'tools', id: 2, tools: [items[1], items[2]] }, items[3]])
  })

  it('하나뿐이면 묶지 않고 그대로 둔다', () => {
    const items = [tool(1), user(2), tool(3)]
    expect(groupTools(items)).toEqual(items)
  })

  it('원래 목록은 바꾸지 않는다', () => {
    const items = [tool(1), tool(2)]
    const copy = [...items]
    groupTools(items)
    expect(items).toEqual(copy)
    expect(groupTools([])).toEqual([])
  })
})
