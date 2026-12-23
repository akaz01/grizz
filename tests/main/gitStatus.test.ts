import { describe, expect, it } from 'vitest'
import { parseGitStatus } from '../../src/main/stats/gitStatus'

describe('parseGitStatus (git status --porcelain=v1 -b 결과 읽기)', () => {
  it('브랜치와 바뀐 파일 수를 읽는다', () => {
    const output = ['## main...origin/main [ahead 2, behind 1]', ' M src/app.ts', '?? new.txt', 'A  added.ts', ''].join('\n')
    expect(parseGitStatus(output)).toEqual({ isRepo: true, branch: 'main', changedFiles: 3, ahead: 2, behind: 1 })
  })

  it('원격이 없는 브랜치', () => {
    expect(parseGitStatus('## feat/로그인\n')).toEqual({
      isRepo: true,
      branch: 'feat/로그인',
      changedFiles: 0,
      ahead: 0,
      behind: 0
    })
  })

  it('아직 커밋이 없는 새 저장소', () => {
    expect(parseGitStatus('## No commits yet on main\n?? a.txt\n')).toEqual({
      isRepo: true,
      branch: 'main',
      changedFiles: 1,
      ahead: 0,
      behind: 0
    })
  })

  it('브랜치에서 벗어난 상태(HEAD 분리)는 브랜치 없음으로', () => {
    expect(parseGitStatus('## HEAD (no branch)\n')).toEqual({
      isRepo: true,
      branch: null,
      changedFiles: 0,
      ahead: 0,
      behind: 0
    })
  })
})
