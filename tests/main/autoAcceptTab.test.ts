// 자동 수락을 지휘자 탭에 저장하고, 터미널로 띄울 때 쓰는 규칙
import { describe, expect, it } from 'vitest'
import { parseWorkspaceCommand } from '../../src/main/ipcValidation'
import { autoAcceptOf, parseWorkspace, setAutoAccept, tabCommand } from '../../src/main/workspace/workspaceModel'
import type { TerminalTab, WorkspaceState } from '../../src/shared/workspace'

const boss: TerminalTab = { id: 't-orch', projectId: 'p1', title: '지휘', kind: 'claude', role: 'orchestrator', runId: 'r-0000abcd' }
const worker: TerminalTab = { id: 't-work', projectId: 'p1', title: '일꾼', kind: 'claude', role: 'worker', runId: 'r-0000abcd', taskId: 'T1' }
const state: WorkspaceState = {
  version: 1,
  projects: [{ id: 'p1', name: 'shop', path: 'C:\\shop' }],
  tabs: [boss, worker],
  activeProjectId: 'p1',
  activeTabIds: { p1: 't-orch' }
}

describe('자동 수락 고르기', () => {
  it('지휘자 탭에만 저장하고, 매번 묻기로 돌리면 지운다', () => {
    const auto = setAutoAccept(state, 't-orch', 'auto')
    expect(auto.ok && autoAcceptOf(auto.data, 't-orch')).toBe('auto')
    const back = auto.ok && setAutoAccept(auto.data, 't-orch', 'ask')
    expect(back && back.ok && back.data).toEqual(state)
    expect(setAutoAccept(state, 't-work', 'all').ok).toBe(false)
    expect(setAutoAccept(state, 'none', 'all').ok).toBe(false)
  })

  it('지휘자가 아니면 늘 매번 묻기다', () => {
    const forged = { ...state, tabs: [boss, { ...worker, autoAccept: 'all' as const }] }
    expect([autoAcceptOf(forged, 't-work'), autoAcceptOf(forged, 't-orch'), autoAcceptOf(forged, null)]).toEqual(['ask', 'ask', 'ask'])
  })

  it('앱을 다시 켜도 남고, 저장 파일의 틀린 값과 일꾼의 값은 버린다', () => {
    const saved = { ...state, tabs: [{ ...boss, autoAccept: 'all' }, { ...worker, autoAccept: 'all' }, { ...boss, id: 't3', autoAccept: 'yes' }] }
    expect(parseWorkspace(JSON.parse(JSON.stringify(saved))).tabs.map((tab) => tab.autoAccept)).toEqual(['all', undefined, undefined])
  })

  it('모두 자동 수락은 "유지"를 고르지 않으면 앱을 다시 켤 때 이전 방식으로 돌아간다', () => {
    const reopen = (from: WorkspaceState): string | undefined => parseWorkspace(JSON.parse(JSON.stringify(from))).tabs[0].autoAccept
    const pick = (from: WorkspaceState, mode: 'ask' | 'auto' | 'all', isKept?: boolean): WorkspaceState => {
      const result = setAutoAccept(from, 't-orch', mode, isKept)
      if (!result.ok) throw new Error(result.error)
      return result.data
    }
    const auto = pick(state, 'auto')
    expect(autoAcceptOf(pick(auto, 'all'), 't-orch')).toBe('all')
    expect([reopen(pick(auto, 'all')), reopen(pick(state, 'all')), reopen(pick(auto, 'all', true))]).toEqual(['auto', undefined, 'all'])
    // 켠 채로 "유지"를 켰다 꺼도 처음의 이전 방식을 잊지 않는다
    expect(reopen(pick(pick(auto, 'all'), 'all', false))).toBe('auto')
    expect(reopen(pick(pick(pick(auto, 'all'), 'all', true), 'all', false))).toBe('auto')
    // 다른 방식으로 바꾸면 남는 것이 없다
    expect(pick(pick(auto, 'all'), 'ask')).toEqual(state)
    expect(pick(pick(state, 'all'), 'auto')).toEqual(auto)
    // 이 칸이 생기기 전에 저장한 것은 그대로 유지한다. 저장 파일의 틀린 값은 버린다
    const saved = (extra: object): WorkspaceState => ({ ...state, tabs: [{ ...boss, autoAccept: 'all', ...extra } as TerminalTab, worker] })
    expect([reopen(saved({})), reopen(saved({ acceptBefore: 'all' })), reopen(saved({ acceptBefore: 'ask' }))]).toEqual(['all', undefined, undefined])
  })

  it('화면이 보낸 요청은 모양을 확인한다', () => {
    expect(parseWorkspaceCommand({ type: 'setAutoAccept', tabId: 't-orch', mode: 'all', isKept: true })).toEqual({ ok: true, data: { type: 'setAutoAccept', tabId: 't-orch', mode: 'all', isKept: true } })
    expect(parseWorkspaceCommand({ type: 'setAutoAccept', tabId: 't-orch', mode: 'all', isKept: 'yes' }).ok).toBe(false)
    expect(parseWorkspaceCommand({ type: 'setAutoAccept', tabId: 't-orch', mode: 'auto', extra: 1 })).toEqual({ ok: true, data: { type: 'setAutoAccept', tabId: 't-orch', mode: 'auto' } })
    expect(parseWorkspaceCommand({ type: 'setAutoAccept', tabId: 't-orch', mode: 'bypass' }).ok).toBe(false)
  })

  it('터미널로 띄울 때: 무엇을 골라도 Claude는 묻는 모드로 (통과는 hook만 시킨다)', () => {
    const modeOf = (tab: TerminalTab): string | undefined => /--permission-mode (\w+)/.exec(tabCommand(tab, 'powershell', 'C:/s.json') ?? '')?.[1]
    expect([modeOf(boss), modeOf({ ...boss, autoAccept: 'auto' }), modeOf({ ...boss, autoAccept: 'all' }), modeOf({ ...worker, autoAccept: 'auto' })]).toEqual(['manual', 'manual', 'manual', 'manual'])
  })
})
