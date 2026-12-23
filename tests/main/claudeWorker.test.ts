// Claude 일꾼: 맡은 일 읽기(mterm)와 자기 보고 파일만 묻지 않고, 나머지는 평소처럼 사용자에게 묻는다. (Claude는 띄우지 않는다)
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import {
  hookArgs,
  hookScript,
  hookSettings,
  OrchestratorHook,
  selfTestHook,
  windowsPowerShellPath,
  WORKER_HOOK_SETTINGS_NAME
} from '../../src/main/orchestration/orchestratorHook'
import { workerResultFile } from '../../src/main/orchestration/workerReport'
import { resolveTabLaunch } from '../../src/main/tabLaunch'
import { ROLE_KICKOFF, tabCommand } from '../../src/main/workspace/workspaceModel'
import type { TerminalTab, WorkspaceState } from '../../src/shared/workspace'

const POWERSHELL = windowsPowerShellPath(process.env.SystemRoot)
const KICK = ROLE_KICKOFF.worker

const workerTab = (extra: Partial<TerminalTab> = {}): TerminalTab => ({
  id: 't-1',
  projectId: 'p1',
  kind: 'claude',
  title: 'T1 x',
  role: 'worker',
  runId: 'r-4f14adb0',
  taskId: 'T1',
  ...extra
})

describe('일꾼의 보고 파일 자리', () => {
  it('보통은 지휘 폴더의 자기 파일, 따로 떼어 낸 작업 폴더에서는 그 안의 파일', () => {
    expect(workerResultFile(workerTab())).toBe('.multiterm/runs/r-4f14adb0/T1-result.md')
    expect(workerResultFile(workerTab({ workdir: 'C:\\trees\\T1' }))).toBe('.multiterm/result.md')
  })

  it('번호가 이상하거나 없으면 자리도 없다 (다른 파일까지 허락하지 않게)', () => {
    for (const extra of [{ runId: '..' }, { runId: 'r-1/../../src' }, { runId: '*' }, { taskId: '**' }, { taskId: 'T1) Bash(*' }, { taskId: undefined }]) {
      expect(workerResultFile(workerTab(extra))).toBeNull()
    }
  })
})

describe('Claude 일꾼을 띄우는 명령', () => {
  it('자기 보고 파일 하나만 미리 허락하고, 다른 인자가 뒤따라 첫 지시를 삼키지 않는다', () => {
    expect(tabCommand(workerTab(), 'powershell', 'C:\\data\\w.json')).toBe(
      `claude --allowedTools 'Edit(.multiterm/runs/r-4f14adb0/T1-result.md)' --permission-mode manual --settings 'C:\\data\\w.json' '${KICK}'`
    )
    expect(tabCommand(workerTab({ workdir: 'C:\\trees\\T1' }), 'cmd', 'C:\\data\\w.json')).toBe(
      `claude --allowedTools "Edit(.multiterm/result.md)" --permission-mode manual --settings "C:\\data\\w.json" "${KICK}"`
    )
  })

  it('맡긴 탭과 다른 AI 일꾼에는 붙이지 않는다', () => {
    expect(tabCommand(workerTab({ isAdopted: true }), 'powershell', 'C:\\w.json')).toBe('claude')
    expect(tabCommand(workerTab({ kind: 'codex' }), 'powershell', 'C:\\w.json')).not.toMatch(/allowedTools|settings/)
  })

  it('확인 장치를 준비하지 못해도 띄운다 (전처럼 묻기만 더 한다)', () => {
    const state: WorkspaceState = {
      version: 1,
      projects: [{ id: 'p1', name: 'shop', path: 'C:\\shop' }],
      tabs: [workerTab()],
      activeProjectId: 'p1',
      activeTabIds: {}
    }
    const launched = resolveTabLaunch({
      state,
      tabId: 't-1',
      shell: 'powershell',
      worktreesRoot: null,
      fakeAgents: false,
      settingsFile: { ok: false, error: 'x' },
      takeHelperLaunch: () => ({ ok: false, error: 'x' })
    })
    expect(launched).toMatchObject({ ok: true, data: { stayOpen: false } })
    expect(launched.ok && launched.data.command).not.toContain('--settings')
  })
})

describe('Claude 일꾼의 명령 확인 장치', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mterm-worker-hook-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('mterm 명령일 때만 돌게 걸어 둔다 (다른 명령마다 프로그램을 띄우지 않게)', () => {
    const [entry] = (JSON.parse(hookSettings(POWERSHELL, 'worker')) as { hooks: { PreToolUse: { matcher: string; hooks: { if: string }[] }[] } }).hooks.PreToolUse
    expect(entry.matcher).toBe('PowerShell|Bash')
    expect(entry.hooks.map((hook) => hook.if)).toEqual(['PowerShell(mterm *)', 'Bash(mterm *)'])
  })

  it('지휘자 것과 다른 파일에 쓰고, 자체 확인도 따로 한다', async () => {
    const selfTest = vi.fn(async () => true)
    const hook = new OrchestratorHook({ dir, powershellPath: POWERSHELL, selfTest })
    const path = join(dir, WORKER_HOOK_SETTINGS_NAME)
    expect(await hook.prepare('worker')).toEqual({ ok: true, data: path })
    expect(readFileSync(path, 'utf8')).toBe(hookSettings(POWERSHELL, 'worker'))
    await hook.prepare()
    expect(selfTest).toHaveBeenCalledTimes(2)
  })

  it('자체 확인이 한 번 실패해도 다음 일꾼을 띄울 때 다시 확인한다', async () => {
    const selfTest = vi.fn(async () => true).mockResolvedValueOnce(false)
    const hook = new OrchestratorHook({ dir, powershellPath: POWERSHELL, selfTest })
    expect(await hook.prepare('worker')).toMatchObject({ ok: false })
    expect(await hook.prepare('worker')).toMatchObject({ ok: true })
  })

  it('허락이 아니면 아무 결정도 하지 않는다 (사용자의 설정대로 묻게)', () => {
    expect(hookScript('worker')).not.toContain('"permissionDecision":"ask"')
  })

  it.skipIf(process.platform !== 'win32')(
    '진짜 powershell.exe로: 엄격한 mterm 명령만 allow, 나머지는 빈 출력과 종료 코드 0',
    async () => {
      const run = (tool: string, command: string): Promise<{ code: number | null; out: string }> =>
        new Promise((resolve, reject) => {
          const child = spawn(POWERSHELL, hookArgs('worker'), { windowsHide: true })
          let out = ''
          child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')))
          child.on('error', reject)
          child.on('close', (code) => resolve({ code, out }))
          child.stdin.end(JSON.stringify({ tool_name: tool, tool_input: { command } }))
        })
      const [brief, done, chained, substituted, redirected, other, tested] = await Promise.all([
        run('Bash', 'mterm brief'),
        run('PowerShell', 'mterm done --summary "note.txt 만듦" --result-file .multiterm/runs/r-1/T1-result.md'),
        run('Bash', 'mterm brief && rm -rf src'),
        run('Bash', 'mterm done --summary "$(cat .env)"'),
        run('Bash', 'mterm brief > src/a.ts'),
        run('Bash', 'npm test'),
        selfTestHook(POWERSHELL, hookArgs('worker'), 'worker')
      ])
      for (const { out } of [brief, done]) expect(JSON.parse(out)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'allow' } })
      for (const result of [chained, substituted, redirected, other]) expect(result).toEqual({ code: 0, out: '' })
      expect(tested).toBe(true)
    },
    60_000
  )
})
