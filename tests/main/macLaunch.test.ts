// 맥에서 AI를 찾고 켜고 끄는 일: 설치 위치, Dock에서 켰을 때의 PATH, 채팅이 띄운 셸, 작업 폴더의 권한
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ASK_SHELL_SETTINGS } from '../../src/main/chat/chatProtocol'
import { chatChildrenEnded, spawnChatChild } from '../../src/main/chat/chatChild'
import { findClaudeExecutable } from '../../src/main/chat/claudeFiles'
import { keepPrivate } from '../../src/main/control/privateFolder'
import { loginShellPath, mergePaths, needsUserPath, withKnownFolders } from '../../src/main/macPath'
import { isAgentInstalled } from '../../src/main/orchestration/agentInstalled'
import { descendantsOf, hasRawScreen, isYoung } from '../../src/main/pty/consoleProcesses'

const isMac = process.platform === 'darwin'
const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

function tempFolder(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-launch-')))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function program(path: string, body = 'exit 0'): string {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
  return path
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe.runIf(isMac)('맥에 설치된 AI 찾기', () => {
  it('PATH에서 실행할 수 있는 claude를 찾고, 작업 폴더에 달린 경로는 보지 않는다', () => {
    const root = tempFolder()
    writeFileSync(join(root, 'claude'), '실행할 수 없는 파일')
    const real = program(join(root, 'bin', 'claude'))
    expect(findClaudeExecutable(`.:${root}:${join(root, 'bin')}`, tempFolder())).toBe(real)
  })

  it('PATH에 없으면 공식 설치 위치를 본다', () => {
    const home = tempFolder()
    expect(findClaudeExecutable('/nowhere', home)).toBeNull()
    const real = program(join(home, '.local', 'bin', 'claude'))
    expect(findClaudeExecutable('/nowhere', home)).toBe(real)
  })

  it('codex와 agy도 설치되어 있는지 안다', () => {
    const bin = join(tempFolder(), 'bin')
    program(join(bin, 'codex'))
    expect(isAgentInstalled('codex', bin)).toBe(true)
    expect(isAgentInstalled('agy', bin)).toBe(false)
  })
})

describe('Dock에서 켠 앱의 PATH', () => {
  it('널리 쓰는 설치 폴더를 뒤에 더하고, 이미 있으면 두 번 넣지 않는다', () => {
    expect(withKnownFolders('/opt/homebrew/bin:/usr/bin', '/Users/me')).toBe('/opt/homebrew/bin:/usr/bin:/usr/local/bin:/Users/me/.local/bin')
  })

  it('셸의 PATH를 앞에 두고, 전체 경로가 아닌 것은 버린다', () => {
    expect(mergePaths('/a:.:node_modules/.bin::/b', '/usr/bin:/a')).toBe('/a:/b:/usr/bin')
  })

  it('터미널에서 켰으면 묻지 않는다', () => {
    expect(needsUserPath({ TERM: 'xterm-256color' })).toBe(false)
    expect(needsUserPath({})).toBe(true)
  })

  it.runIf(isMac)('셸 설정이 다른 글을 찍어도 PATH만 읽는다', async () => {
    const home = tempFolder()
    writeFileSync(join(home, '.zshrc'), 'echo 안녕하세요\nexport PATH="/my/tools:$PATH"\n')
    expect(await loginShellPath({ HOME: home, PATH: '/usr/bin:/bin' })).toMatch(/^\/my\/tools:/)
  })

  it.runIf(isMac)('셸 설정이 끝나지 않으면 기다리다 그만두고, 켠 것을 남기지 않는다', async () => {
    const home = tempFolder()
    writeFileSync(join(home, '.zshrc'), `sleep 60 & echo $! > "${home}/pid"; wait\n`)
    expect(await loginShellPath({ HOME: home, PATH: '/usr/bin:/bin' }, 1_500)).toBeNull()
    const pid = Number(readFileSync(join(home, 'pid'), 'utf8'))
    await expect.poll(() => isAlive(pid)).toBe(false)
  })
})

describe('지휘 채팅', () => {
  it('사용자가 켠 샌드박스 자동 허용이 명령 확인을 건너뛰지 못한다', () => {
    expect(JSON.parse(ASK_SHELL_SETTINGS)).toMatchObject({ sandbox: { autoAllowBashIfSandboxed: false } })
  })

  it('프로그램 번호의 자손을 모두 찾는다', () => {
    expect(descendantsOf('  10   1\n  11  10\n  12  11\n  13   1\n', 10)).toEqual([11, 12])
  })

  it.runIf(isMac)('끌 때 따로 묶인 셸과 끝내라는 말을 무시하는 것까지 끈다', async () => {
    const root = tempFolder()
    const inner = program(join(root, 'inner'), `trap '' TERM HUP\necho $$ > "${root}/inner.pid"\nwhile :; do sleep 0.2; done`)
    // 진짜 Claude처럼 셸을 다른 그룹으로 띄운다
    const outer = join(root, 'outer.cjs')
    writeFileSync(outer, `require('child_process').spawn(${JSON.stringify(inner)}, { detached: true, stdio: 'ignore' }); setInterval(() => {}, 1000)`)
    const child = spawnChatChild(process.execPath, [outer], { cwd: root, env: { PATH: '/usr/bin:/bin' } })
    await expect.poll(() => existsSync(join(root, 'inner.pid')) && readFileSync(join(root, 'inner.pid'), 'utf8').trim().length > 0, { timeout: 5_000 }).toBe(true)
    const pid = Number(readFileSync(join(root, 'inner.pid'), 'utf8'))
    child.kill()
    await chatChildrenEnded()
    expect(isAlive(pid)).toBe(false)
  }, 15_000)
})

describe('codex "review …" 와 codex review … 가르기', () => {
  it('글자를 하나씩 받는 화면이면 대화다', () => {
    expect(hasRawScreen('lflags: -icanon -isig -iexten -echo')).toBe(true)
    expect(hasRawScreen('lflags: icanon isig iexten echo')).toBe(false)
  })

  it('막 켠 것은 아직 모른다', () => {
    expect(['00:02', '   00:04\n'].map(isYoung)).toEqual([true, true])
    expect(['00:05', '01:02', '01:00:00', '2-00:00:01'].map(isYoung)).toEqual([false, false, false, false])
  })
})

describe.runIf(isMac)('전에 만든 .multiterm 폴더', () => {
  it('다른 사용자가 못 보게 좁히고, 링크면 손대지 않는다', async () => {
    const root = tempFolder()
    const folder = join(root, '.multiterm')
    mkdirSync(folder)
    chmodSync(folder, 0o755)
    await keepPrivate(folder)
    expect(statSync(folder).mode & 0o777).toBe(0o700)

    const other = join(root, 'other')
    mkdirSync(other)
    chmodSync(other, 0o755)
    symlinkSync(other, join(root, 'link'))
    await keepPrivate(join(root, 'link'))
    expect(statSync(other).mode & 0o777).toBe(0o755)
    await keepPrivate(join(root, 'none')) // 없어도 오류가 아니다
  })
})
