// 알림을 언제 띄우는지: 소식이 오는 순서가 달라도 한 번만, 볼 필요가 없을 때는 조용히
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatEvent } from '../../src/shared/chat'
import type { RunSummary, RunTaskSummary } from '../../src/shared/ipc'
import type { TerminalTab, WorkspaceState } from '../../src/shared/workspace'
import type { QuietMoment } from '../../src/renderer/src/terminal/terminalSession'
import { installAlerts } from '../../src/renderer/src/state/alerts'
import { installChatListener, useChat } from '../../src/renderer/src/state/chatStore'
import { EMPTY_CHAT } from '../../src/renderer/src/state/chatItems'
import { useRuns } from '../../src/renderer/src/state/runStore'
import { useSettings } from '../../src/renderer/src/state/settingsStore'
import { useWorkspace } from '../../src/renderer/src/state/workspaceStore'

const fake = vi.hoisted(() => {
  // 화면 상태를 기억하는 곳은 불러올 때 바로 읽는다.
  Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } })
  return {
    quiet: null as ((tabId: string, moment: QuietMoment) => void) | null,
    sessions: new Map<string, unknown>()
  }
})
vi.mock('../../src/renderer/src/terminal/terminalSession', () => ({
  setQuietListener: (listener: typeof fake.quiet) => {
    fake.quiet = listener
  }
}))
vi.mock('../../src/renderer/src/terminal/sessionRegistry', () => ({
  existingSession: (tabId: string) => fake.sessions.get(tabId),
  applyFontSize: vi.fn(),
  applyTheme: vi.fn()
}))
vi.mock('../../src/renderer/src/terminal/useTabTitle', () => ({ currentTabTitle: (tab: TerminalTab) => tab.title }))

const tab = (id: string, extra: Partial<TerminalTab> = {}): TerminalTab => ({ id, projectId: 'p1', kind: 'claude', title: `탭 ${id}`, ...extra })
const workspace: WorkspaceState = {
  version: 1,
  projects: [{ id: 'p1', name: 'shop', path: 'C:/shop' }],
  tabs: [tab('orch', { role: 'orchestrator' }), tab('mine'), tab('w1', { role: 'worker', runId: 'r1', taskId: 'T1' })],
  activeProjectId: 'p1',
  activeTabIds: { p1: 'mine' }
}

const shown: { tabId: string | null; title: string; body: string }[] = []
let isFocused = false
let sendChat: (event: ChatEvent) => void = () => {}
let stops: (() => void)[] = []

const runs = (...statuses: RunTaskSummary['status'][]): void => {
  const tasks = statuses.map((status, index) => ({ id: `T${index + 1}`, title: `일${index + 1}`, status }) as RunTaskSummary)
  useRuns.setState({ runs: [{ runId: 'r1', projectId: 'p1', status: 'active', orchestratorTabId: 'orch', hasNews: false, tasks, terms: [] } as RunSummary] })
}
const session = (activity: 'busy' | 'quiet', summary: string | null = null, lines: string[] = []) => ({
  getSnapshot: () => ({ activity }),
  readWorkSummary: () => summary,
  readApprovalLines: () => lines
})
const titles = (): string[] => shown.map((alert) => alert.title)
const answer = (text: string): void => {
  sendChat({ type: 'text', text })
  sendChat({ type: 'status', status: 'idle' })
}

beforeEach(() => {
  vi.useFakeTimers()
  shown.length = 0
  isFocused = false
  fake.sessions.clear()
  vi.stubGlobal('document', { hasFocus: () => isFocused })
  vi.stubGlobal('window', {
    multiterm: {
      notifications: { show: (alert: (typeof shown)[number]) => shown.push(alert), onClick: () => () => {} },
      chat: {
        onEvent: (listener: (message: { tabId: string; event: ChatEvent }) => void) => {
          sendChat = (event) => listener({ tabId: 'orch', event })
          return () => {}
        }
      }
    }
  })
  useWorkspace.setState({ workspace })
  useRuns.setState({ runs: [] })
  useChat.setState({ chats: { orch: { ...EMPTY_CHAT, status: 'busy' } } })
  useSettings.setState((state) => ({ settings: { ...state.settings, notifyWhenDone: true } }))
  stops = [installAlerts(), installChatListener()]
})

afterEach(() => {
  vi.runAllTimers()
  for (const stop of stops) stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Orchestrator와 맡긴 일의 알림', () => {
  it('앱이 곧 Orchestrator를 깨울 소식이 있으면 미뤘다가, 살피고 답한 뒤 한 번만 알린다', () => {
    const news = (hasNews: boolean): void => useRuns.setState(({ runs: before }) => ({ runs: before.map((run) => ({ ...run, hasNews })) }))
    useChat.setState({ chats: { orch: { ...EMPTY_CHAT, status: 'idle' } } })
    runs('running')
    useRuns.setState(({ runs: [run] }) => ({ runs: [{ ...run, hasNews: true, tasks: run.tasks.map((task) => ({ ...task, status: 'done' as const })) }] }))
    expect(shown).toEqual([])
    sendChat({ type: 'wake' })
    sendChat({ type: 'status', status: 'busy' })
    vi.runAllTimers()
    news(false)
    expect(shown).toEqual([])
    answer('모두 확인했어요')
    expect(titles()).toEqual(['shop · 맡긴 일 1개가 모두 끝났어요'])
  })

  it('소식이 있어도 Orchestrator를 깨울 수 없게 되면 그때 알린다', () => {
    useChat.setState({ chats: { orch: { ...EMPTY_CHAT, status: 'idle' } } })
    runs('running')
    useRuns.setState(({ runs: [run] }) => ({ runs: [{ ...run, hasNews: true, tasks: run.tasks.map((task) => ({ ...task, status: 'done' as const })) }] }))
    expect(shown).toEqual([])
    useRuns.setState(({ runs: [run] }) => ({ runs: [{ ...run, hasNews: false }] }))
    expect(shown).toHaveLength(1)
  })

  it('맡긴 일이 끝나고 Orchestrator가 살피는 중이면 미뤘다가, 답이 끝날 때 한 번만 알린다', () => {
    runs('running')
    runs('done')
    expect(shown).toEqual([])
    answer('모두 확인했어요')
    expect(titles()).toEqual(['shop · 맡긴 일 1개가 모두 끝났어요'])
    runs('done')
    vi.runAllTimers()
    expect(shown).toHaveLength(1)
  })

  it('일꾼이 아직 일하는 동안 Orchestrator가 답을 마치면 조용하고, 일이 모두 끝나면 바로 알린다', () => {
    runs('running', 'waiting')
    answer('맡겼어요')
    expect(shown).toEqual([])
    runs('done', 'done') // 상태가 화면에 반영되기 전의 짧은 틈에 와도 놓치지 않는다
    expect(titles()).toEqual(['shop · 맡긴 일 2개가 모두 끝났어요'])
  })

  it('맡긴 일이 없으면 답을 알리고, 오류로 멈췄으면 그 까닭을 알린다', () => {
    answer('5만원부터 무료예요')
    expect(shown).toEqual([{ tabId: 'orch', title: 'shop Orchestrator · 끝났어요', body: '5만원부터 무료예요' }])
    sendChat({ type: 'status', status: 'busy' })
    vi.runAllTimers()
    sendChat({ type: 'status', status: 'error', message: '꺼졌어요' })
    expect(shown[1]).toMatchObject({ title: 'shop Orchestrator · 멈췄어요', body: '꺼졌어요' })
  })

  it('답이 오류로 끝나면 미뤄 둔 알림을 버려, 나중에 엉뚱한 때 울리지 않는다', () => {
    runs('running')
    runs('done')
    sendChat({ type: 'turn-end', isError: true, errorText: '한도' })
    sendChat({ type: 'status', status: 'idle' })
    vi.runAllTimers()
    expect(titles()).toEqual(['shop Orchestrator · 멈췄어요'])
    runs('done')
    expect(shown).toHaveLength(1)
  })

  it('창을 보고 있을 때 끝난 일은 알리지 않고, 창을 떠난 뒤에도 뒤늦게 울리지 않는다', () => {
    isFocused = true
    runs('running')
    runs('done')
    answer('끝')
    vi.runAllTimers()
    isFocused = false
    runs('done')
    expect(shown).toEqual([])
  })

  it('일하다가 대화가 꺼져도(터미널로 보기 등) 미뤄 둔 알림이 남지 않는다', () => {
    runs('running')
    runs('done')
    isFocused = true
    sendChat({ type: 'status', status: 'exited' })
    vi.runAllTimers()
    isFocused = false
    runs('done')
    expect(shown).toEqual([])
  })

  it('터미널로 보는 Orchestrator도 멈출 때 한 번만 알린다', () => {
    useChat.setState({ chats: {} })
    fake.sessions.set('orch', session('busy', '다 했어요'))
    runs('running')
    runs('done')
    expect(shown).toEqual([])
    fake.sessions.set('orch', session('quiet', '다 했어요'))
    fake.quiet?.('orch', { attention: 'done', isNew: true })
    expect(titles()).toEqual(['shop · 맡긴 일 1개가 모두 끝났어요'])
  })
})

describe('터미널 탭의 알림', () => {
  it('내 탭은 끝났을 때 정리 글과 함께 알리고, 일꾼 탭이 끝난 것은 조용하다', () => {
    fake.sessions.set('mine', session('quiet', '**시험** 6개 통과'))
    fake.sessions.set('w1', session('quiet', '일꾼 정리'))
    fake.quiet?.('w1', { attention: 'done', isNew: true })
    fake.quiet?.('mine', { attention: 'done', isNew: true })
    fake.quiet?.('mine', { attention: 'done', isNew: false })
    fake.quiet?.('mine', { attention: 'none', isNew: false })
    expect(shown).toEqual([{ tabId: 'mine', title: '탭 mine · 끝났어요', body: '시험 6개 통과' }])
  })

  it('일꾼이 허락을 기다리면 맡긴 일의 이름과 묻는 것을 알린다', () => {
    runs('running')
    fake.sessions.set('w1', session('quiet', null, ['Run this command?', 'npm test -- cart', '1. Yes']))
    fake.quiet?.('w1', { attention: 'approval', isNew: true })
    expect(shown).toEqual([{ tabId: 'w1', title: '일1 · 허락이 필요해요', body: '이 명령을 실행해도 될까요?  npm test -- cart' }])
  })

  it('설정에서 알림을 끄면 아무것도 띄우지 않는다', () => {
    useSettings.setState((state) => ({ settings: { ...state.settings, notifyWhenDone: false } }))
    fake.sessions.set('mine', session('quiet', '끝'))
    fake.quiet?.('mine', { attention: 'done', isNew: true })
    answer('끝')
    expect(shown).toEqual([])
  })
})
