// 대화 목록에서 잇달아 한 일(파일 읽기·명령 실행 …)을 한 줄로 묶는다. (대화 사이에 흐린 줄이 길게 끼지 않게)
import type { ChatItem } from './chatItems'

export type ToolItem = Extract<ChatItem, { kind: 'tool' }>
export interface ToolGroup {
  kind: 'tools'
  /** 첫 일의 번호 (일이 더 늘어도 같은 줄로 남아 펼친 상태가 유지된다) */
  id: number
  tools: readonly ToolItem[]
}
export type ChatEntry = ChatItem | ToolGroup

/** 둘 이상 잇달아 나온 일만 묶는다. */
export function groupTools(items: readonly ChatItem[]): ChatEntry[] {
  const entries: ChatEntry[] = []
  let run: ToolItem[] = []
  const flush = (): void => {
    if (run.length === 1) entries.push(run[0])
    if (run.length > 1) entries.push({ kind: 'tools', id: run[0].id, tools: run })
    run = []
  }
  for (const item of items) {
    if (item.kind === 'tool') {
      run.push(item)
      continue
    }
    flush()
    entries.push(item)
  }
  flush()
  return entries
}
