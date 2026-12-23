import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dayFolderOf } from '../../src/main/chat/codexSessions'
import { parseClaudeContext, parseCodexContext } from '../../src/main/context/contextModel'
import { ContextReader } from '../../src/main/context/contextReader'
import type { TerminalTab } from '../../src/shared/workspace'

const claudeLine = (read: number, extra: object = {}, model = 'claude-opus-5-6'): string =>
  `${JSON.stringify({ type: 'assistant', message: { model, usage: { input_tokens: 2, cache_read_input_tokens: read - 1002, cache_creation_input_tokens: 1000 } }, ...extra })}\n`
const compactLine = (postTokens: number): string => `${JSON.stringify({ type: 'system', subtype: 'compact_boundary', compactMetadata: { postTokens } })}\n`
const codexLine = (total: number): string =>
  `${JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { total_tokens: total }, model_context_window: 475_000 } } })}\n`

describe('기억하는 양(context) 읽는 규칙', () => {
  it('Claude: 마지막 답이 읽은 양. 하위 에이전트·오류 안내 줄과 잘린 줄은 넘어간다', () => {
    const text = `잘린 "usage" 줄\n${claudeLine(50_000)}${claudeLine(90_000)}${claudeLine(7_000, { isSidechain: true })}${JSON.stringify({ type: 'assistant', message: { model: '<synthetic>', usage: { input_tokens: 0 } } })}\n{"usage" 덜 적힌`
    expect(parseClaudeContext(text)).toEqual({ usedTokens: 90_000, limitTokens: 368_000, isEstimate: true })
  })

  it('Claude: 요약한 뒤에는 남은 양을, 그 뒤에 답했으면 새 양을 쓴다', () => {
    expect(parseClaudeContext(claudeLine(368_000) + compactLine(80_000))?.usedTokens).toBe(80_000)
    expect(parseClaudeContext(claudeLine(368_000) + compactLine(80_000) + claudeLine(95_000))?.usedTokens).toBe(95_000)
  })

  it('요약되는 때를 모르는 모델은 null, 이 글에 답이 없으면 undefined', () => {
    expect(parseClaudeContext(claudeLine(5_000, {}, 'claude-haiku-5-5'))).toBeNull()
    expect(parseClaudeContext('{"type":"user"}\n')).toBeUndefined()
    expect(parseCodexContext('{"type":"x"}\n')).toBeUndefined()
  })

  it('Codex: 마지막 양과 전체 크기를 그대로 쓴다', () => {
    expect(parseCodexContext(codexLine(10) + codexLine(27_785))).toEqual({ usedTokens: 27_785, limitTokens: 475_000, isEstimate: false })
  })
})

describe('탭마다 읽기', () => {
  const CLAUDE_ID = 'a87c01fb-1111-4222-8333-444455556666'
  const CODEX_ID = `${Date.now().toString(16).padStart(12, '0').replace(/^(.{8})(.{4})$/, '$1-$2')}-7af1-867c-792a2362908f`
  const tab = (id: string, kind: 'claude' | 'codex' | 'shell', agentSessionId?: string): TerminalTab => ({ id, projectId: 'p', title: id, kind, agentSessionId })
  let home: string
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'mterm-context-'))
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))
  const write = (file: string, text: string): string => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
    return file
  }

  it('번호와 기록이 있는 AI 탭만 알려 주고, 기록이 바뀌면 다시 읽는다', async () => {
    let tabs = [tab('c', 'claude', CLAUDE_ID), tab('x', 'codex', CODEX_ID), tab('new', 'claude'), tab('lost', 'claude', 'a87c01fb-0000-4000-8000-000000000000'), tab('s', 'shell')]
    const log = write(join(home, '.claude', 'projects', 'my-shop', `${CLAUDE_ID}.jsonl`), claudeLine(100_000))
    write(join(dayFolderOf(home, Date.now()), `rollout-2026-12-22T01-00-00-${CODEX_ID}.jsonl`), codexLine(47_500))
    const reader = new ContextReader({ home, codexHome: home, tabs: () => tabs })
    const first = await reader.read()
    expect(Object.keys(first).sort()).toEqual(['c', 'x'])
    expect([first.c.usedTokens, first.x.usedTokens]).toEqual([100_000, 47_500])
    appendFileSync(log, claudeLine(120_000))
    expect((await reader.read()).c.usedTokens).toBe(120_000)
    tabs = [tab('x', 'codex', CODEX_ID)]
    expect(Object.keys(await reader.read())).toEqual(['x'])
  })

  it('답 뒤에 아주 큰 글이 적혀도 앞서 읽은 양을 남기고, 대화가 바뀌면 버린다', async () => {
    let id = CLAUDE_ID
    const log = write(join(home, '.claude', 'projects', 'my-shop', `${CLAUDE_ID}.jsonl`), claudeLine(100_000))
    const reader = new ContextReader({ home, codexHome: home, tabs: () => [tab('c', 'claude', id)] })
    await reader.read()
    appendFileSync(log, `{"type":"user","big":"${'가'.repeat(200_000)}"}\n`)
    expect((await reader.read()).c.usedTokens).toBe(100_000)
    id = 'b87c01fb-1111-4222-8333-444455556666'
    expect(await reader.read()).toEqual({})
  })
})
