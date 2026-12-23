// 대화 기록의 끝부분에서 지금 기억하고 있는 양(context)을 읽는 규칙 (파일과 무관한 순수 함수)
import type { ContextUse } from '../../shared/context'

type Fields = Record<string, unknown>
const fieldsOf = (value: unknown): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {})

function parseJson(text: string): Fields {
  try {
    return fieldsOf(JSON.parse(text))
  } catch {
    return {}
  }
}

/**
 * Claude Opus가 스스로 요약하는 때의 양. 기록에는 전체 크기가 없어 실제로 요약이 일어난 때를 재어 정했다.
 * (2026-12-22, 이 PC의 자동 요약 122번: 가운데 값 36만 8천)
 */
const CLAUDE_OPUS_LIMIT = 368_000

const countOf = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

/** Claude: 마지막 답이 읽은 양. 그 뒤에 요약했으면 요약하고 남은 양. 요약되는 때를 모르는 모델이면 null, 이 글에 답이 없으면 undefined */
export function parseClaudeContext(text: string): ContextUse | null | undefined {
  const lines = text.split('\n')
  let compactedTokens = 0
  for (let index = lines.length - 1; index >= 0; index--) {
    const raw = lines[index]
    if (raw.includes('"compact_boundary"')) {
      const line = parseJson(raw)
      if (line.subtype === 'compact_boundary') compactedTokens ||= countOf(fieldsOf(line.compactMetadata).postTokens)
      continue
    }
    if (!raw.includes('"usage"')) continue
    const line = parseJson(raw)
    // 하위 에이전트의 답은 이 대화가 기억하는 양이 아니다.
    if (line.type !== 'assistant' || line.isSidechain === true) continue
    const message = fieldsOf(line.message)
    const usage = fieldsOf(message.usage)
    const read = countOf(usage.input_tokens) + countOf(usage.cache_read_input_tokens) + countOf(usage.cache_creation_input_tokens)
    if (read === 0) continue // 오류 안내처럼 Claude가 답하지 않은 줄
    if (!String(message.model).startsWith('claude-opus')) return null
    return { usedTokens: compactedTokens || read, limitTokens: CLAUDE_OPUS_LIMIT, isEstimate: true }
  }
  return undefined
}

/** Codex: 마지막 답이 읽은 양과 모델의 전체 크기 (둘 다 기록에 있다). 이 글에 없으면 undefined */
export function parseCodexContext(text: string): ContextUse | undefined {
  const lines = text.split('\n')
  for (let index = lines.length - 1; index >= 0; index--) {
    if (!lines[index].includes('"last_token_usage"')) continue
    const info = fieldsOf(fieldsOf(parseJson(lines[index]).payload).info)
    const usedTokens = countOf(fieldsOf(info.last_token_usage).total_tokens)
    const limitTokens = countOf(info.model_context_window)
    if (usedTokens > 0 && limitTokens > 0) return { usedTokens, limitTokens, isEstimate: false }
  }
  return undefined
}
