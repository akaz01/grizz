// 화면의 언어: 창을 열 때 메인이 주소(?lang=)로 알려 준 언어로 시작하고, 설정에서 바꾸면 곧바로 다시 그린다.
import { useSyncExternalStore, type ReactNode } from 'react'
import { fill, getLanguage, isLanguage, setLanguage, subscribeLanguage, template, type Language, type TextKey, type TextValue } from '../../../shared/i18n'

/** 언어를 바꾸고, 화면 읽기 프로그램이 알맞은 목소리를 고르도록 문서에도 적는다. */
export function changeLanguage(language: Language): void {
  setLanguage(language)
  if (typeof document !== 'undefined') document.documentElement.lang = language
}

// 첫 그림부터 맞는 언어로 나오게 이 파일을 불러올 때 바로 정한다. (다른 언어가 잠깐 비치지 않게)
if (typeof window !== 'undefined') {
  const first = new URLSearchParams(window.location?.search).get('lang')
  if (isLanguage(first)) changeLanguage(first)
}

/** 글을 보여 주는 부품마다 부른다: 언어가 바뀌면 그 부품을 다시 그린다. */
export function useLanguage(): Language {
  return useSyncExternalStore(subscribeLanguage, getLanguage)
}

/** 글 안의 <b>…</b>를 굵게 그린다. 값은 나눈 뒤에 넣으므로 값 속의 꺾쇠는 글자 그대로 보인다. */
export function boldText(key: TextKey, ...values: TextValue[]): ReactNode {
  return template(key)
    .split(/<b>(.*?)<\/b>/)
    .map((part, index) => (index % 2 === 1 ? <b key={index}>{fill(part, values)}</b> : fill(part, values)))
}
