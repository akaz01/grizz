// 화면 글의 언어. 열쇠는 한국어 원문 그대로이고, 영어일 때만 사전에서 찾아 바꾼다.
// 메인과 화면은 저마다 이 값을 하나씩 갖는다. (설정이 바뀌면 둘 다 바꾼다)
import { EN_MAIN } from './enMain'
import { EN_UI } from './enUi'

export type Language = 'ko' | 'en'
export const LANGUAGES: readonly Language[] = ['ko', 'en']

export const EN = { ...EN_UI, ...EN_MAIN }
/** 옮길 수 있는 글. 사전에 없는 글을 쓰면 타입 오류가 나서 빠뜨리지 않는다. */
export type TextKey = keyof typeof EN
export type TextValue = string | number

/** 같은 한국어를 다르게 옮길 때 붙이는 구분 (예: '대기##task'). 화면에는 나오지 않는다. */
const NOTE_MARK = '##'

let current: Language = 'ko'
const listeners = new Set<() => void>()

export const isLanguage = (value: unknown): value is Language => LANGUAGES.includes(value as Language)
export const getLanguage = (): Language => current

export function setLanguage(language: Language): void {
  if (language === current) return
  current = language
  for (const listener of listeners) listener()
}

export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 컴퓨터의 언어 목록(가장 좋아하는 것이 앞)에서 처음 쓸 언어를 고른다. */
export function languageOf(systemLanguages: readonly string[]): Language {
  return /^ko\b/i.test(systemLanguages[0] ?? '') ? 'ko' : 'en'
}

/** 값을 넣기 전의 글 */
export function template(key: TextKey): string {
  if (current === 'en') return EN[key]
  const mark = key.indexOf(NOTE_MARK)
  return mark < 0 ? key : key.slice(0, mark)
}

/** {0}·{1}에 값을 넣는다. {s0}은 0번 값이 1이 아닐 때만 s (영어 복수형) */
export function fill(text: string, values: readonly TextValue[]): string {
  return text.replace(/\{(s?)(\d)\}/g, (_whole, plural: string, index: string) => {
    const value = values[Number(index)]
    if (plural) return Number(value) === 1 ? '' : 's'
    return String(value ?? '')
  })
}

/** 지금 언어의 글 */
export function t(key: TextKey, ...values: TextValue[]): string {
  return fill(template(key), values)
}
