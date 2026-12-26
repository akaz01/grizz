// 맥 보안 검토에서 재현된 틈: 우편함의 링크, 가짜 git, 여는 앱이 바뀐 문서, 남는 프로그램, mterm 폴더의 순서
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as nodePty from 'node-pty'
import { afterEach, describe, expect, it } from 'vitest'
import { ControlMailboxes } from '../../src/main/control/controlMailbox'
import { ControlTokens } from '../../src/main/control/controlTokens'
import { MailboxVerifier } from '../../src/main/control/mailboxSignature'
import { hasCustomOpener } from '../../src/main/files/customOpener'
import { folderKey } from '../../src/main/chat/codexSessions'
import { nameForm } from '../../src/main/hostPath'
import { findGit, findProgram, usableMacGit } from '../../src/main/git/gitPath'
import { ensureRunFolder } from '../../src/main/orchestration/runFiles'
import { readAgyCommand, readCodexCommand, sameTerminal, trackTerminal, withShortName } from '../../src/main/pty/consoleProcesses'
import { PtyManager } from '../../src/main/pty/ptyManager'
import { createSystemShellEnvironment, isDirectory } from '../../src/main/pty/shell'
import { resolveTabLaunch } from '../../src/main/tabLaunch'
import { addProject } from '../../src/main/workspace/workspaceModel'

const isMac = process.platform === 'darwin'
const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

function tempFolder(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-security-')))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe.runIf(isMac)('우편함에 미리 놓인 링크', () => {
  const ID = 'a'.repeat(32)

  function setup(): { root: string; mailbox: string; open: () => void } {
    const root = tempFolder()
    const project = join(root, 'shop')
    const mailbox = join(project, '.multiterm', 'mailbox')
    mkdirSync(mailbox, { recursive: true })
    const mailboxes = new ControlMailboxes(async () => ({ ok: true, data: null }), new MailboxVerifier(new ControlTokens()))
    cleanups.push(() => mailboxes.close())
    return { root, mailbox, open: () => void mailboxes.watchProject(project) }
  }

  it('답을 쓸 때 링크를 따라가 프로젝트 밖의 파일을 덮지 않는다', async () => {
    const { root, mailbox, open } = setup()
    const victim = join(root, 'zshrc')
    writeFileSync(victim, '소중한 설정')
    writeFileSync(join(mailbox, `${ID}.req`), 'x')
    symlinkSync(victim, join(mailbox, `${ID}.res.tmp`))
    symlinkSync(victim, join(mailbox, `${ID}.res`))
    open()
    await expect.poll(() => lstatSync(join(mailbox, `${ID}.res`)).isFile(), { timeout: 5_000 }).toBe(true)
    expect(readFileSync(victim, 'utf8')).toBe('소중한 설정')
    expect(statSync(join(mailbox, `${ID}.res`)).mode & 0o077).toBe(0)
  })

  it.each(['/dev/zero', '링크', '통로'])('보통 파일이 아닌 요청은 읽지 않고 치운다: %s', async (kind) => {
    const { root, mailbox, open } = setup()
    const request = join(mailbox, `${ID}.req`)
    writeFileSync(join(root, 'secret'), '비밀')
    if (kind === '통로') execFileSync('/usr/bin/mkfifo', [request])
    else symlinkSync(kind === '링크' ? join(root, 'secret') : kind, request)
    open()
    await expect.poll(() => readdirSync(mailbox), { timeout: 5_000 }).toEqual([])
    expect(readFileSync(join(root, 'secret'), 'utf8')).toBe('비밀')
  })
})

describe('프로그램 찾기 (맥)', () => {
  it('/ 로 시작하는 PATH 폴더에서만 찾는다', () => {
    const all = (): boolean => true
    expect(findGit('.::node_modules/.bin:/usr/bin', all, 'darwin')).toBe('/usr/bin/git')
    expect(findGit('.::bin', all, 'darwin')).toBeNull()
  })

  it.runIf(isMac)('실행할 수 없는 파일과 폴더는 건너뛴다', () => {
    const root = tempFolder()
    for (const name of ['a', 'b', 'c']) mkdirSync(join(root, name))
    writeFileSync(join(root, 'a', 'agy'), 'x')
    mkdirSync(join(root, 'b', 'agy'))
    writeFileSync(join(root, 'c', 'agy'), 'x')
    chmodSync(join(root, 'c', 'agy'), 0o755)
    expect(findProgram('agy', ['a', 'b', 'c'].map((name) => join(root, name)).join(':'))).toBe(join(root, 'c', 'agy'))
  })
})

describe('개발자 도구가 없는 맥의 git', () => {
  it('설치를 권하는 껍데기는 부르지 않고, 따로 깐 git은 쓴다', () => {
    expect(usableMacGit('/usr/bin/git', () => false)).toBeNull()
    expect(usableMacGit(null, () => false)).toBeNull()
    expect(usableMacGit('/usr/bin/git', () => true)).toBe('/usr/bin/git')
    expect(usableMacGit('/opt/homebrew/bin/git', () => false)).toBe('/opt/homebrew/bin/git')
  })
})

describe('맥에서 켠 AI 알아보기', () => {
  it('나중에 켠 것이 앞에 온다 (번호가 한 바퀴 돌아 작아져도)', () => {
    const at = (time: string): string => `Sat Dec 26 ${time} 2026`
    const output = [`  10 ttys001 ${at('10:00:00')}`, `  20 ttys001 ${at('10:00:09')}`, ` 900 ttys001 ${at('10:00:05')}`, ` 901 ttys001 ${at('10:00:05')}`].join('\n')
    expect(sameTerminal(output, 10)).toEqual([20, 901, 900])
  })

  it('설치 경로의 빈칸을 인자로 보지 않는다', () => {
    expect(readAgyCommand(withShortName('/Users/me/my apps/agy', '/Users/me/my apps/agy', 'agy'))).toEqual({ isChat: true })
    expect(readCodexCommand(withShortName('/Users/me/my apps/codex exec x', '/Users/me/my apps/codex', 'codex'))).toEqual({ isChat: false })
  })
})

describe('agy에게 맡길 수 없는 컴퓨터', () => {
  it.each([['agy', 'worker'], ['agy', 'orchestrator'], ['claude', 'worker'], ['codex', 'worker']] as const)('%s %s: agy만 띄우지 않는다', (kind, role) => {
    const state = {
      version: 1 as const,
      projects: [{ id: 'p', name: 'shop', path: tmpdir() }],
      tabs: [{ id: 't', projectId: 'p', title: '일꾼', kind, role, runId: 'r-1' }],
      activeProjectId: 'p',
      activeTabIds: {}
    }
    const launch = resolveTabLaunch({
      state,
      tabId: 't',
      shell: 'zsh',
      worktreesRoot: null,
      fakeAgents: false,
      isAgyRoleReady: false,
      settingsFile: { ok: true, data: '/x' },
      takeHelperLaunch: () => ({ ok: false, error: '' })
    })
    expect(launch).toMatchObject(kind === 'agy' ? { ok: false, error: expect.stringContaining('맥에서는 Gemini(agy)에게') } : { ok: true })
  })
})

describe.runIf(isMac)('맥의 한글 이름', () => {
  it('합친 글자와 풀어 쓴 글자를 같은 폴더로 본다', () => {
    const [joined, split] = ['NFC', 'NFD'].map((form) => '/Users/me/내 가게'.normalize(form))
    expect(joined).not.toBe(split)
    expect(folderKey(joined)).toBe(folderKey(split))
    expect(nameForm(split, false)).toBe(split) // Windows에서는 다른 폴더다
    const empty = { version: 1 as const, projects: [], tabs: [], activeProjectId: null, activeTabIds: {} }
    const first = addProject(empty, { id: 'a', path: joined })
    expect(first.ok && addProject(first.data, { id: 'b', path: split }).ok).toBe(false)
  })
})

describe.runIf(isMac)('맥의 파일과 프로그램', () => {
  it('여는 앱을 따로 정해 둔 문서를 알아본다', async () => {
    const file = join(tempFolder(), 'note.txt')
    writeFileSync(file, 'x')
    expect(await hasCustomOpener(file)).toBe(false)
    execFileSync('/usr/bin/xattr', ['-w', 'com.apple.LaunchServices.OpenWith', 'x', file])
    expect(await hasCustomOpener(file)).toBe(true)
    expect(await hasCustomOpener(join(file, 'none'))).toBe(true) // 알 수 없으면 열지 않는다
  })

  it('지휘 폴더는 본인만 들어갈 수 있다', async () => {
    const project = tempFolder()
    await ensureRunFolder(project, 'r-1')
    expect(statSync(join(project, '.multiterm')).mode & 0o777).toBe(0o700)
  })

  it('탭을 닫으면 끝내라는 신호를 무시하는 프로그램까지 끄고, 다른 프로그램은 두고, mterm 폴더가 PATH 맨 앞이다', async () => {
    const cwd = tempFolder()
    const other = nodePty.spawn('/bin/sleep', ['30'], { cwd })
    cleanups.push(() => other.kill())
    const manager = new PtyManager({
      spawn: (file, args, options) => nodePty.spawn(file, args, options),
      shellEnv: createSystemShellEnvironment(),
      isDirectory,
      trackTerminal,
      onData: () => {},
      onExit: () => {}
    })
    const command = 'print -r -- $path[1] > first; nohup sleep 60 >/dev/null 2>&1 & echo $! > pid; wait'
    const made = await manager.create({ cwd, cols: 80, rows: 24, shell: 'zsh', command, prependPath: '/grizz/bin' })
    if (!made.ok) throw new Error(made.error)
    await expect.poll(() => existsSync(join(cwd, 'pid')) && readFileSync(join(cwd, 'pid'), 'utf8').trim(), { timeout: 8_000 }).toBeTruthy()
    const pid = Number(readFileSync(join(cwd, 'pid'), 'utf8'))
    expect(isAlive(pid)).toBe(true)
    await manager.killAll(5_000)
    expect(isAlive(pid)).toBe(false)
    expect(isAlive(other.pid)).toBe(true)
    expect(readFileSync(join(cwd, 'first'), 'utf8').trim()).toBe('/grizz/bin')
  }, 20_000)
})
