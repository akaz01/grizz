// 화면이 물을 때만 탭마다 기억하고 있는 양(context)을 읽는다. 이 PC의 대화 기록을 읽기만 하고, 바뀐 것만 다시 연다.
import type { ContextReport, ContextUse } from '../../shared/context'
import type { TerminalTab } from '../../shared/workspace'
import { findTranscript } from '../chat/claudeFiles'
import { findCodexSession } from '../chat/codexSessions'
import { isPlainAgent } from '../workspace/workspaceModel'
import { parseClaudeContext, parseCodexContext } from './contextModel'
import { isSameFile, readTail, statOf, type FoundFile } from './fileTail'

export interface ContextReaderOptions {
  home?: string
  codexHome: string
  tabs(): readonly TerminalTab[]
}

interface Known {
  sessionId: string
  found: FoundFile
  use: ContextUse | null
}

export class ContextReader {
  private known: ReadonlyMap<string, Known> = new Map()

  constructor(private readonly options: ContextReaderOptions) {}

  async read(): Promise<ContextReport> {
    const entries = await Promise.all(this.options.tabs().map(async (tab) => [tab.id, await this.readTab(tab)] as const))
    const next = entries.filter((entry): entry is readonly [string, Known] => entry[1] !== null)
    this.known = new Map(next) // 닫은 탭의 것은 여기서 사라진다.
    return Object.fromEntries(next.flatMap(([tabId, { use }]) => (use ? [[tabId, use]] : [])))
  }

  private async readTab(tab: TerminalTab): Promise<Known | null> {
    const sessionId = tab.agentSessionId
    const isClaude = isPlainAgent(tab, 'claude')
    if (!sessionId || !(isClaude || isPlainAgent(tab, 'codex'))) return null
    const before = this.known.get(tab.id)
    const last = before?.sessionId === sessionId ? before : null
    const file = last?.found.file ?? (isClaude ? findTranscript(sessionId, this.options.home) : await findCodexSession(sessionId, this.options.codexHome))
    const found = file ? await statOf(file) : null
    if (!found) return null
    if (last && isSameFile(last.found, found)) return last
    const text = await readTail(found)
    const use = isClaude ? parseClaudeContext(text) : parseCodexContext(text)
    // 마지막 답 뒤에 아주 큰 글(그림 등)이 적히면 끝부분에 답이 없다. 그때는 앞서 읽은 것을 남긴다.
    return { sessionId, found, use: use === undefined ? (last?.use ?? null) : use }
  }
}
