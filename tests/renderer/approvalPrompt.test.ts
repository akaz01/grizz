// 메인이 보낸 확인 질문(일꾼 허용·명령 실행)의 모양 검사: 모양이 틀리면 막대를 띄우지 않는다.
import { describe, expect, it } from 'vitest'
import { parseApprovalPrompt } from '../../src/renderer/src/state/approvalPrompt'

const command = {
  kind: 'command',
  requestId: 'req-1',
  projectName: '내 프로젝트',
  command: 'npm run dev',
  cwd: 'C:\\work\\shop\\web',
  shell: 'powershell',
  why: '화면 확인용 개발 서버'
}

const worker = { kind: 'worker', requestId: 'req-2', projectName: 'shop', taskId: 'T1', taskTitle: '로그인', agent: 'claude' }

describe('parseApprovalPrompt', () => {
  it('명령 실행 확인과 일꾼 허용을 종류로 구분해 받는다', () => {
    expect(parseApprovalPrompt(command)).toEqual(command)
    expect(parseApprovalPrompt(worker)).toEqual(worker)
    expect(parseApprovalPrompt({ ...worker, agent: 'agy' })).toEqual({ ...worker, agent: 'agy' })
    expect(parseApprovalPrompt({ ...worker, tabTitle: '내 Claude', gitRisks: ['훅 2개'] })).toMatchObject({ tabTitle: '내 Claude', gitRisks: ['훅 2개'] })
  })

  it('이어받기 질문은 작업과 두 AI가 모두 맞을 때만 받는다', () => {
    const relay = { kind: 'relay', requestId: 'req-3', projectName: 'my-shop', taskId: 'T1', taskTitle: '배송비', from: 'codex', to: 'claude' }
    expect(parseApprovalPrompt({ ...relay, extra: 1 })).toEqual(relay)
    expect(parseApprovalPrompt({ ...relay, to: 'gpt' })).toBeNull()
    expect(parseApprovalPrompt({ ...relay, from: undefined })).toBeNull()
    expect(parseApprovalPrompt({ ...relay, taskTitle: 3 })).toBeNull()
    expect(parseApprovalPrompt({ ...relay, projectName: undefined })).toBeNull()
  })

  it('모양이 틀리면 null', () => {
    expect(parseApprovalPrompt(null)).toBeNull()
    expect(parseApprovalPrompt('x')).toBeNull()
    expect(parseApprovalPrompt({ ...command, kind: 'shell' })).toBeNull()
    expect(parseApprovalPrompt({ ...command, command: 3 })).toBeNull()
    expect(parseApprovalPrompt({ ...command, command: '' })).toBeNull()
    expect(parseApprovalPrompt({ ...command, cwd: undefined })).toBeNull()
    expect(parseApprovalPrompt({ ...command, why: null })).toBeNull()
    expect(parseApprovalPrompt({ ...command, shell: 'fish' })).toBeNull()
    expect(parseApprovalPrompt({ ...command, shell: 'zsh' })).not.toBeNull()
    expect(parseApprovalPrompt({ ...command, shell: undefined })).toBeNull()
    expect(parseApprovalPrompt({ ...command, requestId: '' })).toBeNull()
    expect(parseApprovalPrompt({ ...worker, agent: 'gpt' })).toBeNull()
    expect(parseApprovalPrompt({ ...worker, gitRisks: [1] })).toBeNull()
  })

  it('일꾼 모델 배정 한 줄은 글일 때만 받는다 (지휘 계획 5단계)', () => {
    expect(parseApprovalPrompt({ ...worker, model: 'Claude Haiku' })).toEqual({ ...worker, model: 'Claude Haiku' })
    expect(parseApprovalPrompt({ ...worker, model: '' })).toBeNull()
    expect(parseApprovalPrompt({ ...worker, model: 3 })).toBeNull()
  })

  it('다시 실행 확인: restartOf가 있으면 받고, 글이 아니면 null', () => {
    expect(parseApprovalPrompt({ ...command, restartOf: 'X1 dev' })).toEqual({ ...command, restartOf: 'X1 dev' })
    expect(parseApprovalPrompt({ ...command, restartOf: 3 })).toBeNull()
    expect(parseApprovalPrompt({ ...command, restartOf: '' })).toBeNull()
  })

  it('일꾼 한도 확인: 6~10명, 지금 한도, 이유', () => {
    const limit = { kind: 'limit', requestId: 'req-3', projectName: 'shop', max: 7, current: 5, why: '독립 작업 7개' }
    expect(parseApprovalPrompt(limit)).toEqual(limit)
    expect(parseApprovalPrompt({ ...limit, max: 5 })).toBeNull()
    expect(parseApprovalPrompt({ ...limit, max: 11 })).toBeNull()
    expect(parseApprovalPrompt({ ...limit, max: 7.5 })).toBeNull()
    expect(parseApprovalPrompt({ ...limit, max: '7' })).toBeNull()
    expect(parseApprovalPrompt({ ...limit, current: 0 })).toBeNull()
    expect(parseApprovalPrompt({ ...limit, why: null })).toBeNull()
    expect(parseApprovalPrompt({ ...limit, extra: 1 })).toEqual(limit)
  })

  it('필요 없는 칸은 버린다', () => {
    expect(parseApprovalPrompt({ ...command, extra: '<b>' })).toEqual(command)
  })
})

describe('parseApprovalPrompt: mterm exec', () => {
  it('exec 칸은 1~600초 정수일 때만 받고, 다시 실행(restartOf)과 함께 오면 null', () => {
    expect(parseApprovalPrompt({ ...command, exec: { timeoutSeconds: 120 } })).toEqual({ ...command, exec: { timeoutSeconds: 120 } })
    for (const exec of [{ timeoutSeconds: 0 }, { timeoutSeconds: 601 }, { timeoutSeconds: 1.5 }, { timeoutSeconds: '9' }, null, 'x']) {
      expect(parseApprovalPrompt({ ...command, exec })).toBeNull()
    }
    expect(parseApprovalPrompt({ ...command, exec: { timeoutSeconds: 5 }, restartOf: 'X1 dev' })).toBeNull()
    expect(parseApprovalPrompt({ ...command, exec: { timeoutSeconds: 5, extra: 1 } })).toEqual({ ...command, exec: { timeoutSeconds: 5 } })
  })
})
