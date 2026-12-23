// Claude 일꾼 배정·task-add 인자 읽기·일꾼 탭 명령 조립 (지휘 계획 5단계)
import { describe, expect, it, vi } from 'vitest'
import { claudeFallbackChain, hasModelFlag, planClaude, resolveTaskModel, workerModelFlags } from '../../src/main/orchestration/modelPlan'
import { parseCodexCatalog } from '../../src/main/orchestration/codexModels'
import { ROLE_KICKOFF, tabCommand } from '../../src/main/workspace/workspaceModel'
import { isControlCommandLine } from '../../src/shared/controlCommandLine'
import type { TerminalTab } from '../../src/shared/workspace'
import type { WorkerModel } from '../../src/shared/workerModels'

const none = { model: '', effort: '' }

describe('Claude 배정', () => {
  it('가장 중요한 일에 가장 강한 모델, 계정에 없으면 min까지 내려가는 대체 사슬', () => {
    expect(planClaude('design', false, none)).toEqual({ ok: true, data: { agent: 'claude', model: 'fable', fallback: ['opus'], effort: 'high' } })
    expect(planClaude('plan', false, none)).toEqual({ ok: true, data: { agent: 'claude', model: 'opus', fallback: ['sonnet'], effort: 'high' } })
    expect(planClaude('review', false, none)).toEqual({ ok: true, data: { agent: 'claude', model: 'opus', fallback: [], effort: 'high' } })
    expect(planClaude('build', false, none)).toEqual({ ok: true, data: { agent: 'claude', model: 'sonnet', fallback: [], effort: null } })
    expect(planClaude('research', false, none)).toEqual({ ok: true, data: { agent: 'claude', model: 'haiku', fallback: [], effort: null } })
    expect(planClaude('visual', false, none)).toEqual({ ok: true, data: { agent: 'claude', model: 'sonnet', fallback: [], effort: null } })
  })

  it('무거운 검토만 up(fable)으로 오르고, 대체 사슬은 min(opus)에서 멈춘다 (검토는 opus 아래로 내려가지 않는다)', () => {
    expect(planClaude('review', true, none)).toMatchObject({ data: { model: 'fable', fallback: ['opus'] } })
    expect(planClaude('build', true, none)).toMatchObject({ data: { model: 'sonnet', fallback: [] } })
    expect(planClaude('design', true, none)).toMatchObject({ data: { model: 'fable', fallback: ['opus'] } })
  })

  it('대체 사슬: best 아래부터 min까지, min 아래는 넣지 않는다', () => {
    expect(claudeFallbackChain('fable', 'opus')).toEqual(['opus'])
    expect(claudeFallbackChain('fable', 'haiku')).toEqual(['opus', 'sonnet', 'haiku'])
    expect(claudeFallbackChain('opus', 'opus')).toEqual([])
    expect(claudeFallbackChain('sonnet', 'fable')).toEqual([])
  })

  it('지휘자가 --model을 주면 그 모델, 대체 사슬은 바로 아래 한 단계까지', () => {
    expect(planClaude('build', false, { model: 'opus', effort: '' })).toMatchObject({ data: { model: 'opus', fallback: ['sonnet'], effort: null } })
    expect(planClaude('design', false, { model: 'fable', effort: '' })).toMatchObject({ data: { model: 'fable', fallback: ['opus'], effort: 'high' } })
    expect(planClaude('research', false, { model: 'haiku', effort: '' })).toMatchObject({ data: { model: 'haiku', fallback: [] } })
  })

  it('--model은 fable·opus·sonnet·haiku만, --effort는 low~max만', () => {
    for (const model of ['claude-opus-5-5', 'gpt-6.2-sol', 'Opus', 'opus;calc']) {
      expect(planClaude('build', false, { model, effort: '' })).toMatchObject({ ok: false, error: expect.stringContaining('fable, opus, sonnet or haiku') })
    }
    expect(planClaude('build', false, { model: '', effort: 'max' })).toMatchObject({ data: { model: 'sonnet', effort: 'max' } })
    expect(planClaude('build', false, { model: '', effort: 'ultra' })).toMatchObject({ ok: false })
  })
})

describe('task-add 인자 읽기', () => {
  const noCodex = vi.fn(async () => null)

  it('--kind가 없으면 build, --heavy는 값 없는 플래그', async () => {
    expect(await resolveTaskModel('claude', {}, noCodex)).toEqual({
      ok: true,
      data: { kind: 'build', isHeavy: false, workerModel: { agent: 'claude', model: 'sonnet', fallback: [], effort: null } }
    })
    expect(await resolveTaskModel('claude', { kind: 'review', heavy: true }, noCodex)).toMatchObject({ data: { kind: 'review', isHeavy: true, workerModel: { model: 'fable' } } })
    expect(noCodex).not.toHaveBeenCalled()
  })

  it('모르는 종류·값 붙은 --heavy·값 없는 --model/--effort는 거절', async () => {
    expect(await resolveTaskModel('claude', { kind: 'architect' }, noCodex)).toMatchObject({ ok: false, error: expect.stringContaining('design|plan|review|build|research|visual') })
    expect(await resolveTaskModel('claude', { kind: true }, noCodex)).toMatchObject({ ok: false })
    expect(await resolveTaskModel('claude', { heavy: 'yes' }, noCodex)).toMatchObject({ ok: false, error: expect.stringContaining('--heavy') })
    expect(await resolveTaskModel('claude', { model: true }, noCodex)).toMatchObject({ ok: false })
    expect(await resolveTaskModel('claude', { effort: true }, noCodex)).toMatchObject({ ok: false })
  })

  it('Codex 작업만 모델 목록을 읽는다', async () => {
    const load = vi.fn(async () => parseCodexCatalog({ models: [{ slug: 'gpt-6-luna', visibility: 'list', priority: 1, supported_reasoning_levels: [{ effort: 'low' }] }] }))
    expect(await resolveTaskModel('codex', { kind: 'research' }, load)).toMatchObject({ data: { workerModel: { agent: 'codex', model: 'gpt-6-luna', effort: 'low' } } })
    expect(load).toHaveBeenCalledTimes(1)
  })
})

describe('일꾼 탭 명령 조립 (앱의 고정 조각만)', () => {
  const opus: WorkerModel = { agent: 'claude', model: 'opus', fallback: ['sonnet'], effort: 'high' }
  const sonnet: WorkerModel = { agent: 'claude', model: 'sonnet', fallback: [], effort: null }
  const astra: WorkerModel = { agent: 'codex', model: 'gpt-6.2-astra', effort: 'high' }
  const codexDefault: WorkerModel = { agent: 'codex', model: null, effort: 'medium' }

  it('인자 조각', () => {
    expect(workerModelFlags(opus)).toBe(' --model opus --fallback-model sonnet --effort high')
    expect(workerModelFlags(sonnet)).toBe(' --model sonnet')
    expect(workerModelFlags({ agent: 'claude', model: 'fable', fallback: ['opus', 'sonnet'], effort: null })).toBe(' --model fable --fallback-model opus,sonnet')
    expect(workerModelFlags(astra)).toBe(' -m gpt-6.2-astra -c model_reasoning_effort=high')
    expect(workerModelFlags(codexDefault)).toBe(' -c model_reasoning_effort=medium')
    expect(workerModelFlags({ agent: 'codex', model: null, effort: null })).toBe('')
    expect(workerModelFlags(null)).toBe('')
  })

  it('모델 인자가 실제로 붙는지 (Codex 기본 모델이면 붙지 않는다, 6단계 힌트의 기준)', () => {
    expect(hasModelFlag(opus)).toBe(true)
    expect(hasModelFlag(astra)).toBe(true)
    expect(hasModelFlag(codexDefault)).toBe(false)
    expect(hasModelFlag(null)).toBe(false)
    expect(hasModelFlag({ agent: 'codex', model: 'codex-auto-review', effort: null })).toBe(false)
  })

  it('검사를 통과하지 못한 값은 하나도 붙이지 않는다 (지휘자 글자가 명령에 들어가지 않게)', () => {
    const forged = [
      { agent: 'claude', model: 'opus --dangerously-skip-permissions', fallback: [], effort: null },
      { agent: 'codex', model: "x' ; calc ; '", effort: 'high' },
      { agent: 'codex', model: 'codex-auto-review', effort: 'high' },
      { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high -c sandbox_mode=danger-full-access' }
    ]
    for (const model of forged) expect(workerModelFlags(model as unknown as WorkerModel)).toBe('')
  })

  const tab = (kind: 'claude' | 'codex', extra: Partial<TerminalTab> = {}): TerminalTab => ({
    id: 't-1',
    projectId: 'p1',
    kind,
    title: 'T1 x',
    role: 'worker',
    runId: 'r-1',
    taskId: 'T1',
    ...extra
  })

  it('셸마다: 안전 인자 뒤, 첫 질문 앞에 붙는다 (따옴표 없이)', () => {
    const kick = ROLE_KICKOFF.worker
    expect(tabCommand(tab('claude'), 'powershell', undefined, opus)).toBe(
      `claude --allowedTools 'Edit(.multiterm/runs/r-1/T1-result.md)' --permission-mode manual --model opus --fallback-model sonnet --effort high '${kick}'`
    )
    expect(tabCommand(tab('claude'), 'cmd', undefined, opus)).toBe(
      `claude --allowedTools "Edit(.multiterm/runs/r-1/T1-result.md)" --permission-mode manual --model opus --fallback-model sonnet --effort high "${kick}"`
    )
    expect(tabCommand(tab('codex'), 'gitbash', undefined, astra)).toBe(
      `codex --sandbox workspace-write --ask-for-approval on-request -m gpt-6.2-astra -c model_reasoning_effort=high '${kick}'`
    )
    expect(tabCommand(tab('codex'), 'cmd', undefined, astra)).toBe(
      `codex --sandbox workspace-write --ask-for-approval on-request -m gpt-6.2-astra -c model_reasoning_effort=high "${kick}"`
    )
  })

  it('조립된 명령에는 금지 인자가 없다', () => {
    for (const shell of ['powershell', 'cmd', 'gitbash'] as const) {
      for (const [kind, model] of [['claude', opus], ['codex', astra], ['codex', codexDefault]] as const) {
        const command = tabCommand(tab(kind), shell, undefined, model) ?? ''
        for (const banned of ['--worktree', '--approve-for-me', '--dangerously', ' -p ', 'codex-auto-review', 'bypass']) expect(command).not.toContain(banned)
      }
    }
  })

  it('배정은 일꾼 탭에만 (맡긴 탭·지휘자·보통 탭에는 붙이지 않는다)', () => {
    expect(tabCommand(tab('claude', { isAdopted: true }), 'powershell', undefined, opus)).toBe('claude')
    expect(tabCommand(tab('codex', { role: 'orchestrator', taskId: undefined }), 'powershell', undefined, astra)).not.toContain('-m ')
    expect(tabCommand(tab('codex', { role: undefined }), 'powershell', undefined, astra)).toBe('codex')
    expect(tabCommand(tab('claude'), 'powershell', undefined, astra)).not.toContain('-m ')
  })
})

describe('mterm 판별 규칙이 새 인자를 통과시킨다 (4b의 엄격한 규칙)', () => {
  it('--kind·--heavy·--model·--effort', () => {
    const base = 'mterm task-add --id T1 --title "조사" --brief-file .multiterm/runs/r-1/T1.md --readonly'
    for (const extra of [' --kind research', ' --kind review --heavy', ' --agent codex --model gpt-6.2-astra --effort xhigh', ' --heavy --kind design', ' --model opus']) {
      expect(isControlCommandLine(base + extra)).toBe(true)
    }
    expect(isControlCommandLine(`${base} --model gpt;calc`)).toBe(false)
    expect(isControlCommandLine(`${base} --model $x`)).toBe(false)
  })
})
