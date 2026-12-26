import { describe, expect, it } from 'vitest'
import { mergeSettings, parseSettings } from '../../src/main/settings/settingsModel'
import { MAX_SAVED_REQUESTS, MAX_SAVED_REQUEST_LENGTH } from '../../src/shared/savedRequests'
import { DEFAULT_SETTINGS, WINDOWS_SHELL_KINDS } from '../../src/shared/settings'

describe('parseSettings (저장 파일 읽기)', () => {
  it('올바른 값은 그대로 읽는다', () => {
    const saved = {
      version: 1,
      defaultAgent: 'codex',
      autoAgents: { design: 'codex', build: 'agy', visual: 'claude', research: 'agy' },
      orchestratorAgent: 'codex',
      defaultShell: 'gitbash',
      fontSize: 16,
      notifyWhenDone: false,
      expertMode: true,
      speechKey: 'F8',
      speechMicId: 'mic-123',
      speechAutoSend: true,
      savedRequests: ['테스트하고 커밋해 줘', '첫 줄\n둘째 줄'],
      language: 'en',
      theme: 'light',
      hasSeenAcceptAll: true
    }
    expect(parseSettings(saved, 'ko', WINDOWS_SHELL_KINDS)).toEqual(saved)
  })

  it('테마는 예전 저장 파일에 없거나 틀리면 다크이고, 아는 것만 바꿀 수 있다', () => {
    expect(parseSettings({ version: 1 }).theme).toBe('dark')
    expect(parseSettings({ theme: 'pink' }).theme).toBe('dark')
    expect(mergeSettings(DEFAULT_SETTINGS, { theme: 'light' })).toMatchObject({ ok: true, data: { theme: 'light' } })
    expect(mergeSettings(DEFAULT_SETTINGS, { theme: 'pink' }).ok).toBe(false)
  })

  it('언어가 없거나 틀리면 컴퓨터의 언어로 읽고, 고른 언어가 있으면 그것을 지킨다', () => {
    expect(parseSettings({ version: 1 }, 'en').language).toBe('en')
    expect(parseSettings({ language: 'fr' }, 'en').language).toBe('en')
    expect(parseSettings({ language: 'ko' }, 'en').language).toBe('ko')
  })

  it('언어는 아는 것만 바꿀 수 있다', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, { language: 'en' })).toMatchObject({ ok: true, data: { language: 'en' } })
    expect(mergeSettings(DEFAULT_SETTINGS, { language: 'fr' }).ok).toBe(false)
  })

  it('자주 쓰는 부탁은 예전 저장 파일에 없으면 빈 목록이고, 틀린 항목은 빼고 읽는다', () => {
    expect(parseSettings({ version: 1 }).savedRequests).toEqual([])
    expect(parseSettings({ savedRequests: '커밋' }).savedRequests).toEqual([])
    expect(parseSettings({ savedRequests: ['가', 7, '', ' ', '나\u001b[2J', '가', '다'.repeat(MAX_SAVED_REQUEST_LENGTH + 1), '라'] }).savedRequests).toEqual(['가', '라'])
    const many = Array.from({ length: MAX_SAVED_REQUESTS + 5 }, (_, index) => `부탁 ${index}`)
    expect(parseSettings({ savedRequests: many }).savedRequests).toHaveLength(MAX_SAVED_REQUESTS)
  })

  it('음성 입력 설정은 예전 저장 파일에 없으면 F2·기본 마이크·바로 보내지 않기로 읽는다', () => {
    const old = parseSettings({ version: 1, defaultAgent: 'claude' })
    expect(old).toMatchObject({ speechKey: 'F2', speechMicId: '', speechAutoSend: false })
    expect(parseSettings({ speechKey: 'F5', speechMicId: 7, speechAutoSend: 'yes' })).toMatchObject({
      speechKey: 'F2',
      speechMicId: '',
      speechAutoSend: false
    })
  })

  it('지휘하는 AI는 예전 저장 파일에 없거나 틀리면 Claude로 읽는다 (기본 에이전트와 따로)', () => {
    expect(parseSettings({ version: 1, defaultAgent: 'codex' })).toMatchObject({ defaultAgent: 'codex', orchestratorAgent: 'claude' })
    expect(parseSettings({ orchestratorAgent: 'gpt' }).orchestratorAgent).toBe('claude')
  })

  it('전문가형은 예전 저장 파일에 없으면 꺼진 채(기본형)로 읽는다', () => {
    expect(parseSettings({ version: 1, defaultAgent: 'claude' }).expertMode).toBe(false)
    expect(parseSettings({ expertMode: 'yes' }).expertMode).toBe(false)
  })

  it('없어진 설정(새 프로젝트에서 AI 바로 열기)이 저장 파일에 남아 있으면 버린다', () => {
    expect(parseSettings({ version: 1, openAgentOnNewProject: true })).toEqual(DEFAULT_SETTINGS)
  })

  it('틀리거나 없는 항목은 기본값으로 채운다', () => {
    expect(parseSettings({ defaultAgent: 'gpt', defaultShell: 'zsh', fontSize: 99 }, 'ko', WINDOWS_SHELL_KINDS)).toEqual({ ...DEFAULT_SETTINGS, defaultShell: 'powershell' })
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS)
  })
})

describe('mergeSettings (화면이 보낸 변경 적용)', () => {
  it('자주 쓰는 부탁은 목록째로 덮어쓸 수 없다', () => {
    const current = { ...DEFAULT_SETTINGS, savedRequests: ['가'] }
    expect(mergeSettings(current, { savedRequests: [], fontSize: 15 })).toEqual({ ok: true, data: { ...current, fontSize: 15 } })
  })

  it('보낸 항목만 바꾼다', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, { defaultShell: 'cmd' }, WINDOWS_SHELL_KINDS)).toEqual({
      ok: true,
      data: { ...DEFAULT_SETTINGS, defaultShell: 'cmd' }
    })
  })

  it('글자 크기는 정수로, 허용 범위 안으로 맞춘다', () => {
    const result = mergeSettings(DEFAULT_SETTINGS, { fontSize: 15.6 })
    expect(result.ok && result.data.fontSize).toBe(16)
    const tooBig = mergeSettings(DEFAULT_SETTINGS, { fontSize: 50 })
    expect(tooBig.ok && tooBig.data.fontSize).toBe(20)
  })

  it('음성 입력 키·마이크·바로 보내기를 바꾼다', () => {
    const result = mergeSettings(DEFAULT_SETTINGS, { speechKey: 'F9', speechMicId: 'abc', speechAutoSend: true })
    expect(result.ok && result.data).toMatchObject({ speechKey: 'F9', speechMicId: 'abc', speechAutoSend: true })
  })

  it('지휘하는 AI만 바꾸면 기본 에이전트는 그대로다', () => {
    const result = mergeSettings(DEFAULT_SETTINGS, { orchestratorAgent: 'codex' })
    expect(result.ok && result.data).toMatchObject({ orchestratorAgent: 'codex', defaultAgent: 'claude' })
  })

  it.each([
    { defaultAgent: 'gpt' },
    { orchestratorAgent: 'gpt' },
    { orchestratorAgent: null },
    { defaultShell: 'bash -c rm' },
    { fontSize: '14' },
    { speechKey: 'F1' },
    { speechKey: 'Space' },
    { speechMicId: 'x'.repeat(513) },
    { speechAutoSend: 'yes' },
    null
  ])(
    '잘못된 변경 %j 은 거부한다',
    (patch) => {
      expect(mergeSettings(DEFAULT_SETTINGS, patch).ok).toBe(false)
    }
  )
})
