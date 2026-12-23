import { describe, expect, it } from 'vitest'
import { cleanTerminalTitle, MAX_AUTO_TITLE, pickTabTitle } from '../../src/renderer/src/terminal/terminalTitle'
import type { TerminalTab } from '../../src/shared/workspace'

describe('cleanTerminalTitle (Claude·Codex가 정한 터미널 이름 다듬기)', () => {
  it('앞에 붙은 회전·상태 표시를 뗀다', () => {
    expect(cleanTerminalTitle('✳ 로그인 버그 고치기')).toBe('로그인 버그 고치기')
    expect(cleanTerminalTitle('⠐ Fix login bug')).toBe('Fix login bug')
    expect(cleanTerminalTitle('⠂⠂ · README 정리')).toBe('README 정리')
  })

  it('회전 글자만 바뀌는 제목은 같은 이름이 된다 (다시 그리지 않게)', () => {
    expect(cleanTerminalTitle('⠐ 결제 화면')).toBe(cleanTerminalTitle('⠂ 결제 화면'))
  })

  it('제어 문자와 겹친 빈칸을 정리한다', () => {
    expect(cleanTerminalTitle('  결제\u0007   화면\t시험  ')).toBe('결제 화면 시험')
  })

  it('프로그램 이름뿐인 제목은 쓰지 않는다 (원래 탭 이름을 둔다)', () => {
    for (const raw of ['✳ Claude Code', 'Claude', 'codex', 'agy', 'Antigravity CLI', 'Windows PowerShell', 'pwsh', '', '✳ ']) {
      expect(cleanTerminalTitle(raw)).toBeNull()
    }
  })

  it('셸이 넣는 경로·프로그램 파일 제목은 쓰지 않는다', () => {
    for (const raw of [
      'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      'MINGW64:/c/Developer/terminal',
      '관리자: Windows PowerShell',
      'user@pc: ~/shop',
      '~/shop',
      'pwsh.exe'
    ]) {
      expect(cleanTerminalTitle(raw)).toBeNull()
    }
  })

  it('글자 방향을 바꾸는 숨은 문자는 지운다 (이름이 거꾸로 보이게 꾸미지 못하게)', () => {
    expect(cleanTerminalTitle('✳ 로그인‮ 수정⁦')).toBe('로그인 수정')
  })

  it('여는 괄호로 시작하는 이름은 괄호를 남긴다', () => {
    expect(cleanTerminalTitle('✳ [WIP] 로그인')).toBe('[WIP] 로그인')
    expect(cleanTerminalTitle('⠐ (1) 정리')).toBe('(1) 정리')
  })

  it('작업 이름 안의 / 는 그대로 둔다', () => {
    expect(cleanTerminalTitle('✳ API/로그인 정리')).toBe('API/로그인 정리')
  })

  it('너무 길면 줄임표로 자른다', () => {
    const title = cleanTerminalTitle(`✳ ${'가'.repeat(MAX_AUTO_TITLE + 20)}`)
    expect(title).toHaveLength(MAX_AUTO_TITLE)
    expect(title?.endsWith('…')).toBe(true)
  })
})

describe('pickTabTitle (탭에 보일 이름)', () => {
  const tab = (extra: Partial<TerminalTab> = {}): TerminalTab => ({ id: 't1', projectId: 'p1', title: 'Claude 2', kind: 'claude', ...extra })

  it('터미널 이름이 있으면 그것을 보인다', () => {
    expect(pickTabTitle(tab(), '로그인 버그 고치기')).toBe('로그인 버그 고치기')
  })

  it('터미널 이름이 아직 없으면 원래 이름을 보인다', () => {
    expect(pickTabTitle(tab(), null)).toBe('Claude 2')
  })

  it('사용자가 직접 바꾼 이름은 건드리지 않는다', () => {
    expect(pickTabTitle(tab({ title: '내 서버', isRenamed: true }), '로그인 버그 고치기')).toBe('내 서버')
  })

  it('지휘자·일꾼·보조 터미널 탭은 지휘가 정한 이름을 그대로 둔다', () => {
    expect(pickTabTitle(tab({ title: 'Orchestrator', role: 'orchestrator' }), '다른 이름')).toBe('Orchestrator')
    expect(pickTabTitle(tab({ title: 'T1 로그인', role: 'worker' }), '다른 이름')).toBe('T1 로그인')
    expect(pickTabTitle(tab({ title: 'T1 npm test', role: 'helper' }), '다른 이름')).toBe('T1 npm test')
  })

  it('지휘자에게 잠시 맡긴 사용자 탭은 터미널 이름을 보인다', () => {
    expect(pickTabTitle(tab({ role: 'worker', isAdopted: true }), '로그인 버그 고치기')).toBe('로그인 버그 고치기')
  })
})
