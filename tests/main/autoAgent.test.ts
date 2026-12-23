// "작업하는 AI: 자동" — 일의 종류로 맡을 AI를 고른다
import { describe, expect, it } from 'vitest'
import { workerAgentFor as agentFor, workerAgents } from '../../src/main/orchestration/autoAgent'
import { mergeSettings, parseSettings } from '../../src/main/settings/settingsModel'
import { DEFAULT_SETTINGS, type AgentKind, type Settings } from '../../src/shared/settings'
import { WORK_KINDS, type WorkKind } from '../../src/shared/workerModels'

const auto = (autoAgents: Partial<Settings['autoAgents']> = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  defaultAgent: 'auto',
  autoAgents: { design: 'claude', build: 'codex', visual: 'agy', research: 'agy', ...autoAgents }
})

const workerAgentFor = (settings: Settings, kind: WorkKind, orchestrator: AgentKind = 'claude'): AgentKind => agentFor(settings, kind, orchestrator)

describe('workerAgentFor (맡을 AI 고르기)', () => {
  it('AI 하나로 정해 두었으면 어떤 일이든 그 AI', () => {
    const fixed = { ...auto(), defaultAgent: 'agy' as const }
    expect(WORK_KINDS.map((kind) => workerAgentFor(fixed, kind))).toEqual(WORK_KINDS.map(() => 'agy'))
  })

  it('자동이면 일의 종류마다 정한 AI. 계획은 설계와 같은 AI가 맡는다', () => {
    expect((['design', 'plan', 'build', 'visual', 'research'] as const).map((kind) => workerAgentFor(auto(), kind))).toEqual(['claude', 'claude', 'codex', 'agy', 'agy'])
  })

  it('자동일 때 검토는 만드는 AI가 아닌 AI. 쓰기로 한 AI를 먼저 고른다', () => {
    expect(workerAgentFor(auto(), 'review')).toBe('claude')
    expect(workerAgentFor(auto({ design: 'codex', visual: 'codex', research: 'agy' }), 'review')).toBe('agy')
    expect(workerAgentFor(auto({ design: 'claude', build: 'claude', visual: 'claude', research: 'claude' }), 'review')).toBe('codex')
    // 맡기기로 하지 않은 AI 중에서는 지휘하는 AI가 먼저 (깔려 있는 것이 확실하므로)
    expect(workerAgentFor(auto({ design: 'claude', build: 'claude', visual: 'claude', research: 'claude' }), 'review', 'agy')).toBe('agy')
  })

  it('쓰기로 한 AI 목록은 겹치지 않게, 설계를 맡은 AI부터', () => {
    expect(workerAgents(auto())).toEqual(['claude', 'codex', 'agy'])
    expect(workerAgents(DEFAULT_SETTINGS)).toEqual(['claude'])
  })
})

describe('자동 설정 저장', () => {
  it('예전 저장 파일에는 없으므로 처음 값으로 읽고, 틀린 칸만 처음 값으로 채운다', () => {
    expect(parseSettings({ version: 1, defaultAgent: 'codex' })).toMatchObject({ defaultAgent: 'codex', autoAgents: DEFAULT_SETTINGS.autoAgents })
    expect(parseSettings({ defaultAgent: 'auto', autoAgents: { build: 'agy', visual: 'gpt', extra: 1 } })).toMatchObject({
      defaultAgent: 'auto',
      autoAgents: { ...DEFAULT_SETTINGS.autoAgents, build: 'agy' }
    })
    expect(parseSettings({ autoAgents: [] }).autoAgents).toEqual(DEFAULT_SETTINGS.autoAgents)
  })

  it('화면은 바뀐 칸만 보낸다: 잇달아 바꿔도 앞에 바꾼 칸이 남는다', () => {
    const first = mergeSettings(DEFAULT_SETTINGS, { autoAgents: { design: 'agy' } })
    const second = first.ok ? mergeSettings(first.data, { autoAgents: { research: 'codex' } }) : first
    expect(second).toMatchObject({ ok: true, data: { autoAgents: { ...DEFAULT_SETTINGS.autoAgents, design: 'agy', research: 'codex' } } })
  })

  it('틀린 칸이 하나라도 있으면 받지 않는다. 지휘하는 AI는 자동이 될 수 없다', () => {
    const autoAgents = { design: 'agy', build: 'agy', visual: 'claude', research: 'codex' }
    expect(mergeSettings(DEFAULT_SETTINGS, { defaultAgent: 'auto', autoAgents: { ...autoAgents, extra: 1 } })).toEqual({
      ok: true,
      data: { ...DEFAULT_SETTINGS, defaultAgent: 'auto', autoAgents }
    })
    for (const patch of [{ autoAgents: {} }, { autoAgents: { cook: 'codex' } }, { autoAgents: { ...autoAgents, build: 'auto' } }, { autoAgents: null }, { orchestratorAgent: 'auto' }]) {
      expect(mergeSettings(DEFAULT_SETTINGS, patch).ok).toBe(false)
    }
  })
})
