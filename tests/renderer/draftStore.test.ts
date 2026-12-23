import { beforeEach, describe, expect, it } from 'vitest'
import { useDrafts } from '../../src/renderer/src/state/draftStore'

const { setDraft, keepOnly, claimHomeless } = useDrafts.getState()
const drafts = (): Readonly<Record<string, string>> => useDrafts.getState().drafts

describe('탭마다 쓰던 글', () => {
  beforeEach(() => useDrafts.setState({ drafts: {} }))

  it('탭마다 따로 두고 서로 섞이지 않는다', () => {
    setDraft('t1', '로그인 고쳐 줘')
    setDraft('t2', 'npm test')
    setDraft('t1', (current) => `${current} 그리고 커밋`)
    expect(drafts()).toEqual({ t1: '로그인 고쳐 줘 그리고 커밋', t2: 'npm test' })
  })

  it('보내거나 지워서 비면 그 탭 것만 없앤다', () => {
    setDraft('t1', '가')
    setDraft('t2', '나')
    setDraft('t1', '')
    expect(drafts()).toEqual({ t2: '나' })
  })

  it('쓰던 글이 없는 탭은 빈 글에서 시작하고, 앞 상태는 바꾸지 않는다', () => {
    const before = drafts()
    setDraft('t3', (current) => `[${current}]`)
    expect(drafts().t3).toBe('[]')
    expect(before).toEqual({})
  })

  it('닫힌 탭의 글은 지우고, 바뀐 것이 없으면 그대로 둔다', () => {
    setDraft('t1', '가')
    setDraft('t2', '나')
    keepOnly(['t2', 't3'])
    expect(drafts()).toEqual({ t2: '나' })
    const before = drafts()
    keepOnly(['t2'])
    expect(drafts()).toBe(before)
  })

  it('보이는 탭이 없을 때 받아쓴 글은 지우지 않고, 다음에 보이는 탭의 글 뒤로 옮긴다', () => {
    setDraft('', '로그인 고쳐 줘')
    setDraft('t1', '그리고')
    keepOnly(['t1'])
    expect(drafts()).toEqual({ '': '로그인 고쳐 줘', t1: '그리고' })
    claimHomeless('t1')
    expect(drafts()).toEqual({ t1: '그리고 로그인 고쳐 줘' })
    const before = drafts()
    claimHomeless('t1')
    expect(drafts()).toBe(before)
  })
})
