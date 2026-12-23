// agy(Gemini) 지휘자·일꾼: 권한 설정 내용, 띄우는 명령, 모델 배정 (agy는 띄우지 않는다)
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGY_SETTINGS_NAME, agySettings, OTHER_COMMAND, prepareAgySettings } from '../../src/main/orchestration/agySettings'
import { checkAgyProject } from '../../src/main/orchestration/agyProject'
import { hasModelFlag, planAgy, resolveTaskModel, workerModelFlags } from '../../src/main/orchestration/modelPlan'
import { orchestratorGuide } from '../../src/main/orchestration/guideText'
import { resolveTabLaunch, type TabLaunchInput } from '../../src/main/tabLaunch'
import { ROLE_KICKOFF, tabCommand } from '../../src/main/workspace/workspaceModel'
import { isControlCommandLine } from '../../src/shared/controlCommandLine'
import { parseWorkerModel, workerModelLabel } from '../../src/shared/workerModels'
import type { TerminalTab } from '../../src/shared/workspace'

interface Settings {
  agentMode: string
  toolPermission: string
  allowNonWorkspaceAccess: boolean
  trustedWorkspaces?: unknown
  permissions: { allow: string[]; ask: string[]; deny: string[] }
}
const read = (role: 'orchestrator' | 'worker'): Settings => JSON.parse(agySettings(role, ['C:\\Temp'])) as Settings
/** agy(Go)의 (?s)와 \x{HHHH}를 JavaScript 모양으로 바꿔 같은 뜻으로 시험한다 */
const compile = (pattern: string): RegExp =>
  new RegExp(`^(?:${pattern.replace('(?s)', '').replace(/\\x\{([0-9A-F]{4})\}/g, String.raw`\u$1`)})$`, 's')

const CONTROL_LINES = ['mterm status', 'mterm task-add --id T1 --title "한글 제목" --files src/a,src/b', 'mterm wait --since 0 --timeout 25']
const OTHER_LINES = [
  '', 'm', 'mter', 'mterm', 'mtermx status', 'MTERM status', ' mterm status', './mterm status', 'ls', 'git push',
  'mterm status; ls', 'mterm status && ls', 'mterm status | tee a', 'mterm status > a', 'mterm status\nls', 'mterm status\r\nls',
  'mterm $(ls)', 'mterm `ls`', 'mterm status --note "%PATH%"', 'mterm (ls)', 'mterm {ls}'
]

describe('agy 권한 설정', () => {
  it('사용자가 자동 모드를 기본으로 두었어도 묻는 모드로 되돌리고, 폴더를 대신 믿는다고 하지 않는다', () => {
    for (const role of ['orchestrator', 'worker'] as const) {
      expect(read(role)).toMatchObject({ agentMode: '', toolPermission: 'request-review', allowNonWorkspaceAccess: false })
      expect(read(role).trustedWorkspaces).toBeUndefined()
    }
  })

  it('묻지 않는 명령은 mterm 하나뿐이고, 그 밖의 명령은 모두 다시 묻는다', () => {
    const allowed = compile(/^command\(regex:(.*)\)$/s.exec(read('worker').permissions.allow[0])?.[1] ?? '')
    const asked = compile(OTHER_COMMAND)
    for (const line of CONTROL_LINES) expect([line, allowed.test(line), asked.test(line)]).toEqual([line, true, false])
    for (const line of OTHER_LINES) expect([line, allowed.test(line), asked.test(line)]).toEqual([line, false, true])
    for (const line of [...CONTROL_LINES, ...OTHER_LINES]) expect(allowed.test(line)).toBe(isControlCommandLine(line))
  })

  it('Go 정규식이 모르는 \\u 표기를 남기지 않는다', () => {
    expect(read('worker').permissions.allow[0]).toContain(String.raw`\x{AC00}`)
    expect(read('worker').permissions.allow[0]).not.toMatch(/\\u/)
  })

  it('지휘자는 지시문 폴더만 묻지 않고 쓰고, 일꾼은 고칠 때마다 묻는다', () => {
    expect(read('orchestrator').permissions.allow).toHaveLength(2)
    expect(read('orchestrator').permissions.allow[1]).toBe('write_file(.multiterm/runs)')
    expect(read('orchestrator').permissions.ask).toEqual(expect.arrayContaining(['write_file(.git)', 'write_file(.agents)', 'write_file(C:\\Temp)']))
    expect(read('worker').permissions.allow).toHaveLength(1)
    expect(read('worker').permissions.ask).toContain('write_file(*)')
  })

  it('사용자가 전에 허락해 둔 MCP 도구와 브라우저도 다시 묻는다', () => {
    for (const role of ['orchestrator', 'worker'] as const) {
      expect(read(role).permissions.ask).toEqual(expect.arrayContaining(['mcp(*)', 'execute_url(*)']))
    }
  })
})

describe('설정 파일 만들기', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mterm-agy-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('누가 고쳤어도 띄우기 직전에 늘 앱이 정한 내용으로 다시 쓴다', async () => {
    const path = join(dir, AGY_SETTINGS_NAME.worker)
    writeFileSync(path, '{"toolPermission":"always-proceed"}')
    expect(await prepareAgySettings(dir, 'worker')).toEqual({ ok: true, data: path })
    expect(readFileSync(path, 'utf8')).toContain('request-review')
    expect(readFileSync(path, 'utf8')).not.toContain('always-proceed')
  })

  it('지휘자가 임시 폴더에 쓸 때 묻게, 짧은 이름과 실제 이름을 모두 적는다', async () => {
    const made = await prepareAgySettings(dir, 'orchestrator')
    const { permissions } = JSON.parse(readFileSync(made.ok ? made.data : '', 'utf8')) as Settings
    expect(permissions.ask).toEqual(expect.arrayContaining([`write_file(${tmpdir()})`, `write_file(${realpathSync.native(tmpdir())})`]))
  })

  it('만들지 못하면 쉬운 말로 실패를 알린다', async () => {
    const file = join(dir, 'file')
    writeFileSync(file, '')
    expect(await prepareAgySettings(join(file, 'sub'), 'orchestrator')).toMatchObject({ ok: false, error: expect.stringContaining('Gemini(agy)') })
  })
})

describe('프로젝트 확인', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'mterm-agyp-'))
    mkdirSync(join(root, 'home', 'work', 'shop'), { recursive: true })
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const check = () => checkAgyProject(join(root, 'home', 'work', 'shop'), join(root, 'home'))
  const put = (...parts: string[]): void => {
    mkdirSync(join(root, ...parts.slice(0, -1)), { recursive: true })
    writeFileSync(join(root, ...parts), '{}')
  }

  it('보통 프로젝트, .agents에 안내 글이나 기술만 있는 프로젝트는 띄운다', async () => {
    put('home', 'work', 'shop', '.agents', 'skills', 'a.md')
    expect(await check()).toEqual({ ok: true, data: null })
  })

  it('프로젝트나 그 위 폴더에 hook·MCP·플러그인이 있으면 띄우지 않고 어디인지 알린다', async () => {
    put('home', 'work', '.agents', 'mcp_config.json')
    expect(await check()).toMatchObject({ ok: false, error: expect.stringContaining('mcp_config.json') })
    put('home', 'work', 'shop', '.agents', 'hooks.json')
    expect(await check()).toMatchObject({ ok: false, error: expect.stringContaining('hooks.json') })
  })

  it.each(['.agents', '.agent', '_agents', '_agent'])('agy가 읽는 폴더 이름 %s 를 모두 보고, 지휘자가 그곳에 쓸 때도 묻는다', async (folder) => {
    put('home', 'work', 'shop', folder, 'plugins.json')
    expect(await check()).toMatchObject({ ok: false, error: expect.stringContaining(folder) })
    expect(read('orchestrator').permissions.ask).toContain(`write_file(${folder})`)
  })

  it('사용자 홈에 직접 둔 것은 막지 않는다', async () => {
    put('home', '.agents', 'plugins', 'a.json')
    expect(await check()).toEqual({ ok: true, data: null })
  })

  it('지휘 폴더가 다른 폴더로 가는 링크면 띄우지 않는다', async () => {
    const shop = join(root, 'home', 'work', 'shop')
    mkdirSync(join(shop, 'src'))
    mkdirSync(join(shop, '.multiterm'))
    symlinkSync(join(shop, 'src'), join(shop, '.multiterm', 'runs'), 'junction')
    expect(await check()).toMatchObject({ ok: false, error: expect.stringContaining('.multiterm') })
  })

  it('지휘별 폴더 하나만 링크여도 띄우지 않고, 진짜 폴더면 띄운다', async () => {
    const shop = join(root, 'home', 'work', 'shop')
    put('home', 'work', 'shop', '.multiterm', 'runs', 'r-1', 'T1.md')
    expect(await check()).toEqual({ ok: true, data: null })
    mkdirSync(join(shop, 'src'))
    symlinkSync(join(shop, 'src'), join(shop, '.multiterm', 'runs', 'r-2'), 'junction')
    expect(await check()).toMatchObject({ ok: false })
  })
})

const SETTINGS = 'C:\\Users\\a b\\Grizz\\agy.json'
const agyTab = (extra: Partial<TerminalTab> = {}): TerminalTab => ({ id: 't1', projectId: 'p1', title: 'x', kind: 'agy', ...extra })
const launch = (tab: TerminalTab, extra: Partial<TabLaunchInput> = {}) =>
  resolveTabLaunch({
    state: { version: 1, projects: [{ id: 'p1', name: 'shop', path: 'C:\\work\\shop' }], tabs: [tab], activeProjectId: 'p1', activeTabIds: {} },
    tabId: 't1',
    shell: 'powershell',
    worktreesRoot: null,
    fakeAgents: false,
    settingsFile: { ok: true, data: SETTINGS },
    takeHelperLaunch: () => ({ ok: false, error: 'x' }),
    ...extra
  })

describe('agy 탭 띄우기', () => {
  it('지휘자·일꾼은 설정 파일과 첫 말을 붙이고, 지금 폴더의 가짜 명령을 쓰지 않게 한다', () => {
    const boss = launch(agyTab({ role: 'orchestrator', runId: 'r-1' }))
    expect(boss).toEqual({
      ok: true,
      data: {
        cwd: 'C:\\work\\shop',
        command: `agy --no-server --settings '${SETTINGS}' -i '${ROLE_KICKOFF.orchestrator}'`,
        shell: 'powershell',
        stayOpen: true,
        env: { NoDefaultCurrentDirectoryInExePath: '1' }
      }
    })
    const worker = launch(agyTab({ role: 'worker', runId: 'r-1', taskId: 'T1' }), { workerModelOf: () => ({ agent: 'agy', model: null, effort: 'high' }) })
    expect(worker).toMatchObject({
      ok: true,
      data: { command: `agy --no-server --settings '${SETTINGS}' --effort high -i '${ROLE_KICKOFF.worker}'`, stayOpen: false, env: { NoDefaultCurrentDirectoryInExePath: '1' } }
    })
  })

  it('설정 파일이 없으면 지휘자·일꾼을 띄우지 않는다', () => {
    for (const role of ['orchestrator', 'worker'] as const) {
      const tab = agyTab({ role, runId: 'r-1', taskId: 'T1' })
      expect(launch(tab, { settingsFile: null })).toMatchObject({ ok: false, error: expect.stringContaining('Gemini(agy)') })
      expect(launch(tab, { settingsFile: { ok: false, error: '까닭' } })).toEqual({ ok: false, error: '까닭' })
      expect(tabCommand(tab, 'powershell')).toBeUndefined()
      expect(launch(tab, { shell: 'cmd', settingsFile: { ok: true, data: 'C:\\a%b\\x.json' } })).toMatchObject({ ok: false })
    }
  })

  it('보통 탭은 사용자의 설정 그대로 켜고, 하던 대화를 이어 간다', () => {
    expect(launch(agyTab(), { settingsFile: null })).toMatchObject({ ok: true, data: { command: 'agy' } })
    const id = 'f999f90c-f34a-4163-b0fb-babc02ec5ad8'
    expect(launch(agyTab(), { settingsFile: null, agySessionId: id })).toMatchObject({ ok: true, data: { command: `agy --conversation ${id}` } })
  })
})

describe('agy 일꾼 모델 배정', () => {
  const none = { model: '', effort: '' }
  it('모델은 사용자가 고른 것 그대로, 생각하는 깊이만 일의 종류에 맞춘다', async () => {
    const efforts = (['design', 'plan', 'review', 'build', 'visual', 'research'] as const).map((kind) => {
      const plan = planAgy(kind, none)
      return plan.ok ? [plan.data.model, plan.data.effort] : null
    })
    expect(efforts).toEqual([[null, 'high'], [null, 'high'], [null, 'high'], [null, 'medium'], [null, 'medium'], [null, 'low']])
    expect(await resolveTaskModel('agy', { kind: 'review' }, async () => null)).toMatchObject({ ok: true, data: { workerModel: { agent: 'agy', effort: 'high' } } })
  })

  it('직접 준 모델에는 따로 준 깊이만 붙이고, 이름과 깊이의 모양을 검사한다', () => {
    expect(planAgy('design', { model: 'gemini-4-carbon', effort: '' })).toEqual({ ok: true, data: { agent: 'agy', model: 'gemini-4-carbon', effort: null } })
    expect(planAgy('design', { model: 'gemini-4-carbon', effort: 'low' })).toMatchObject({ data: { effort: 'low' } })
    for (const model of ['a b', '--mode', 'x;calc', "x'"]) expect(planAgy('build', { model, effort: '' }).ok).toBe(false)
    expect(planAgy('build', { model: '', effort: 'max' }).ok).toBe(false)
  })

  it('명령 인자와 표시 글', () => {
    expect(workerModelFlags({ agent: 'agy', model: 'gemini-4-carbon', effort: 'low' })).toBe(' --model gemini-4-carbon --effort low')
    expect(workerModelFlags({ agent: 'agy', model: null, effort: null })).toBe('')
    expect(parseWorkerModel({ agent: 'agy', model: '--mode auto', effort: null })).toBeNull()
    expect(workerModelLabel({ agent: 'agy', model: null, effort: 'high' }, 'agy')).toBe('Gemini (agy) 기본 모델 · high')
    expect(workerModelLabel(null, 'agy')).toBe('Gemini (agy)')
    // 없는 모델이어도 agy는 기본 모델로 뜨므로, 일찍 끝난 까닭을 모델로 돌리지 않는다.
    expect(hasModelFlag({ agent: 'agy', model: 'gemini-4-carbon', effort: null })).toBe(false)
  })
})

it('agy 지휘자의 사용법: 그 밖의 명령은 사용자가 매번 확인한다 (Codex처럼 막히지 않는다)', () => {
  expect(orchestratorGuide('r-1', 'agy')).toBe(orchestratorGuide('r-1', 'claude'))
  expect(orchestratorGuide('r-1', 'agy')).toContain('--agent claude|codex|agy')
})
