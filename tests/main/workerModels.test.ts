// 일꾼 모델 배정표(한 곳의 상수)·표시 글·저장 파일 검사 (지휘 계획 5단계)
import { describe, expect, it } from 'vitest'
import {
  CLAUDE_TIERS,
  CODEX_REFUSED_SLUGS,
  isCodexSlug,
  parseWorkerModel,
  WORK_KINDS,
  WORKER_MODEL_TABLE,
  workerModelLabel
} from '../../src/shared/workerModels'
import { addTask, createRun, summarizeTasks } from '../../src/main/orchestration/runModel'
import { parseRun } from '../../src/main/orchestration/runStorage'

describe('배정표 (한 곳의 상수)', () => {
  it('Claude 역할표는 정해 둔 그대로다 (best/min/up)', () => {
    const claude = Object.fromEntries(WORK_KINDS.map((kind) => [kind, WORKER_MODEL_TABLE[kind].claude]))
    expect(claude).toEqual({
      design: { best: 'fable', min: 'opus', effort: 'high' },
      plan: { best: 'opus', min: 'sonnet', effort: 'high' },
      review: { best: 'opus', min: 'opus', up: 'fable', effort: 'high' },
      build: { best: 'sonnet', min: 'sonnet', effort: null },
      research: { best: 'haiku', min: 'haiku', effort: null },
      visual: { best: 'sonnet', min: 'sonnet', effort: null }
    })
  })

  it('Codex 표: 설계만 astra, 계획·검토·구현은 sol, 조사는 luna, 화면은 terra (사용자 지시: astra가 비싸다)', () => {
    const codex = Object.fromEntries(WORK_KINDS.map((kind) => [kind, WORKER_MODEL_TABLE[kind].codex]))
    expect(codex).toEqual({
      design: { family: 'astra', effort: 'high', heavyEffort: 'xhigh' },
      plan: { family: 'sol', effort: 'high', heavyEffort: 'high' },
      review: { family: 'sol', effort: 'high', heavyEffort: 'xhigh' },
      build: { family: 'sol', effort: 'medium', heavyEffort: 'medium' },
      research: { family: 'luna', effort: 'low', heavyEffort: 'low' },
      visual: { family: 'terra', effort: 'medium', heavyEffort: 'medium' }
    })
  })

  it('표의 어떤 칸도 max·ultra를 자동으로 고르지 않는다', () => {
    for (const kind of WORK_KINDS) {
      const { claude, codex } = WORKER_MODEL_TABLE[kind]
      for (const effort of [claude.effort, codex.effort, codex.heavyEffort]) expect(['max', 'ultra']).not.toContain(effort)
    }
  })

  it('Codex 모델 이름은 정해진 모양만, codex-auto-review는 이름으로도 거절한다', () => {
    expect(isCodexSlug('gpt-6.2-astra')).toBe(true)
    expect(CODEX_REFUSED_SLUGS).toContain('codex-auto-review')
    for (const bad of ['codex-auto-review', 'GPT-6', '-gpt', 'gpt 6', "gpt'6", 'gpt;rm', 'a'.repeat(42), '', 'gpt$x']) {
      expect(isCodexSlug(bad)).toBe(false)
    }
  })
})

describe('표시 글 (새 줄 없이 한 줄)', () => {
  it('Claude는 모델 이름과 노력 단계(있을 때만), Codex는 slug와 노력 단계', () => {
    expect(workerModelLabel({ agent: 'claude', model: 'sonnet', fallback: [], effort: null }, 'claude')).toBe('Claude Sonnet')
    expect(workerModelLabel({ agent: 'claude', model: 'fable', fallback: ['opus'], effort: 'high' }, 'claude')).toBe('Claude Fable · high')
    expect(workerModelLabel({ agent: 'codex', model: 'gpt-6.2-astra', effort: 'high' }, 'codex')).toBe('Codex gpt-6.2-astra · high')
    expect(workerModelLabel({ agent: 'codex', model: null, effort: 'medium' }, 'codex')).toBe('Codex 기본 모델 · medium')
  })

  it('배정이 없는 옛 작업은 에이전트 이름만', () => {
    expect(workerModelLabel(null, 'codex')).toBe('Codex')
    expect(workerModelLabel(null, 'claude')).toBe('Claude')
  })
})

describe('저장 파일의 배정 검사', () => {
  it('맞는 모양만 살린다', () => {
    expect(parseWorkerModel({ agent: 'claude', model: 'opus', fallback: ['sonnet'], effort: 'high' })).toEqual({
      agent: 'claude',
      model: 'opus',
      fallback: ['sonnet'],
      effort: 'high'
    })
    expect(parseWorkerModel({ agent: 'codex', model: null, effort: null })).toEqual({ agent: 'codex', model: null, effort: null })
  })

  it('이상한 모델·대체 사슬·노력 단계·명령 글자는 버린다', () => {
    const bad = [
      { agent: 'claude', model: 'gpt', fallback: [], effort: null },
      { agent: 'claude', model: 'sonnet', fallback: ['opus'], effort: null },
      { agent: 'claude', model: 'opus', fallback: ['haiku', 'sonnet'], effort: null },
      { agent: 'claude', model: 'opus', fallback: [], effort: 'ultra' },
      { agent: 'codex', model: 'gpt-6; calc', effort: 'high' },
      { agent: 'codex', model: 'codex-auto-review', effort: 'high' },
      { agent: 'codex', model: 'gpt-6.2-sol', effort: 'turbo' },
      { agent: 'other', model: 'x' },
      'opus',
      null
    ]
    for (const raw of bad) expect(parseWorkerModel(raw)).toBeNull()
  })

  it('CLAUDE_TIERS는 강한 것부터', () => {
    expect(CLAUDE_TIERS).toEqual(['fable', 'opus', 'sonnet', 'haiku'])
  })
})

describe('작업판에 배정 저장·불러오기', () => {
  const base = { title: '조사', briefFile: 'b.md', briefText: 'x', dependsOn: [], files: [], isReadOnly: true, isIsolated: false }

  it('작업 종류·무거움·배정이 저장되고 그대로 다시 읽힌다', () => {
    const run = createRun({ id: 'r-0000abcd', projectId: 'p1', orchestratorTabId: 't1', now: 0 })
    const added = addTask(run, {
      ...base,
      id: 'T1',
      agent: 'codex',
      kind: 'review',
      isHeavy: true,
      workerModel: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'xhigh' }
    })
    if (!added.ok) throw new Error(added.error)
    const restored = parseRun(JSON.parse(JSON.stringify(added.data)))
    expect(restored?.tasks[0]).toMatchObject({ kind: 'review', isHeavy: true, workerModel: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'xhigh' } })
    expect(summarizeTasks(added.data)[0]).toMatchObject({ kind: 'review', heavy: true, model: 'Codex gpt-6.2-sol · xhigh' })
  })

  it('옛 저장 파일(배정 칸 없음)은 build·배정 없음으로 읽고, 에이전트가 다른 배정·고친 배정은 버린다', () => {
    const run = createRun({ id: 'r-0000abcd', projectId: 'p1', orchestratorTabId: 't1', now: 0 })
    const added = addTask(run, { ...base, id: 'T1', agent: 'claude' })
    if (!added.ok) throw new Error(added.error)
    const saved = JSON.parse(JSON.stringify(added.data))
    delete saved.tasks[0].kind
    delete saved.tasks[0].isHeavy
    delete saved.tasks[0].workerModel
    expect(parseRun(saved)?.tasks[0]).toMatchObject({ kind: 'build', isHeavy: false, workerModel: null })
    saved.tasks[0].kind = 'hack'
    saved.tasks[0].workerModel = { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }
    expect(parseRun(saved)?.tasks[0]).toMatchObject({ kind: 'build', workerModel: null })
    saved.tasks[0].workerModel = { agent: 'claude', model: 'opus --dangerously-skip-permissions', fallback: [], effort: null }
    expect(parseRun(saved)?.tasks[0].workerModel).toBeNull()
  })
})
