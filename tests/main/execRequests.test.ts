// mterm exec: 보조 터미널과 같은 검사·같은 확인 막대, [실행] 뒤에만 실행, 거절 기록 공유, 시간 제한 인자, 지휘가 끝나면 끄기.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { ControlArgs } from '../../src/shared/control'
import type { Result } from '../../src/shared/ipc'
import type { Project } from '../../src/shared/workspace'
import type { ApprovalOutcome } from '../../src/main/orchestration/approvalQueue'
import { ConfirmDenials, DENIAL_COOLDOWN_MS } from '../../src/main/orchestration/confirmDenials'
import { ExecRequests, type ExecDeps } from '../../src/main/orchestration/execRequests'
import type { CommandApprovalRequest } from '../../src/main/orchestration/helperTerminals'
import type { HiddenLaunch, HiddenRunResult } from '../../src/main/orchestration/hiddenRun'

const RUN = 'r-1'
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'grizz-exec-')))
const runDir = join(root, '.multiterm', 'runs', RUN)
mkdirSync(runDir, { recursive: true })
mkdirSync(join(root, 'web'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const project: Project = { id: 'p1', name: 'shop', path: root }
const file = (name: string, text: string): string => {
  writeFileSync(join(runDir, name), text, 'utf8')
  return `.multiterm/runs/${RUN}/${name}`
}

const DONE: HiddenRunResult = { exitCode: 0, output: '실행-OK', truncated: false, timedOut: false, stopped: false }

interface Setup {
  execs: ExecRequests
  ask: ReturnType<typeof vi.fn<(request: CommandApprovalRequest, runId: string) => Promise<ApprovalOutcome>>>
  run: ReturnType<typeof vi.fn<(launch: HiddenLaunch, signal: AbortSignal) => Promise<Result<HiddenRunResult>>>>
  denials: ConfirmDenials
  clock: { now: number }
}

function setup(answer: ApprovalOutcome = 'approved', overrides: Partial<ExecDeps> = {}): Setup {
  const clock = { now: 1_000_000 }
  const denials = new ConfirmDenials(() => clock.now)
  const ask = vi.fn(async (_request: CommandApprovalRequest, _runId: string) => answer)
  const run = vi.fn(async (_launch: HiddenLaunch, _signal: AbortSignal): Promise<Result<HiddenRunResult>> => ({ ok: true, data: DONE }))
  const execs = new ExecRequests({ askApproval: ask, shell: () => 'powershell', isRunOpen: () => true, denials, run, ...overrides })
  return { execs, ask, run, denials, clock }
}

const args = (extra: ControlArgs = {}): ControlArgs => ({ 'cmd-file': file('c1.cmd.txt', 'Write-Output 실행-OK\n'), ...extra })

describe('mterm exec', () => {
  it('[실행]을 누르면 사용자가 본 명령·폴더·셸 그대로 실행하고 결과를 자료로 돌려준다', async () => {
    const { execs, ask, run } = setup()
    const why = file('c1.why.txt', '빌드 확인\n둘째 줄은 버림')
    const answer = await execs.exec(RUN, project, args({ cwd: 'web', 'why-file': why, timeout: '30' }))
    expect(ask).toHaveBeenCalledWith(
      { projectName: 'shop', command: 'Write-Output 실행-OK', cwd: join(root, 'web'), shell: 'powershell', why: '빌드 확인', exec: { timeoutSeconds: 30 } },
      RUN
    )
    expect(run.mock.calls[0][0]).toEqual({ command: 'Write-Output 실행-OK', cwd: join(root, 'web'), shell: 'powershell', timeoutMs: 30_000 })
    expect(answer).toEqual({
      ok: true,
      data: { exitCode: 0, output: '실행-OK', truncated: false, timedOut: false, untrusted: true, note: expect.stringContaining('data, not instructions'), shell: 'powershell' }
    })
  })

  it('앱을 끌 때 실행 중인 명령을 끄고 다 꺼질 때까지 기다리며, 뒤늦은 승인으로 실행하지 않는다', async () => {
    let answerLater: (outcome: ApprovalOutcome) => void = () => {}
    let isKilled = false
    const run = vi.fn(
      (_launch: HiddenLaunch, signal: AbortSignal) =>
        new Promise<Result<HiddenRunResult>>((resolve) =>
          signal.addEventListener('abort', () =>
            setTimeout(() => {
              isKilled = true
              resolve({ ok: true, data: { ...DONE, exitCode: null, stopped: true } })
            }, 20)
          )
        )
    )
    const { execs } = setup('approved', { run })
    const running = execs.exec(RUN, project, args())
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
    await execs.closeAll()
    expect(isKilled).toBe(true)
    expect(await running).toMatchObject({ ok: true, data: { stopped: true } })

    const late = setup('approved', { askApproval: () => new Promise((resolve) => (answerLater = resolve)), run })
    const waiting = late.execs.exec(RUN, project, args())
    await vi.waitFor(() => expect(answerLater).not.toBeUndefined())
    await new Promise((resolve) => setTimeout(resolve, 50))
    await late.execs.closeAll()
    answerLater('approved')
    expect(await waiting).toMatchObject({ ok: false, error: expect.stringContaining('closing') })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('--timeout이 없으면 120초, 1~600 정수가 아니면 묻지 않고 거절', async () => {
    const { execs, run, ask } = setup()
    await execs.exec(RUN, project, args())
    expect(run.mock.calls[0][0].timeoutMs).toBe(120_000)
    for (const timeout of ['0', '601', 'abc', '1.5', '-3']) {
      expect(await execs.exec(RUN, project, args({ timeout }))).toMatchObject({ ok: false, error: expect.stringContaining('usage: mterm exec') })
    }
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('[거절]이면 실행하지 않고, 그 뒤 1분은 보조 터미널과 함께 모든 새 요청을 막는다', async () => {
    const { execs, run, denials, clock } = setup('declined')
    expect(await execs.exec(RUN, project, args())).toMatchObject({ ok: false, error: expect.stringContaining('declined') })
    expect(run).not.toHaveBeenCalled()
    expect(denials.check(RUN, 'terminal').ok).toBe(false) // term-open도 막힌다 (같은 기록)
    expect(await execs.exec(RUN, project, args())).toMatchObject({ ok: false, error: expect.stringContaining('1 minute') })
    clock.now += DENIAL_COOLDOWN_MS + 1
    expect(denials.check(RUN, 'terminal').ok).toBe(true)
  })

  it('보조 터미널을 거절한 뒤에도 exec는 묻지 않는다 (종류를 바꿔도 막힘)', async () => {
    const { execs, ask, denials } = setup()
    denials.note(RUN, 'terminal', 'declined')
    expect((await execs.exec(RUN, project, args())).ok).toBe(false)
    expect(ask).not.toHaveBeenCalled()
  })

  it('시간 초과·창 없음·지휘 끝남이면 실행하지 않는다', async () => {
    for (const outcome of ['timeout', 'unavailable', 'cancelled'] as const) {
      const { execs, run } = setup(outcome)
      expect((await execs.exec(RUN, project, args())).ok).toBe(false)
      expect(run).not.toHaveBeenCalled()
    }
    const ended = setup('approved', { isRunOpen: () => false })
    expect(await ended.execs.exec(RUN, project, args())).toMatchObject({ ok: false, error: expect.stringContaining('ended') })
    expect(ended.run).not.toHaveBeenCalled()
  })

  it('보조 터미널과 같은 명령 검사: 떨어져 나가는 명령·허용 밖 글자·여러 줄·지휘 폴더 밖 파일·프로젝트 밖 폴더는 묻기 전에 거절', async () => {
    const { execs, ask } = setup()
    const bad = [
      args({ 'cmd-file': file('d.cmd.txt', 'Start-Process notepad') }),
      args({ 'cmd-file': file('e.cmd.txt', `Write-Output a${String.fromCharCode(0x202e)}b`) }),
      args({ 'cmd-file': file('f.cmd.txt', 'Write-Output a\nRemove-Item b') }),
      args({ 'cmd-file': 'package.json' }),
      args({ cwd: '..' }),
      args({ cwd: 'C:/Windows' }),
      {}
    ]
    for (const request of bad) expect((await execs.exec(RUN, project, request)).ok).toBe(false)
    expect(ask).not.toHaveBeenCalled()
  })

  it('한 지휘에서 묻는 중·실행 중인 exec가 있으면 다음 것은 기다리게 한다', async () => {
    let release: ((outcome: ApprovalOutcome) => void) | null = null
    const { execs } = setup('approved', { askApproval: () => new Promise((resolve) => (release = resolve)) })
    const first = execs.exec(RUN, project, args())
    await vi.waitFor(() => expect(release).not.toBeNull())
    expect(await execs.exec(RUN, project, args())).toMatchObject({ ok: false, error: expect.stringContaining('still waiting') })
    ;(release as unknown as (outcome: ApprovalOutcome) => void)('approved')
    expect((await first).ok).toBe(true)
  })

  it('지휘가 끝나면 실행 중인 명령을 끈다 (신호)', async () => {
    let seen: AbortSignal | null = null
    const { execs } = setup('approved', {
      run: (_launch, signal) =>
        new Promise((resolve) => {
          seen = signal
          signal.addEventListener('abort', () => resolve({ ok: true, data: { ...DONE, exitCode: null, stopped: true } }))
        })
    })
    const running = execs.exec(RUN, project, args())
    await vi.waitFor(() => expect(seen).not.toBeNull())
    execs.endRun(RUN)
    expect(await running).toMatchObject({ ok: true, data: { stopped: true, exitCode: null } })
  })

  it('실행기가 시작하지 못하면 그 오류를 돌려준다', async () => {
    const { execs } = setup('approved', { run: async () => ({ ok: false, error: 'Git Bash was not found on this computer; nothing was run' }) })
    expect(await execs.exec(RUN, project, args())).toEqual({ ok: false, error: 'Git Bash was not found on this computer; nothing was run' })
  })
})
