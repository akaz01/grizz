// 자주 쓰는 부탁의 저장 규칙 (화면은 단추를 보여 줄 때, 메인은 저장할 때 쓴다)
import type { Result } from './ipc'
import { hasUnsafeChar } from './unsafeText'
import { t } from './i18n'

export const MAX_SAVED_REQUESTS = 30
export const MAX_SAVED_REQUEST_LENGTH = 2000

/** 저장할 모양: 앞뒤 빈칸과 보이지 않는 제어 글자를 뺀다. (줄바꿈과 탭은 남긴다) */
function cleaned(text: string): string {
  const kept = [...text.replace(/\r\n?/g, '\n')].filter((char) => char === '\n' || char === '\t' || !hasUnsafeChar(char))
  return kept.join('').trim()
}

/** 저장된 모양 그대로인 부탁인지 (저장 파일을 읽을 때) */
export function isSavedRequest(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.length <= MAX_SAVED_REQUEST_LENGTH && cleaned(value) === value
}

export function isSaved(list: readonly string[], text: string): boolean {
  return list.includes(cleaned(text))
}

/** 맨 위에 넣은 새 목록. 이미 있으면 맨 위로 올린다. */
export function saveRequest(list: readonly string[], text: string): Result<readonly string[]> {
  const request = cleaned(text)
  if (request === '') return { ok: false, error: t('저장할 글이 없어요.') }
  if (request.length > MAX_SAVED_REQUEST_LENGTH) {
    return { ok: false, error: t('너무 길어요. {0}자까지 저장할 수 있어요.', MAX_SAVED_REQUEST_LENGTH.toLocaleString()) }
  }
  const others = list.filter((saved) => saved !== request)
  if (others.length >= MAX_SAVED_REQUESTS) {
    return { ok: false, error: t('{0}개까지 저장할 수 있어요. 안 쓰는 것을 지워 주세요.', MAX_SAVED_REQUESTS) }
  }
  return { ok: true, data: [request, ...others] }
}
