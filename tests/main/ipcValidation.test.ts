import { describe, expect, it } from 'vitest'
import {
  isExternalUrl,
  isPtyId,
  isTerminalSize,
  parseCreateRequest,
  parseWorkspaceCommand
} from '../../src/main/ipcValidation'

describe('isExternalUrl', () => {
  it('http, https 주소만 허용한다', () => {
    expect(isExternalUrl('https://code.claude.com/docs')).toBe(true)
    expect(isExternalUrl('http://localhost:3000')).toBe(true)
  })

  it.each(['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'ms-settings:privacy', '아무 글', 42])(
    '%j 은 거부한다',
    (input) => {
      expect(isExternalUrl(input)).toBe(false)
    }
  )
})

describe('parseCreateRequest', () => {
  it('탭 번호와 크기만 받는다 (경로·명령 같은 다른 값은 버린다)', () => {
    const result = parseCreateRequest({ tabId: 't-1', cols: 80, rows: 24, cwd: 'C:\\Windows', command: 'evil' })
    expect(result).toEqual({ ok: true, data: { tabId: 't-1', cols: 80, rows: 24 } })
  })

  it.each([
    null,
    'text',
    { tabId: '', cols: 80, rows: 24 },
    { tabId: '../x', cols: 80, rows: 24 },
    { tabId: 't-1', cols: 0, rows: 24 },
    { tabId: 't-1', cols: 80, rows: 1.5 }
  ])('잘못된 요청 %j 은 거부한다', (input) => {
    expect(parseCreateRequest(input).ok).toBe(false)
  })
})

describe('parseWorkspaceCommand', () => {
  it.each([
    { type: 'addProject', path: 'C:\\projects\\shop' },
    { type: 'renameProject', projectId: 'p-1', name: '쇼핑몰' },
    { type: 'removeProject', projectId: 'p-1' },
    { type: 'reorderProjects', projectIds: ['p-2', 'p-1'] },
    { type: 'createTab', projectId: 'p-1', kind: 'claude' },
    { type: 'closeTab', tabId: 't-1' },
    { type: 'renameTab', tabId: 't-1', title: '서버' },
    { type: 'reorderTabs', projectId: 'p-1', tabIds: ['t-2', 't-1'] },
    { type: 'setActive', projectId: 'p-1', tabId: null },
    { type: 'setActive', projectId: 'p-1', tabId: 't-1' }
  ])('올바른 요청 %j 을 받는다', (input) => {
    expect(parseWorkspaceCommand(input)).toEqual({ ok: true, data: input })
  })

  it('알 수 없는 필드는 버린다', () => {
    expect(parseWorkspaceCommand({ type: 'closeTab', tabId: 't-1', extra: 1 })).toEqual({
      ok: true,
      data: { type: 'closeTab', tabId: 't-1' }
    })
  })

  it.each([
    null,
    { type: 'deleteEverything' },
    { type: 'addProject', path: '' },
    { type: 'createTab', projectId: 'p-1', kind: 'powershell -c rm' },
    { type: 'renameTab', tabId: 't-1', title: 5 },
    { type: 'reorderTabs', projectId: 'p-1', tabIds: 't-1' },
    { type: 'closeTab', tabId: 'a b' }
  ])('잘못된 요청 %j 은 거부한다', (input) => {
    expect(parseWorkspaceCommand(input).ok).toBe(false)
  })
})

describe('isPtyId / isTerminalSize', () => {
  it('셸 번호 형식을 확인한다', () => {
    expect(isPtyId('pty-3')).toBe(true)
    expect(isPtyId('pty-')).toBe(false)
    expect(isPtyId(3)).toBe(false)
  })

  it('터미널 크기는 1~1000 사이 정수만 허용한다', () => {
    expect(isTerminalSize(80, 24)).toBe(true)
    expect(isTerminalSize(0, 24)).toBe(false)
    expect(isTerminalSize(80, 5000)).toBe(false)
    expect(isTerminalSize('80', 24)).toBe(false)
  })
})
