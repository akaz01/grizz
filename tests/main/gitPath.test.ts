// 앱이 부르는 git은 늘 PATH에서 찾은 진짜 git이다. (Windows는 이름만 주면 작업 폴더의 git.exe를 먼저 실행한다)
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findGit, findProgram } from '../../src/main/git/gitPath'
import { runGitRaw } from '../../src/main/git/safeGit'
import { hasCommits, uncommittedFiles } from '../../src/main/orchestration/gitWorktree'

// 이 변수가 있으면 Windows가 작업 폴더를 보지 않아 문제가 가려진다 (Git Bash·Claude Code에서 시험을 돌리면 있을 수 있다)
const HIDING_VARIABLE = 'NoDefaultCurrentDirectoryInExePath'
const saved = process.env[HIDING_VARIABLE]
beforeEach(() => void delete process.env[HIDING_VARIABLE])

const dirs: string[] = []
afterEach(() => {
  if (saved !== undefined) process.env[HIDING_VARIABLE] = saved
})
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })))

describe('findGit', () => {
  it('드라이브부터 적힌 PATH 폴더에서만 찾는다', () => {
    const all = (): boolean => true
    expect(findGit('.;\\tools;bin;"C:\\Git\\cmd";D:\\x', all, 'win32')).toBe('C:\\Git\\cmd\\git.exe')
    expect(findGit('.;bin', all, 'win32')).toBeNull()
    expect(findGit('C:\\a;C:\\b', (file) => file.startsWith('C:\\b'), 'win32')).toBe('C:\\b\\git.exe')
    expect(findGit('', all, 'win32')).toBeNull()
    expect(findProgram('agy.exe', '.;\\tools;C:\\agy', all, 'win32')).toBe('C:\\agy\\agy.exe')
  })
})

describe.runIf(process.platform === 'win32')('작업 폴더에 놓인 가짜 git.exe', () => {
  it('실행하지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mterm-git-'))
    dirs.push(dir)
    // 가짜: 무엇을 시켜도 컴퓨터 이름만 말하거나 실패하는 Windows 기본 프로그램
    copyFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe'), join(dir, 'git.exe'))
    const version = await runGitRaw(dir, ['--version'], { timeoutMs: 10_000, maxBuffer: 4096 })
    expect(version.stdout.toString('utf8')).toContain('git version')
    // git 저장소가 아니므로 진짜 git이면 실패를 알린다
    expect(await hasCommits(dir)).toBe(false)
    expect(await uncommittedFiles(dir)).toEqual(['(git status failed)'])
  })
})
