import { IS_MAC } from '../../src/shared/platform'
import { describe, expect, it } from 'vitest'
import {
  addProject,
  adoptTab,
  closeTab,
  releaseTab,
  createTab,
  findTabLaunch,
  ROLE_KICKOFF,
  tabCommand,
  MAX_TABS_PER_PROJECT,
  parseWorkspace,
  parseWorkspaceReport,
  removeProject,
  renameProject,
  renameTab,
  reorderProjects,
  reorderTabs,
  setActive,
  setAgentSession,
  setChatSession
} from '../../src/main/workspace/workspaceModel'
import { EMPTY_WORKSPACE, type TerminalTab, type WorkspaceState } from '../../src/shared/workspace'

function unwrap<T>(result: { ok: true; data: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(result.error)
  return result.data
}

function withShop(): WorkspaceState {
  return unwrap(addProject(EMPTY_WORKSPACE, { id: 'p1', path: 'C:\\projects\\shop' }))
}

describe('프로젝트', () => {
  it('폴더를 추가하면 폴더 이름이 프로젝트 이름이 되고 바로 선택된다', () => {
    const state = withShop()
    expect(state.projects).toEqual([{ id: 'p1', name: IS_MAC ? 'C:\\projects\\shop' : 'shop', path: 'C:\\projects\\shop' }])
    expect(state.activeProjectId).toBe('p1')
  })

  it.runIf(IS_MAC)('맥 폴더도 이름을 따고, 끝의 / 가 달라도 두 번 추가하지 않는다', () => {
    const state = unwrap(addProject(EMPTY_WORKSPACE, { id: 'p1', path: '/Users/me/내 가게' }))
    expect(state.projects[0].name).toBe('내 가게')
    expect(addProject(state, { id: 'p2', path: '/Users/me/내 가게/' }).ok).toBe(false)
  })

  it('원래 상태는 바꾸지 않는다', () => {
    addProject(EMPTY_WORKSPACE, { id: 'p1', path: 'C:\\a' })
    expect(EMPTY_WORKSPACE.projects).toEqual([])
  })

  it('같은 폴더는 대소문자·끝의 \\ 가 달라도 두 번 추가하지 않는다', () => {
    const result = addProject(withShop(), { id: 'p2', path: 'c:\\Projects\\SHOP\\' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('이미')
  })

  it('이름을 바꿀 수 있고, 빈 이름은 거부한다', () => {
    expect(unwrap(renameProject(withShop(), 'p1', '  쇼핑몰  ')).projects[0].name).toBe('쇼핑몰')
    expect(renameProject(withShop(), 'p1', '   ').ok).toBe(false)
  })

  it('프로젝트를 지우면 그 프로젝트의 탭도 사라지고 다른 프로젝트가 선택된다', () => {
    let state = withShop()
    state = unwrap(addProject(state, { id: 'p2', path: 'C:\\projects\\blog' }))
    state = unwrap(createTab(state, 'p1', 'shell', 't1'))
    state = unwrap(removeProject(state, 'p1'))
    expect(state.projects.map((p) => p.id)).toEqual(['p2'])
    expect(state.tabs).toEqual([])
    expect(state.activeProjectId).toBe('p2')
    expect(state.activeTabIds).toEqual({})
  })

  it('순서를 바꿀 수 있고, 목록이 맞지 않으면 거부한다', () => {
    let state = withShop()
    state = unwrap(addProject(state, { id: 'p2', path: 'C:\\projects\\blog' }))
    expect(unwrap(reorderProjects(state, ['p2', 'p1'])).projects.map((p) => p.id)).toEqual(['p2', 'p1'])
    expect(reorderProjects(state, ['p2']).ok).toBe(false)
  })
})

describe('탭', () => {
  it('종류에 맞는 이름으로 번호를 붙여 만들고 바로 선택한다', () => {
    let state = withShop()
    state = unwrap(createTab(state, 'p1', 'shell', 't1'))
    state = unwrap(createTab(state, 'p1', 'shell', 't2'))
    state = unwrap(createTab(state, 'p1', 'claude', 't3'))
    state = unwrap(createTab(state, 'p1', 'claude', 't4'))
    expect(state.tabs.map((t) => t.title)).toEqual(['터미널 1', '터미널 2', 'Claude', 'Claude 2'])
    expect(state.activeTabIds.p1).toBe('t4')
  })

  it('없는 프로젝트에는 탭을 만들지 않는다', () => {
    expect(createTab(withShop(), 'nope', 'shell', 't1').ok).toBe(false)
  })

  it('보던 탭을 닫으면 옆 탭이 선택된다', () => {
    let state = withShop()
    for (const id of ['t1', 't2', 't3']) state = unwrap(createTab(state, 'p1', 'shell', id))
    state = unwrap(setActive(state, 'p1', 't2'))
    state = unwrap(closeTab(state, 't2'))
    expect(state.activeTabIds.p1).toBe('t3')
    state = unwrap(closeTab(state, 't3'))
    expect(state.activeTabIds.p1).toBe('t1')
    state = unwrap(closeTab(state, 't1'))
    expect(state.activeTabIds).toEqual({})
  })

  it('탭 이름 바꾸기와 순서 바꾸기', () => {
    let state = withShop()
    state = unwrap(createTab(state, 'p1', 'shell', 't1'))
    state = unwrap(createTab(state, 'p1', 'codex', 't2'))
    state = unwrap(renameTab(state, 't1', '서버'))
    state = unwrap(reorderTabs(state, 'p1', ['t2', 't1']))
    expect(state.tabs.map((t) => `${t.id}:${t.title}`)).toEqual(['t2:Codex', 't1:서버'])
  })

  it('직접 이름을 바꾼 탭은 표시를 남겨, 터미널이 정한 이름으로 덮지 않게 한다', () => {
    let state = withShop()
    state = unwrap(createTab(state, 'p1', 'claude', 't1'))
    expect(state.tabs[0].isRenamed).toBeUndefined()
    state = unwrap(renameTab(state, 't1', '내 서버'))
    expect(state.tabs[0]).toMatchObject({ title: '내 서버', isRenamed: true })
  })

  it('직접 바꾼 이름 표시는 저장했다가 다시 읽어도 남는다', () => {
    let state = withShop()
    state = unwrap(createTab(state, 'p1', 'claude', 't1'))
    state = unwrap(createTab(state, 'p1', 'claude', 't2'))
    state = unwrap(renameTab(state, 't1', '내 서버'))
    const reloaded = parseWorkspace(JSON.parse(JSON.stringify(state)))
    expect(reloaded.tabs.map((t) => t.isRenamed)).toEqual([true, undefined])
  })

  it('지휘자에게 맡겼다 돌려받아도 직접 바꾼 이름 표시는 남는다', () => {
    let state = withShop()
    state = unwrap(createTab(state, 'p1', 'claude', 't1'))
    state = unwrap(renameTab(state, 't1', '내 서버'))
    state = unwrap(adoptTab(state, 't1', 'r1', 'T1'))
    state = unwrap(releaseTab(state, 't1'))
    expect(state.tabs[0]).toEqual({ id: 't1', projectId: 'p1', title: '내 서버', kind: 'claude', isRenamed: true })
  })

  it('다른 프로젝트의 탭을 선택하려 하면 거부한다', () => {
    let state = withShop()
    state = unwrap(addProject(state, { id: 'p2', path: 'C:\\projects\\blog' }))
    state = unwrap(createTab(state, 'p1', 'shell', 't1'))
    expect(setActive(state, 'p2', 't1').ok).toBe(false)
  })
})

describe('tabCommand (지휘)', () => {
  const tab = (extra: Partial<TerminalTab>): TerminalTab => ({ id: 't1', projectId: 'p1', title: 'x', kind: 'claude', ...extra })

  it('보통 탭은 그대로, 지휘자 탭은 첫 질문을 셸에 맞는 따옴표로 붙인다', () => {
    expect(tabCommand(tab({}), 'powershell')).toBe('claude')
    expect(tabCommand(tab({ role: 'orchestrator', runId: 'r-1' }), 'powershell')).toBe(`claude --permission-mode manual '${ROLE_KICKOFF.orchestrator}'`)
    expect(tabCommand(tab({ role: 'orchestrator', runId: 'r-1' }), 'cmd')).toBe(`claude --permission-mode manual "${ROLE_KICKOFF.orchestrator}"`)
  })

  it('일꾼은 사용자의 느슨한 설정 대신 항상 허락을 묻는 안전한 설정으로 뜬다', () => {
    expect(tabCommand(tab({ role: 'worker', runId: 'r-1', taskId: 'T1' }), 'powershell')).toBe(
      `claude --allowedTools 'Edit(.multiterm/runs/r-1/T1-result.md)' --permission-mode manual '${ROLE_KICKOFF.worker}'`
    )
    expect(tabCommand(tab({ kind: 'codex', role: 'worker', runId: 'r-1', taskId: 'T1' }), 'gitbash')).toBe(
      `codex --sandbox workspace-write --ask-for-approval on-request '${ROLE_KICKOFF.worker}'`
    )
  })

  describe('Claude 지휘자 탭의 --settings (셸 명령 확인 hook)', () => {
    const BS = String.fromCharCode(0x5c)
    const path = ['C:', 'Users', '홍 길동', "it's", 'Grizz', 'orchestrator-settings.json'].join(BS)
    const boss = tab({ role: 'orchestrator', runId: 'r-1' })

    it('셸마다 경로(공백·한글·작은따옴표)를 알맞게 감싸 붙인다', () => {
      const psPath = path.replace("it's", "it''s")
      expect(tabCommand(boss, 'powershell', path)).toBe(`claude --permission-mode manual --settings '${psPath}' '${ROLE_KICKOFF.orchestrator}'`)
      expect(tabCommand(boss, 'cmd', path)).toBe(`claude --permission-mode manual --settings "${path}" "${ROLE_KICKOFF.orchestrator}"`)
      const bashPath = path.replace("it's", `it'${BS}''s`)
      expect(tabCommand(boss, 'gitbash', path)).toBe(`claude --permission-mode manual --settings '${bashPath}' '${ROLE_KICKOFF.orchestrator}'`)
    })

    it('PowerShell은 굽은 작은따옴표도 두 번 쓴다', () => {
      const curly = String.fromCharCode(0x2019)
      const curlyPath = `C:/a${curly}b/s.json`
      expect(tabCommand(boss, 'powershell', curlyPath)).toBe(`claude --permission-mode manual --settings 'C:/a${curly}${curly}b/s.json' '${ROLE_KICKOFF.orchestrator}'`)
    })

    it('이어 가는 대화에도 붙인다', () => {
      const session = '9a3f8d14-651e-404f-8451-11b403fa898f'
      expect(tabCommand({ ...boss, chatSessionId: session }, 'powershell', 'C:/s.json')).toBe(
        `claude --permission-mode manual --settings 'C:/s.json' --resume ${session} '${ROLE_KICKOFF.orchestrator}'`
      )
    })

    it('Codex 지휘자·보통 탭에는 붙이지 않는다', () => {
      expect(tabCommand(tab({ kind: 'codex', role: 'orchestrator', runId: 'r-1' }), 'powershell', path)).not.toContain('--settings')
      expect(tabCommand(tab({}), 'powershell', path)).toBe('claude')
    })

    it('이 셸에서 안전하게 감쌀 수 없는 경로면 띄우지 않는다 (cmd의 % !, 줄바꿈)', () => {
      let state = withShop()
      state = { ...state, tabs: [{ ...boss, projectId: state.projects[0].id }] }
      expect(findTabLaunch(state, 't1', 'cmd', 'C:/100%/s.json')).toMatchObject({ ok: false })
      expect(findTabLaunch(state, 't1', 'cmd', 'C:/hi!/s.json')).toMatchObject({ ok: false })
      expect(findTabLaunch(state, 't1', 'powershell', `C:/a${String.fromCharCode(10)}b/s.json`)).toMatchObject({ ok: false })
      expect(findTabLaunch(state, 't1', 'powershell', 'C:/100%/s.json')).toMatchObject({ ok: true })
    })
  })

  it('지휘자는 사용자의 기본 권한 모드와 상관없이 묻는 모드로: Claude는 manual, Codex는 일꾼과 같은 안전 설정', () => {
    expect(tabCommand(tab({ role: 'orchestrator', runId: 'r-1' }), 'gitbash')).toMatch(/^claude --permission-mode manual '/)
    expect(tabCommand(tab({ kind: 'codex', role: 'orchestrator', runId: 'r-1' }), 'powershell')).toBe(
      `codex --sandbox workspace-write --ask-for-approval on-request '${ROLE_KICKOFF.orchestrator}'`
    )
  })

  it('첫 질문에는 따옴표·특수 문자가 없다 (셸이 다르게 해석하지 않게)', () => {
    for (const text of Object.values(ROLE_KICKOFF)) expect(text).toMatch(/^[A-Za-z .]+$/)
  })
})

describe('findTabLaunch', () => {
  it('탭 번호로 실행할 폴더와 명령을 찾는다', () => {
    let state = withShop()
    state = unwrap(createTab(state, 'p1', 'claude', 't1'))
    expect(findTabLaunch(state, 't1')).toEqual({ ok: true, data: { cwd: 'C:\\projects\\shop', command: 'claude' } })
  })

  it('일반 셸 탭은 명령 없이 실행한다', () => {
    const state = unwrap(createTab(withShop(), 'p1', 'shell', 't1'))
    expect(findTabLaunch(state, 't1')).toEqual({ ok: true, data: { cwd: 'C:\\projects\\shop', command: undefined } })
  })

  it('없는 탭이면 오류', () => {
    expect(findTabLaunch(withShop(), 'nope').ok).toBe(false)
  })
})

describe('parseWorkspace (저장 파일 읽기)', () => {
  it('올바른 내용은 그대로 읽는다', () => {
    let state = withShop()
    state = unwrap(createTab(state, 'p1', 'codex', 't1'))
    expect(parseWorkspace(JSON.parse(JSON.stringify(state)))).toEqual(state)
  })

  it('망가진 항목은 버리고 나머지는 살린다', () => {
    const raw = {
      version: 1,
      projects: [{ id: 'p1', name: 'shop', path: 'C:\\shop' }, { id: 5 }, null],
      tabs: [
        { id: 't1', projectId: 'p1', title: '터미널 1', kind: 'shell' },
        { id: 't2', projectId: 'ghost', title: '고아', kind: 'shell' },
        { id: 't3', projectId: 'p1', title: '이상함', kind: 'rm -rf' }
      ],
      activeProjectId: 'ghost',
      activeTabIds: { p1: 't2' }
    }
    const state = parseWorkspace(raw)
    expect(state.projects.map((p) => p.id)).toEqual(['p1'])
    expect(state.tabs.map((t) => t.id)).toEqual(['t1'])
    expect(state.activeProjectId).toBe('p1')
    expect(state.activeTabIds).toEqual({ p1: 't1' })
  })

  it('아예 이상한 값이면 빈 작업 공간', () => {
    expect(parseWorkspace('망가진 파일')).toEqual(EMPTY_WORKSPACE)
    expect(parseWorkspace(null)).toEqual(EMPTY_WORKSPACE)
  })

  it('겹치는 번호는 하나만 남긴다', () => {
    const raw = {
      version: 1,
      projects: [
        { id: 'p1', name: 'a', path: 'C:\\a' },
        { id: 'p1', name: 'b', path: 'C:\\b' }
      ],
      tabs: [],
      activeProjectId: 'p1',
      activeTabIds: {}
    }
    expect(parseWorkspace(raw).projects.map((p) => p.name)).toEqual(['a'])
  })

  it('형식이 틀린 번호는 새로 발급하고, 그 프로젝트의 탭도 따라간다', () => {
    const raw = {
      version: 1,
      projects: [{ id: 'bad id!', name: 'a', path: 'C:\\a' }],
      tabs: [{ id: 'also bad', projectId: 'bad id!', title: '터미널 1', kind: 'shell' }],
      activeProjectId: 'bad id!',
      activeTabIds: { 'bad id!': 'also bad' }
    }
    const state = parseWorkspace(raw)
    expect(state.projects[0].id).toMatch(/^p-[0-9a-f-]{36}$/)
    expect(state.tabs[0].id).toMatch(/^t-[0-9a-f-]{36}$/)
    expect(state.tabs[0].projectId).toBe(state.projects[0].id)
    expect(state.activeProjectId).toBe(state.projects[0].id)
    expect(state.activeTabIds[state.projects[0].id]).toBe(state.tabs[0].id)
  })
})

describe('parseWorkspaceReport (덮어쓰기 전 백업이 필요한지)', () => {
  it('그대로 읽혔으면 손실 없음', () => {
    const state = unwrap(createTab(withShop(), 'p1', 'shell', 't1'))
    expect(parseWorkspaceReport(JSON.parse(JSON.stringify(state))).isLossy).toBe(false)
  })

  it('버린 항목이 있거나 다른 버전 파일이면 손실 있음', () => {
    expect(parseWorkspaceReport({ version: 1, projects: [{ id: 5 }], tabs: [] }).isLossy).toBe(true)
    expect(parseWorkspaceReport({ version: 2, projects: [], tabs: [] }).isLossy).toBe(true)
    expect(parseWorkspaceReport([]).isLossy).toBe(true)
  })
})

describe('탭 개수 제한', () => {
  it('한 프로젝트에 탭을 너무 많이 만들 수 없다', () => {
    let state = withShop()
    for (let i = 0; i < MAX_TABS_PER_PROJECT; i++) state = unwrap(createTab(state, 'p1', 'shell', `t${i}`))
    const result = createTab(state, 'p1', 'shell', 'one-more')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain(String(MAX_TABS_PER_PROJECT))
  })
})

describe('지휘 채팅의 대화 번호', () => {
  const SESSION = '9a3f8d14-651e-404f-8451-11b403fa898f'
  const state: WorkspaceState = {
    version: 1,
    projects: [{ id: 'p1', name: 'shop', path: 'C:\\shop' }],
    tabs: [
      { id: 't-orch', projectId: 'p1', title: '지휘', kind: 'claude', role: 'orchestrator', runId: 'r-0000abcd' },
      { id: 't-plain', projectId: 'p1', title: 'Claude', kind: 'claude' }
    ],
    activeProjectId: 'p1',
    activeTabIds: { p1: 't-orch' }
  }

  it('지휘 탭에만, 형식이 맞는 번호만 기억하고 지울 수 있다', () => {
    const saved = unwrap(setChatSession(state, 't-orch', SESSION))
    expect(saved.tabs[0].chatSessionId).toBe(SESSION)
    expect(setChatSession(state, 't-plain', SESSION).ok).toBe(false)
    expect(setChatSession(state, 't-orch', 'not-a-uuid').ok).toBe(false)
    expect(unwrap(setChatSession(saved, 't-orch', null)).tabs[0]).not.toHaveProperty('chatSessionId')
    // 같은 번호면 상태를 새로 만들지 않는다. (저장을 덜 하게)
    expect(unwrap(setChatSession(saved, 't-orch', SESSION))).toBe(saved)
  })

  it('저장 파일에서 지휘 탭의 번호만 살린다', () => {
    const raw = {
      ...state,
      tabs: [
        { ...state.tabs[0], chatSessionId: SESSION },
        { ...state.tabs[1], role: 'worker', runId: 'r-0000abcd', chatSessionId: SESSION },
        { id: 't3', projectId: 'p1', title: 'x', kind: 'claude', role: 'orchestrator', runId: 'r-1', chatSessionId: '../evil' }
      ]
    }
    const parsed = parseWorkspace(raw)
    expect(parsed.tabs[0].chatSessionId).toBe(SESSION)
    expect(parsed.tabs[1].chatSessionId).toBeUndefined()
    expect(parsed.tabs[2].chatSessionId).toBeUndefined()
  })

  it('채팅으로 시작한 지휘자를 터미널로 보면 같은 대화를 이어 간다', () => {
    const tab: TerminalTab = { ...state.tabs[0], chatSessionId: SESSION }
    expect(tabCommand(tab, 'powershell')).toBe(`claude --permission-mode manual --resume ${SESSION} '${ROLE_KICKOFF.orchestrator}'`)
    expect(tabCommand({ ...tab, kind: 'codex' }, 'powershell')).not.toContain('--resume')
  })
})

describe('보통 AI 탭의 대화 이어 가기', () => {
  const SESSION = '0b9f5a52-7d0c-4c4e-9a51-3f6c1c0f7a11'
  const plain = (extra: Partial<TerminalTab> = {}): WorkspaceState => ({
    version: 1,
    projects: [{ id: 'p1', name: 'shop', path: 'C:\\shop' }],
    tabs: [{ id: 't1', projectId: 'p1', title: 'Claude', kind: 'claude', ...extra }],
    activeProjectId: 'p1',
    activeTabIds: { p1: 't1' }
  })

  it('보통 AI 탭에만, 형식이 맞는 번호만 기억한다', () => {
    const state = plain()
    expect(unwrap(setAgentSession(state, 't1', SESSION)).tabs[0].agentSessionId).toBe(SESSION)
    expect(state.tabs[0]).not.toHaveProperty('agentSessionId')
    expect(setAgentSession(state, 't1', '../evil').ok).toBe(false)
    expect(setAgentSession(state, 'none', SESSION).ok).toBe(false)
    expect(setAgentSession(plain({ kind: 'shell' }), 't1', SESSION).ok).toBe(false)
    expect(setAgentSession(plain({ role: 'worker', runId: 'r-1' }), 't1', SESSION).ok).toBe(false)
  })

  it('저장 파일에서 보통 AI 탭의 올바른 번호만 살린다', () => {
    const read = (extra: object): string | undefined =>
      parseWorkspace({ ...plain(), tabs: [{ ...plain().tabs[0], agentSessionId: SESSION, ...extra }] }).tabs[0].agentSessionId
    expect(read({})).toBe(SESSION)
    expect(read({ agentSessionId: 'x; del *' })).toBeUndefined()
    expect(read({ kind: 'codex' })).toBe(SESSION)
    expect(read({ kind: 'shell' })).toBeUndefined()
    expect(read({ role: 'worker', runId: 'r-1' })).toBeUndefined()
    // 잠시 맡겼던 탭은 보통 탭으로 돌아오므로 대화도 그대로 이어 간다.
    expect(read({ role: 'worker', runId: 'r-1', isAdopted: true })).toBe(SESSION)
  })

  it('지휘자에게 맡겼다가 돌려받아도 대화 번호를 잃지 않는다', () => {
    const adopted = unwrap(adoptTab(plain({ agentSessionId: SESSION }), 't1', 'r-1', 'T1'))
    expect(unwrap(releaseTab(adopted, 't1')).tabs[0].agentSessionId).toBe(SESSION)
  })
})
