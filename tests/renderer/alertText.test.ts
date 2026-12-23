import { describe, expect, it } from 'vitest'
import type { ApprovalPrompt, RunTaskSummary } from '../../src/shared/ipc'
import { approvalAlert, finishedAlert, plainLine, promptAlert, readApprovalQuestion, runAlert, stoppedAlert } from '../../src/renderer/src/state/alertText'

const task = (title: string, status: RunTaskSummary['status'] = 'done'): Pick<RunTaskSummary, 'title' | 'status'> => ({ title, status })

describe('plainLine (정리 글에서 알림에 쓸 한 줄)', () => {
  it('첫 문단만, 꾸밈 기호 없이 한 줄로', () => {
    expect(plainLine('## 끝난 일\n**5만원**이 넘으면\n`배송비`가 0원이 돼요.\n\n자세한 내용은 …')).toBe('5만원이 넘으면 배송비가 0원이 돼요.')
  })

  it('문단이 없으면 제목이나 목록의 첫 줄, 코드뿐이거나 비어 있으면 없음', () => {
    expect(plainLine('- 시험 6개 통과\n- 저장함')).toBe('시험 6개 통과')
    expect(plainLine('# 다 됐어요')).toBe('다 됐어요')
    expect(plainLine('```\nnpm test\n```')).toBeNull()
    expect(plainLine('  ')).toBeNull()
    expect(plainLine(null)).toBeNull()
  })

  it('길면 말줄임표로 자른다', () => {
    const line = plainLine('가'.repeat(500))
    expect(line?.length).toBe(140)
    expect(line?.endsWith('…')).toBe(true)
  })
})

describe('끝났을 때', () => {
  it('무슨 일인지 제목에, 정리 글을 본문에 쓴다', () => {
    expect(finishedAlert('배송비 계산 고치기', 'my-shop', '5만원이 넘으면 0원이 돼요.')).toEqual({
      title: '배송비 계산 고치기 · 끝났어요',
      body: '5만원이 넘으면 0원이 돼요.'
    })
  })

  it('정리 글이 없으면 어느 프로젝트인지 알려 준다', () => {
    expect(finishedAlert('터미널 1', 'my-shop', null).body).toBe('my-shop에서 하던 일이에요. 눌러서 확인해 주세요.')
  })

  it('오류로 멈춘 것은 끝난 것처럼 말하지 않는다', () => {
    expect(stoppedAlert('Orchestrator', 'my-shop', '사용량 한도에 걸렸어요')).toEqual({
      title: 'Orchestrator · 멈췄어요',
      body: '사용량 한도에 걸렸어요'
    })
  })

  it('맡긴 일은 모아서 한 번만, 실패한 것이 있으면 드러낸다', () => {
    expect(runAlert('my-shop', [task('배송비 계산'), task('상품 목록')])).toEqual({
      title: 'my-shop · 맡긴 일 2개가 모두 끝났어요',
      body: '배송비 계산 · 상품 목록'
    })
    expect(runAlert('my-shop', [task('배송비 계산'), task('상품 목록', 'failed'), task('시험', 'stopped')])).toEqual({
      title: 'my-shop · 맡긴 일 3개 중 2개를 끝내지 못했어요',
      body: '배송비 계산 · 상품 목록 (실패) · 시험 (멈춤)'
    })
  })
})

describe('결정이 필요할 때', () => {
  it('확인 줄의 질문을 한 줄로 쓴다', () => {
    const base = { requestId: 'r', projectName: 'my-shop' }
    const bodyOf = (prompt: ApprovalPrompt): string => promptAlert(prompt).body
    expect(promptAlert({ ...base, kind: 'relay', taskId: 'T1', taskTitle: '배송비', from: 'claude', to: 'codex' })).toEqual({
      title: 'my-shop · 결정이 필요해요',
      body: 'Claude가 사용량 한도에 걸렸어요. Codex가 이어서 할까요?'
    })
    expect(bodyOf({ ...base, kind: 'command', command: 'npm run dev', cwd: 'C:\\shop', shell: 'cmd', why: '' })).toBe('이 명령을 실행해도 될까요?  npm run dev')
    expect(bodyOf({ ...base, kind: 'limit', max: 8, current: 5, why: '' })).toBe('동시에 일하는 AI를 8명까지 늘릴까요? (지금 5명)')
    expect(bodyOf({ ...base, kind: 'worker', taskId: 'T1', taskTitle: '배송비', agent: 'codex' })).toBe('Codex에게 이 일을 맡길까요?  배송비')
    expect(bodyOf({ ...base, kind: 'worker', taskId: 'T1', taskTitle: '배송비', agent: 'codex', tabTitle: '내 탭' })).toBe('열어 둔 ‘내 탭’ 탭에 이 일을 맡길까요?  배송비')
  })

  it('AI가 터미널에서 묻는 명령을 읽는다', () => {
    const question = '이 명령을 실행해도 될까요?  npm test -- cart'
    const claude = [' Bash command', '', '   npm test -- cart', '   Run the cart tests', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No']
    expect(readApprovalQuestion(claude)).toBe(question)
    expect(readApprovalQuestion(['Would you like to run the following command?', '', '  $ npm test -- cart', '', '› 1. Yes, proceed'])).toBe(question)
    expect(readApprovalQuestion(['Run this command?', '  npm test -- cart', '> 1. Yes, run once'])).toBe(question)
  })

  it('파일을 고치려는 것과 처음 여는 폴더를 믿을지 묻는 것도 읽는다', () => {
    expect(readApprovalQuestion([' Do you want to make this edit to app.ts?', ' ❯ 1. Yes'])).toBe('app.ts 파일을 고쳐도 될까요?')
    expect(readApprovalQuestion([' Do you want to create cart.ts?', ' ❯ 1. Yes'])).toBe('cart.ts 파일을 만들거나 바꿔도 될까요?')
    expect(readApprovalQuestion(['❯ No, exit', '  Yes, I trust this folder'])).toBe('이 폴더를 믿고 열까요?')
  })

  it('무엇을 묻는지 확실하지 않으면 지어내지 않는다', () => {
    expect(readApprovalQuestion(['  1. Yes, run once', '> 4. No'])).toBeNull()
    expect(readApprovalQuestion([' Do you want to proceed?', ' ❯ 1. Yes'])).toBeNull()
    expect(readApprovalQuestion(['Run this command?', '> 1. Yes, run once'])).toBeNull()
    expect(approvalAlert('상품 목록 화면', null)).toEqual({ title: '상품 목록 화면 · 허락이 필요해요', body: '눌러서 무엇을 묻는지 확인해 주세요.' })
  })
})
