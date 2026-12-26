// 맥 터미널: zsh 띄우기, 셸 환경, 통로 주소, 자동 수락 막기
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import * as nodePty from 'node-pty'
import { describe, expect, it, vi } from 'vitest'
import { newPipePath, openControlServer, startControlServer } from '../../src/main/control/controlServer'
import { withClaudeInstallDir, withTextLocale } from '../../src/main/pty/ptyManager'
import { hiddenShellProgram, killProcessTree, runHidden } from '../../src/main/orchestration/hiddenRun'
import { cliRunOf, consoleProcesses, parseCliList, sameTerminal } from '../../src/main/pty/consoleProcesses'
import { readRunText, runFolderOf } from '../../src/main/orchestration/runFiles'
import { resolveShellLaunch, type ShellEnvironment } from '../../src/main/pty/shell'
import { mergeSettings, parseSettings } from '../../src/main/settings/settingsModel'
import { quoteShellArg } from '../../src/main/workspace/shellQuote'
import { withoutAutoAccept } from '../../src/main/workspace/workspaceModel'
import { isPlainCommand } from '../../src/shared/autoAccept'
import { isControlPipe } from '../../src/shared/control'
import { DEFAULT_SETTINGS, MAC_SHELL_KINDS } from '../../src/shared/settings'
import type { WorkspaceState } from '../../src/shared/workspace'

const env: ShellEnvironment = { findExecutable: () => null, fileExists: () => false }
const isMac = process.platform === 'darwin'

describe('zsh 띄우기', () => {
  it('명령이 없으면 로그인 셸로 연다 (Dock에서 켜도 사용자의 PATH를 읽게)', () => {
    expect(resolveShellLaunch('zsh', undefined, env)).toEqual({ ok: true, data: { file: '/bin/zsh', args: ['-l', '-i'] } })
  })

  it('명령은 환경 변수로 넘기고, stayOpen이면 끝난 뒤 셸이 남는다', () => {
    const stay = resolveShellLaunch('zsh', 'npm run dev & # 서버', env)
    expect(stay.ok && stay.data.env).toEqual({ MULTITERM_COMMAND: 'npm run dev & # 서버' })
    expect(stay.ok && stay.data.args.at(-1)).toContain('exec /bin/zsh -l -i')
    const once = resolveShellLaunch('zsh', 'claude', env, false)
    expect(once.ok && once.data.args.slice(0, 3)).toEqual(['-l', '-i', '-c'])
    expect(once.ok && once.data.args.at(-1)).toMatch(/eval "\$MULTITERM_COMMAND"$/)
  })
})

describe.runIf(isMac)('진짜 zsh', () => {
  it('명령을 Ctrl+C로 멈춰도 셸이 남는다', async () => {
    const launch = resolveShellLaunch('zsh', 'echo STARTED; sleep 60', env)
    if (!launch.ok) throw new Error(launch.error)
    const pty = nodePty.spawn(launch.data.file, launch.data.args, { cwd: tmpdir(), env: { ...process.env, ...launch.data.env } as Record<string, string> })
    let output = ''
    pty.onData((data) => (output += data))
    try {
      await expect.poll(() => output, { timeout: 8_000 }).toContain('STARTED')
      pty.write('\x03')
      pty.write('echo LEFT_$((40+2))\r')
      await expect.poll(() => output, { timeout: 8_000 }).toContain('LEFT_42')
    } finally {
      pty.kill()
    }
  })
})

describe('셸 환경', () => {
  it('맥의 claude도 PATH에 없으면 설치 폴더를 맨 뒤에 붙인다', () => {
    const installed = (path: string): boolean => path === '/Users/me/.local/bin/claude'
    expect(withClaudeInstallDir({ PATH: '/usr/bin' }, '/Users/me', installed, 'darwin')).toEqual({ PATH: '/usr/bin:/Users/me/.local/bin' })
    const before = { PATH: '/Users/me/.local/bin/:/usr/bin' }
    expect(withClaudeInstallDir(before, '/Users/me', installed, 'darwin')).toBe(before)
  })

  it('글자 설정이 없을 때만 UTF-8로 정한다 (Dock에서 켜면 비어 있어 한글이 깨진다)', () => {
    expect(withTextLocale({}, 'ko', 'darwin')).toEqual({ LANG: 'ko_KR.UTF-8' })
    expect(withTextLocale({}, 'en', 'darwin')).toEqual({ LANG: 'en_US.UTF-8' })
    const already: Record<string, string>[] = [{ LANG: 'ja_JP.UTF-8' }, { LC_ALL: 'C' }, { LC_CTYPE: 'UTF-8' }]
    for (const set of already) expect(withTextLocale(set, 'ko', 'darwin')).toBe(set)
    const windows = {}
    expect(withTextLocale(windows, 'ko', 'win32')).toBe(windows)
  })
})

describe('zsh 설정과 따옴표', () => {
  it('맥에서는 zsh만 고를 수 있고, Windows에서 가져온 설정은 기본값으로 바꾼다', () => {
    const defaults = { ...DEFAULT_SETTINGS, defaultShell: 'zsh' as const }
    expect(parseSettings({ defaultShell: 'zsh' }, 'ko', MAC_SHELL_KINDS).defaultShell).toBe('zsh')
    expect(parseSettings({ defaultShell: 'powershell' }, 'ko', MAC_SHELL_KINDS).defaultShell).toBe('zsh')
    expect(mergeSettings(defaults, { defaultShell: 'cmd' }, MAC_SHELL_KINDS).ok).toBe(false)
  })

  it.runIf(isMac)('감싼 인자가 진짜 zsh에 그대로 도착한다', () => {
    const value = "/Users/홍 길동/it's $HOME `id` !! \\n *"
    const run = spawnSync('/bin/zsh', ['-f', '-c', `printf %s ${quoteShellArg(value, 'zsh')}`], { encoding: 'utf8' })
    expect(run.stdout).toBe(value)
  })
})

describe.runIf(isMac)('mterm exec: 숨은 zsh', () => {
  const run = (command: string, timeoutMs = 10_000) =>
    runHidden(
      { command, cwd: tmpdir(), shell: 'zsh', timeoutMs },
      {
        program: (shell, text) => hiddenShellProgram(shell, text, { powershell: '', gitBash: null, comspec: '', cmdEncoding: null }),
        env: { ...process.env, MULTITERM_TOKEN: 'secret' },
        killTree: killProcessTree
      }
    )

  it('한글 출력과 종료 코드를 돌려주고, 통로 환경 변수는 넘기지 않는다', async () => {
    const result = await run('echo "한글 [$MULTITERM_TOKEN]"; exit 3')
    expect(result).toMatchObject({ ok: true, data: { exitCode: 3, output: '한글 []\n', timedOut: false } })
  })

  it('시간이 다 되면 손자 프로세스까지 끈다', async () => {
    const result = await run('sleep 60 & echo $!; wait', 1_500)
    expect(result).toMatchObject({ ok: true, data: { timedOut: true, exitCode: null } })
    const grandchild = result.ok ? Number(result.data.output.trim()) : 0
    expect(grandchild).toBeGreaterThan(1)
    await expect.poll(() => spawnSync('/bin/ps', ['-p', String(grandchild)]).status).toBe(1)
  })
})

describe('맥에서는 자동 수락을 하지 않는다', () => {
  it('zsh 명령은 아직 판정하지 않으므로 늘 묻는다', () => {
    for (const command of ['git status', 'npm test', 'ls']) expect(isPlainCommand(command, '/Users/me/shop', 'zsh')).toBe(false)
  })

  it('저장된 자동 수락을 모두 매번 묻기로 돌리고, 나머지는 그대로 둔다', () => {
    const boss = { id: 't1', projectId: 'p1', title: '지휘', kind: 'claude' as const, role: 'orchestrator' as const, runId: 'r-1' }
    const state = { version: 1, projects: [], tabs: [{ ...boss, autoAccept: 'all', acceptBefore: 'auto', isAcceptKept: true }], activeProjectId: null } as unknown as WorkspaceState
    expect(withoutAutoAccept(state).tabs).toEqual([boss])
  })
})

describe('mterm 통로 주소', () => {
  it('앱이 만든 모양의 주소만 받는다', () => {
    expect(isControlPipe('/var/folders/ab/T/multiterm-Ab12Cd/pipe', 'darwin')).toBe(true)
    for (const bad of ['/tmp/other.sock', 'multiterm-Ab12Cd/pipe', '/tmp/multiterm-Ab12Cd/../x/pipe', '\\\\.\\pipe\\multiterm-1']) {
      expect(isControlPipe(bad, 'darwin')).toBe(false)
    }
    expect(isControlPipe('\\\\.\\pipe\\multiterm-1-ab', 'win32')).toBe(true)
    expect(isControlPipe('/tmp/multiterm-Ab12Cd/pipe', 'win32')).toBe(false)
  })

  it.runIf(isMac)('소켓은 본인만 열 수 있는 폴더에 만들고, 닫으면 지운다', async () => {
    const pipePath = newPipePath()
    expect(isControlPipe(pipePath)).toBe(true)
    expect(Buffer.byteLength(pipePath)).toBeLessThan(104)
    const server = await startControlServer({ pipePath, answer: async () => ({ ok: true, data: null }) })
    expect(statSync(dirname(pipePath)).mode & 0o777).toBe(0o700)
    await server.close()
    expect(existsSync(dirname(pipePath))).toBe(false)
  })
})

describe.runIf(isMac)('맥 검토에서 나온 틈', () => {
  it('이름에 역슬래시가 든 파일로 지휘 폴더 밖의 글을 읽지 못한다', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-run-file-')))
    const project = join(root, 'shop')
    const folder = join(project, runFolderOf('r-1'))
    mkdirSync(join(folder, 'x'), { recursive: true })
    writeFileSync(join(root, 'secret.txt'), '비밀')
    writeFileSync(join(folder, 'ok.txt'), '안녕')
    const name = 'x\\..\\..\\..\\..\\..\\secret.txt'
    writeFileSync(join(folder, name), '미끼')
    try {
      expect(await readRunText(project, 'r-1', `${runFolderOf('r-1')}/ok.txt`)).toEqual({ ok: true, data: '안녕' })
      expect(await readRunText(project, 'r-1', `${runFolderOf('r-1')}/${name}`)).toMatchObject({ ok: false })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('통로를 열지 못하면 만들어 둔 폴더를 지우고 실패를 알린다', async () => {
    const pipePath = newPipePath()
    writeFileSync(pipePath, '')
    await expect(startControlServer({ pipePath, answer: async () => ({ ok: true, data: null }) })).rejects.toThrow()
    await expect.poll(() => existsSync(dirname(pipePath))).toBe(false)
  })

  it('임시 폴더가 없어도 예외 대신 거절된 약속으로 알린다 (앱은 통로 없이 켜진다)', async () => {
    vi.stubEnv('TMPDIR', '/no-such-folder')
    try {
      await expect(openControlServer(async () => ({ ok: true, data: null }))).rejects.toThrow()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('터미널 속의 AI 알아보기 (맥)', () => {
  it('ps의 글에서 같은 터미널의 프로그램과 Codex·agy를 고른다', () => {
    expect(sameTerminal('  10 ttys001\n  11 ttys001\n  12 ttys002\n  13 ??\n', 10)).toEqual([11])
    expect(sameTerminal('  13 ??\n  14 ??\n', 13)).toBeNull()
    expect(sameTerminal('  10 ttys001\n', 99)).toBeNull()
    const list = parseCliList('  1 /sbin/launchd\n  20 /Users/me/my apps/codex\n  21 agy\n  24 /opt/homebrew/Caskroom/antigravity-cli/1.6.4,46/antigravity\n  22 /opt/codex-helper\n  23 node\n')
    expect([...list]).toEqual([
      [20, 'codex'],
      [21, 'agy'],
      [24, 'agy']
    ])
  })

  it.runIf(isMac)('진짜 셸에서 도는 프로그램을 찾는다', async () => {
    const pty = nodePty.spawn('/bin/zsh', ['-f', '-c', 'sleep 30; true'], { cwd: tmpdir(), env: process.env as Record<string, string> })
    try {
      await expect.poll(async () => (await consoleProcesses(pty.pid))?.length, { timeout: 5_000 }).toBe(1)
      expect(await cliRunOf(pty.pid, 'codex')).toMatchObject({ isChat: true })
    } finally {
      pty.kill()
    }
  })
})
