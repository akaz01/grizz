import { describe, expect, it } from 'vitest'
import type { TerminalTab, WorkspaceState } from '../../src/shared/workspace'
import { centerTabOf, chatTabOf, navigableStripTabs, orchestratorEntryOf, sidebarOnProjectCount, stripTabs } from '../../src/renderer/src/state/layout'
import { gridTabs } from '../../src/renderer/src/state/gridLayout'
import { inProject, permissionText } from '../../src/renderer/src/state/permissionText'

const tab = (id: string, extra: Partial<TerminalTab> = {}): TerminalTab => ({ id, projectId: 'p1', title: id, kind: 'shell', ...extra })
const orch = tab('orch', { kind: 'claude', role: 'orchestrator', runId: 'r-1' })
const worker = tab('w1', { kind: 'claude', role: 'worker', runId: 'r-1', taskId: 'T1' })
const tabs = [tab('a'), orch, tab('b', { kind: 'claude' }), worker]

function workspace(activeTabId: string): WorkspaceState {
  return { version: 1, projects: [{ id: 'p1', name: 'shop', path: 'C:\\shop' }], tabs, activeProjectId: 'p1', activeTabIds: { p1: activeTabId } }
}

describe('화면 배치 규칙', () => {
  it('탭 막대에는 지휘 채팅이 없고, 일꾼은 보고 있을 때만 있다', () => {
    expect(stripTabs(tabs, {}, 'a').map((item) => item.id)).toEqual(['a', 'b'])
    expect(stripTabs(tabs, {}, 'w1').map((item) => item.id)).toEqual(['a', 'b', 'w1'])
    // 지휘자를 터미널로 보면 보통 탭처럼 탭 막대에 있다.
    expect(stripTabs(tabs, { orch: 'terminal' }, 'a').map((item) => item.id)).toEqual(['a', 'orch', 'b'])
  })

  it('Orchestrator가 연 보조 터미널은 일꾼과 달리 늘 탭 막대에 보인다', () => {
    const helper = tab('x1', { role: 'helper', runId: 'r-1', title: 'X1 dev' })
    expect(stripTabs([...tabs, helper], {}, 'a').map((item) => item.id)).toEqual(['a', 'b', 'x1'])
    expect(chatTabOf({ ...workspace('x1'), tabs: [helper] }, 'p1', {})).toBeNull()
    expect(centerTabOf({ ...workspace('x1'), tabs: [helper] }, {})?.id).toBe('x1')
  })

  it('지휘 채팅은 지휘석에, 가운데는 지휘 채팅이 아닌 탭', () => {
    expect(chatTabOf(workspace('a'), 'p1', {})?.id).toBe('orch')
    expect(chatTabOf(workspace('a'), 'p1', { orch: 'terminal' })).toBeNull()
    expect(centerTabOf(workspace('b'), {})?.id).toBe('b')
    // 지휘 채팅을 고른 상태(새로 열었을 때)면 가운데는 탭 막대의 첫 탭
    expect(centerTabOf(workspace('orch'), {})?.id).toBe('a')
  })

  it('Orchestrator 단추: 채팅 지휘자면 지휘석, 터미널로 보는 지휘자면 그 탭, 없으면 새로 시작', () => {
    expect(orchestratorEntryOf(workspace('a'), 'p1', {})).toEqual({ kind: 'panel', tab: orch })
    expect(orchestratorEntryOf(workspace('a'), 'p1', { orch: 'terminal' })).toEqual({ kind: 'tab', tab: orch })
    const codexOrch = tab('cx', { kind: 'codex', role: 'orchestrator', runId: 'r-2' })
    expect(orchestratorEntryOf({ ...workspace('a'), tabs: [tab('a'), codexOrch] }, 'p1', {})).toEqual({ kind: 'tab', tab: codexOrch })
    expect(orchestratorEntryOf({ ...workspace('a'), tabs: [tab('a'), worker] }, 'p1', {})).toEqual({ kind: 'start' })
    // 다른 프로젝트의 지휘자는 이 프로젝트의 것이 아니다.
    expect(orchestratorEntryOf(workspace('a'), 'p2', {})).toEqual({ kind: 'start' })
  })

  it('왼쪽 패널: 프로젝트가 없으면 접고, 처음 생기면 펴고, 그 밖엔 사용자가 둔 대로', () => {
    expect(sidebarOnProjectCount(null, 0)).toBe('close') // 처음 켰는데 프로젝트 없음
    expect(sidebarOnProjectCount(0, 1)).toBe('open') // 첫 폴더를 추가함
    expect(sidebarOnProjectCount(2, 0)).toBe('close') // 마지막 프로젝트를 지움
    expect(sidebarOnProjectCount(null, 3)).toBeNull() // 프로젝트가 있는 채로 켬: 지난번 상태 그대로
    expect(sidebarOnProjectCount(1, 2)).toBeNull()
    expect(sidebarOnProjectCount(0, 0)).toBeNull()
    expect(sidebarOnProjectCount(null, null)).toBeNull() // 아직 불러오는 중
  })

  it('단축키는 탭 막대에 보이는 순서대로 오가고, 격자에는 지휘 채팅이 없다', () => {
    expect(navigableStripTabs(workspace('b'), {}).map((item) => item.id)).toEqual(['a', 'b'])
    expect(gridTabs(workspace('a'), 'project', {}).map((item) => item.id)).toEqual(['a', 'b', 'w1'])
  })
})

describe('허락 요청을 쉬운 말로', () => {
  it('무엇을 해도 되는지 한 문장과 위험 정도', () => {
    expect(inProject('C:\\shop\\src\\a.ts', 'C:\\shop')).toBe('src/a.ts')
    expect(inProject('C:\\shop2\\a.ts', 'C:\\shop')).toBe('C:\\shop2\\a.ts')
    expect(inProject('npm test', 'C:\\shop')).toBe('npm test')
    expect(permissionText('Read', 'payment.ts')).toMatchObject({ question: 'payment.ts 파일을 읽어도 될까요?', risk: 'read', showsSummary: false })
    expect(permissionText('Edit', 'login.tsx')).toMatchObject({ question: 'login.tsx 파일을 고쳐도 될까요?', riskLabel: '파일을 바꿔요' })
    expect(permissionText('PowerShell', 'npm test')).toMatchObject({ question: '이 명령을 실행해도 될까요?', risk: 'run', showsSummary: true })
    expect(permissionText('Mystery', 'x')).toMatchObject({ risk: 'other', showsSummary: true })
  })
})
