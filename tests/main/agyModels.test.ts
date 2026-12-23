// agy가 알려 주는 모델 목록으로, 일에 맞는 계열의 가장 새 모델을 고른다
import { describe, expect, it, vi } from 'vitest'
import { AGY_LIST_RETRY_MS, AGY_LIST_TTL_MS, createAgyModelReader, parseAgyModels } from '../../src/main/orchestration/agyModels'
import { planAgy, resolveTaskModel, workerModelFlags } from '../../src/main/orchestration/modelPlan'

const LIST = [
  'Fetching available models...',
  'gemini-4-neon-high\tGemini Neon (High)',
  'gemini-4-neon-medium\tGemini Neon (Medium)',
  'gemini-4-carbon-medium\tGemini Carbon (Medium)',
  'gemini-4-carbon-high\tGemini Carbon (High)',
  'gemini-helium-low\tGemini Helium (Low)',
  'gemini-pro-orchestrator\tOrchestrator (Carbon)',
  'claude-opus-5-5-high\tClaude Opus 5.5 (High)'
].join('\r\n')
const none = { model: '', effort: '' }
const modelOf = (kind: Parameters<typeof planAgy>[0], list: string, request = none) => {
  const plan = planAgy(kind, request, parseAgyModels(list))
  return plan.ok ? [plan.data.model, plan.data.effort] : plan.error
}

describe('agy 모델 고르기', () => {
  it('일의 종류에 맞는 계열과 깊이를 고른다. 깊이는 이름에 들어 있어 따로 붙이지 않는다', () => {
    expect(modelOf('design', LIST)).toEqual(['gemini-4-carbon-high', null])
    expect(modelOf('review', LIST)).toEqual(['gemini-4-carbon-high', null])
    expect(modelOf('build', LIST)).toEqual(['gemini-4-neon-medium', null])
    expect(modelOf('research', LIST)).toEqual(['gemini-helium-low', null])
    expect(modelOf('design', LIST, { model: '', effort: 'medium' })).toEqual(['gemini-4-carbon-medium', null])
  })

  it('새 버전이 목록에 생기면 그것을 쓴다 (10은 9보다 새 것)', () => {
    expect(modelOf('design', `${LIST}\ngemini-4.5-carbon-high\tx`)).toEqual(['gemini-4.5-carbon-high', null])
    expect(modelOf('design', `gemini-10-carbon-high\n${LIST}\ngemini-9-carbon-high`)).toEqual(['gemini-10-carbon-high', null])
    // 새 버전에 원하는 깊이가 없으면 그 버전에서 가장 가까운 깊이
    expect(modelOf('design', `${LIST}\ngemini-5-carbon-medium`)).toEqual(['gemini-5-carbon-medium', null])
  })

  it('원하는 깊이가 없고 더 약한 것도 없으면 가장 약한 깊이 (목록의 순서와 상관없이)', () => {
    expect(modelOf('build', LIST, { model: '', effort: 'low' })).toEqual(['gemini-4-neon-medium', null])
    expect(modelOf('research', 'gemini-helium-high\ngemini-helium-medium')).toEqual(['gemini-helium-medium', null])
  })

  it('그 계열이 없거나 목록을 못 읽으면 사용자가 agy에서 고른 모델 그대로', () => {
    expect(modelOf('design', 'gemini-5-argon-high')).toEqual([null, 'high'])
    expect(modelOf('design', '오류가 났어요')).toEqual([null, 'high'])
    expect(parseAgyModels('')).toBeNull()
  })

  it('직접 준 이름은 목록에 있을 때만 받는다 (agy는 없는 이름을 조용히 다른 모델로 바꾼다)', () => {
    expect(modelOf('build', LIST, { model: 'gemini-4-carbon', effort: 'high' })).toEqual(['gemini-4-carbon', 'high'])
    expect(modelOf('build', LIST, { model: 'gemini-4-carbon-high', effort: '' })).toEqual(['gemini-4-carbon-high', null])
    expect(modelOf('build', LIST, { model: 'gemini-3-carbon', effort: '' })).toMatch(/gemini-4-neon-high/)
    expect(modelOf('build', LIST, { model: 'gemini-4-carbon-high', effort: 'low' })).toMatch(/leave out --effort/)
    expect(modelOf('build', LIST, { model: 'gemini-4-carbon', effort: 'low' })).toMatch(/must be medium\|high/)
    // agy가 함께 주는 다른 회사 모델은 스스로 고르지는 않지만, 사용자가 원하면 쓸 수 있다
    expect(modelOf('build', LIST, { model: 'claude-opus-5-5-high', effort: '' })).toEqual(['claude-opus-5-5-high', null])
  })

  it('agy 작업일 때만 목록을 읽고, 명령에는 고른 이름만 붙는다', async () => {
    const load = vi.fn(async () => parseAgyModels(LIST))
    await resolveTaskModel('claude', {}, async () => null, load)
    expect(load).not.toHaveBeenCalled()
    const planned = await resolveTaskModel('agy', { kind: 'plan' }, async () => null, load)
    expect(planned.ok && workerModelFlags(planned.data.workerModel)).toBe(' --model gemini-4-carbon-high')
  })
})

describe('agy 목록 읽기', () => {
  it('한동안은 다시 묻지 않고, 시간이 지나면 새 목록을 받는다. 동시에 물어도 한 번만', async () => {
    let now = 0
    const run = vi.fn(async () => LIST)
    const read = createAgyModelReader(run, () => now)
    await Promise.all([read(), read()])
    now = AGY_LIST_TTL_MS - 1
    expect((await read())?.models.length).toBe(5)
    expect(run).toHaveBeenCalledTimes(1)
    now = AGY_LIST_TTL_MS
    await read()
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('실패하면 전에 받은 목록을 쓰고 (없으면 null), 잠시 뒤에 다시 묻는다', async () => {
    let now = 0
    const run = vi.fn(async (): Promise<string> => Promise.reject(new Error('offline')))
    const read = createAgyModelReader(run, () => now)
    expect(await read()).toBeNull()
    expect(await read()).toBeNull()
    expect(run).toHaveBeenCalledTimes(1)
    now = AGY_LIST_RETRY_MS
    run.mockResolvedValueOnce(LIST)
    expect((await read())?.models.length).toBe(5)
    now += AGY_LIST_TTL_MS
    expect((await read())?.models.length).toBe(5)
  })
})
