// 탭의 셸을 어떻게 띄울지: 보조 터미널은 승인본에서만 폴더·명령·셸을 가져오고, 승인본이 없으면 거절한다.
import { join, win32 } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Result, ShellKind } from '../../src/shared/ipc'
import type { TerminalTab, WorkspaceState } from '../../src/shared/workspace'
import { resolveTabLaunch, type TabLaunchInput } from '../../src/main/tabLaunch'
import { ROLE_KICKOFF } from '../../src/main/workspace/workspaceModel'

const PROJECT = 'C:/work/shop'
const tab = (id: string, extra: Partial<TerminalTab> = {}): TerminalTab => ({ id, projectId: 'p1', title: id, kind: 'shell', ...extra })

function input(tabs: TerminalTab[], overrides: Partial<TabLaunchInput> = {}): TabLaunchInput {
  const state: WorkspaceState = { version: 1, projects: [{ id: 'p1', name: 'shop', path: PROJECT }], tabs, activeProjectId: 'p1', activeTabIds: {} }
  return {
    state,
    tabId: tabs[0].id,
    shell: 'powershell',
    worktreesRoot: null,
    fakeAgents: false,
    settingsFile: null,
    takeHelperLaunch: () => ({ ok: false, error: '확인받은 명령이 없어요.' }),
    ...overrides
  }
}

describe('resolveTabLaunch', () => {
  it('보통 Claude 탭은 처음에는 정한 번호로 시작하고, 나눈 대화가 있으면 이어 간다', () => {
    const id = '0b9f5a52-7d0c-4c4e-9a51-3f6c1c0f7a11'
    const command = (tabs: TerminalTab[], isTalked: boolean): string | undefined => {
      const launched = resolveTabLaunch(input(tabs, { claudeSession: { id, isTalked } }))
      return launched.ok ? launched.data.command : launched.error
    }
    expect(command([tab('a', { kind: 'claude' })], false)).toBe(`claude --session-id ${id}`)
    expect(command([tab('a', { kind: 'claude' })], true)).toBe(`claude --resume ${id}`)
    // 다른 종류의 탭과 지휘 탭·일꾼 탭에는 붙이지 않는다.
    expect(command([tab('a', { kind: 'codex' })], true)).toBe('codex')
    expect(command([tab('a')], true)).toBeUndefined()
    expect(command([tab('w', { kind: 'claude', role: 'worker', runId: 'r-1', taskId: 'T1' })], true)).not.toContain(id)
  })

  it('보통 Codex 탭은 찾은 대화를 이어 가고, 없으면 새로 시작한다', () => {
    const id = '01a29b36-ec46-7af1-867c-792a2362908f'
    const command = (tabs: TerminalTab[], codexSessionId: string | null): string | undefined => {
      const launched = resolveTabLaunch(input(tabs, { codexSessionId }))
      return launched.ok ? launched.data.command : launched.error
    }
    expect(command([tab('a', { kind: 'codex' })], id)).toBe(`codex resume ${id}`)
    expect(command([tab('a', { kind: 'codex' })], null)).toBe('codex')
    expect(command([tab('w', { kind: 'codex', role: 'worker', runId: 'r-1', taskId: 'T1' })], id)).not.toContain(id)
  })

  it('보조 터미널은 승인본의 폴더·명령·셸로, 명령이 끝나면 셸도 끝나게 띄운다 (저장된 탭 정보는 쓰지 않는다)', () => {
    const take = vi.fn<(tabId: string) => Result<{ cwd: string; command: string; shell: ShellKind }>>(() => ({
      ok: true,
      data: { cwd: 'C:/work/shop/web', command: 'npm run dev', shell: 'cmd' }
    }))
    const helper = tab('x1', { role: 'helper', runId: 'r-1', workdir: 'C:/elsewhere' })
    expect(resolveTabLaunch(input([helper], { takeHelperLaunch: take, shell: 'powershell' }))).toEqual({
      ok: true,
      data: { cwd: 'C:/work/shop/web', command: 'npm run dev', shell: 'cmd', stayOpen: false }
    })
    expect(take).toHaveBeenCalledWith('x1')
  })

  it('승인본이 없으면(다시 시작·새로 고침) 거절하고, 시험용 가짜 에이전트 모드여도 빈 셸로 바꾸지 않는다', () => {
    const helper = tab('x1', { role: 'helper', runId: 'r-1' })
    expect(resolveTabLaunch(input([helper], { fakeAgents: true }))).toEqual({ ok: false, error: '확인받은 명령이 없어요.' })
  })

  it('보통 탭·일꾼 탭은 지금처럼 띄우고 승인본을 꺼내지 않는다', () => {
    const take = vi.fn<TabLaunchInput['takeHelperLaunch']>()
    expect(resolveTabLaunch(input([tab('a')], { takeHelperLaunch: take }))).toEqual({
      ok: true,
      data: { cwd: PROJECT, command: undefined, shell: 'powershell', stayOpen: true }
    })
    const worker = tab('w', { kind: 'claude', role: 'worker', runId: 'r-1', taskId: 'T1' })
    const launched = resolveTabLaunch(input([worker], { takeHelperLaunch: take }))
    expect(launched.ok && launched.data.stayOpen).toBe(false)
    expect(take).not.toHaveBeenCalled()
  })

  it('일꾼 탭은 지휘 담당이 확인한 모델 배정을 붙여 띄우고, 맡긴 탭·다른 탭에는 묻지도 않는다 (지휘 계획 5단계)', () => {
    const workerModelOf = vi.fn<NonNullable<TabLaunchInput['workerModelOf']>>(() => ({ agent: 'codex', model: 'gpt-6-luna', effort: 'low' }))
    const worker = tab('w', { kind: 'codex', role: 'worker', runId: 'r-1', taskId: 'T1' })
    const launched = resolveTabLaunch(input([worker], { workerModelOf }))
    expect(launched.ok && launched.data.command).toBe(
      `codex --sandbox workspace-write --ask-for-approval on-request -m gpt-6-luna -c model_reasoning_effort=low '${ROLE_KICKOFF.worker}'`
    )
    expect(workerModelOf).toHaveBeenCalledWith(worker)
    workerModelOf.mockClear()
    resolveTabLaunch(input([tab('a', { kind: 'codex', role: 'worker', runId: 'r-1', taskId: 'T1', isAdopted: true })], { workerModelOf }))
    resolveTabLaunch(input([tab('o', { kind: 'codex', role: 'orchestrator', runId: 'r-1' })], { workerModelOf }))
    expect(workerModelOf).not.toHaveBeenCalled()
  })

  it('Claude 지휘자 탭은 hook 설정 파일을 붙여 띄우고, 파일이 없으면 띄우지 않는다', () => {
    const boss = tab('o', { kind: 'claude', role: 'orchestrator', runId: 'r-1' })
    const settings = { ok: true as const, data: 'C:/data/orchestrator-settings.json' }
    const launched = resolveTabLaunch(input([boss], { settingsFile: settings }))
    expect(launched.ok && launched.data.command).toBe(
      `claude --permission-mode manual --settings 'C:/data/orchestrator-settings.json' '${ROLE_KICKOFF.orchestrator}'`
    )
    expect(resolveTabLaunch(input([boss]))).toMatchObject({ ok: false, error: expect.stringContaining('채팅으로 보기') })
    // hook 자체 확인이 실패했으면 그 쉬운 말 오류를 그대로 보인다.
    const broken = { ok: false as const, error: 'PowerShell이 제대로 돌지 않아요' }
    expect(resolveTabLaunch(input([boss], { settingsFile: broken }))).toEqual(broken)
    // 자동 테스트의 가짜 에이전트 모드는 빈 셸이라 설정 파일이 필요 없다.
    expect(resolveTabLaunch(input([boss], { fakeAgents: true }))).toMatchObject({ ok: true, data: { command: undefined } })
  })

  it('Codex 지휘자 탭은 hook과 hook 신뢰 옵션을 붙여 띄우고, hook이 믿을 프로젝트 폴더·cmd 현재 폴더 검색 끄기·rg 설정 비우기를 환경에 넣는다', () => {
    const codexBoss = tab('o', { kind: 'codex', role: 'orchestrator', runId: 'r-1' })
    const hookPath = win32.join('C:/Users/me/AppData/Roaming/Grizz/bin', 'grizz-codex-hook.cmd')
    const launched = resolveTabLaunch(input([codexBoss], { codexOrchestrator: { ok: true, data: { hookCommand: hookPath, root: 'C:/work/shop' } } }))
    const hooks = `hooks.PreToolUse=[{matcher=''.*'',hooks=[{type=''command'',command=''${hookPath}'',timeout=60}]}]`
    expect(launched).toEqual({
      ok: true,
      data: {
        cwd: PROJECT,
        command: `codex --sandbox workspace-write --ask-for-approval on-request --dangerously-bypass-hook-trust -c '${hooks}' '${ROLE_KICKOFF.orchestrator}'`,
        shell: 'powershell',
        stayOpen: true,
        env: { NoDefaultCurrentDirectoryInExePath: '1', GRIZZ_CODEX_ROOT: 'C:/work/shop', RIPGREP_CONFIG_PATH: '' }
      }
    })
  })

  it('Codex 지휘자 탭은 hook 준비가 없거나 실패(.codex 설정 등)하면 띄우지 않고 그 이유를 보인다 (가짜 에이전트 모드만 빈 셸)', () => {
    const codexBoss = tab('o', { kind: 'codex', role: 'orchestrator', runId: 'r-1' })
    expect(resolveTabLaunch(input([codexBoss]))).toMatchObject({ ok: false, error: expect.stringContaining('Claude로 바꿔') })
    const refused = { ok: false as const, error: '이 프로젝트에는 Codex 설정(.codex)이 있어서' }
    expect(resolveTabLaunch(input([codexBoss], { codexOrchestrator: refused }))).toEqual(refused)
    expect(resolveTabLaunch(input([codexBoss], { fakeAgents: true }))).toMatchObject({ ok: true, data: { command: undefined } })
    // 사용자가 맡긴 Codex 탭이나 Codex 일꾼은 hook과 상관없다.
    const worker = tab('w', { kind: 'codex', role: 'worker', runId: 'r-1', taskId: 'T1' })
    expect(resolveTabLaunch(input([worker]))).toMatchObject({ ok: true })
    const launched = resolveTabLaunch(input([worker], { codexOrchestrator: { ok: true, data: { hookCommand: 'C:/h.cmd', root: 'C:/work/shop' } } }))
    expect(launched.ok && launched.data.command).not.toContain('hooks.PreToolUse')
  })

  it('격리 일꾼의 시작 폴더는 별도 작업 폴더 안이어야 한다 (Windows 경로)', () => {
    const root = join('C:', 'data', 'worktrees')
    const inside = tab('w', { kind: 'claude', role: 'worker', runId: 'r-1', taskId: 'T1', workdir: join(root, 'r-1', 'T1') })
    const launched = resolveTabLaunch(input([inside], { worktreesRoot: root }))
    expect(launched.ok && launched.data.cwd).toBe(join(root, 'r-1', 'T1'))
    const outside = tab('w', { kind: 'claude', role: 'worker', runId: 'r-1', taskId: 'T1', workdir: join(root, '..', 'other') })
    expect(resolveTabLaunch(input([outside], { worktreesRoot: root }))).toMatchObject({ ok: false })
    expect(resolveTabLaunch(input([{ ...inside, workdir: root }], { worktreesRoot: root }))).toMatchObject({ ok: false })
  })
})
