// 아래 입력칸에 쓰던 글을 탭마다 따로 둔다. (다른 탭으로 옮기면 그 탭에 쓰던 글이 나오고, 돌아오면 그대로 있다)
// 앱을 끄면 사라진다. (비밀번호 등을 쓰다 만 글이 파일에 남지 않게)
import { create } from 'zustand'

interface DraftState {
  /** 탭 번호 → 쓰던 글 (빈 글은 두지 않는다) */
  drafts: Readonly<Record<string, string>>
  setDraft(tabId: string, next: string | ((current: string) => string)): void
  /** 닫힌 탭의 글을 지운다. (보이는 탭이 없을 때 쓴 글, 번호 '',은 남긴다) */
  keepOnly(tabIds: readonly string[]): void
  /** 보이는 탭이 없을 때 받아쓴 글을 이제 보이는 탭의 글 뒤로 옮긴다. */
  claimHomeless(tabId: string): void
}

export const useDrafts = create<DraftState>((set) => ({
  drafts: {},
  setDraft: (tabId, next) =>
    set(({ drafts }) => {
      const { [tabId]: current = '', ...others } = drafts
      const text = typeof next === 'function' ? next(current) : next
      return { drafts: text === '' ? others : { ...others, [tabId]: text } }
    }),
  keepOnly: (tabIds) =>
    set((state) => {
      const entries = Object.entries(state.drafts)
      const kept = entries.filter(([tabId]) => tabId === '' || tabIds.includes(tabId))
      // 바뀐 것이 없으면 다시 그리지 않게 그대로 둔다.
      return kept.length === entries.length ? state : { drafts: Object.fromEntries(kept) }
    }),
  claimHomeless: (tabId) =>
    set((state) => {
      const { '': homeless, ...owned } = state.drafts
      if (!homeless || tabId === '') return state
      return { drafts: { ...owned, [tabId]: [owned[tabId], homeless].filter(Boolean).join(' ') } }
    })
}))
