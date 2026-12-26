// 별도 작업 폴더 지우기: 쓰는 중이라 한 번 실패해도 다음에 지워지고, 폴더 안의 링크 너머 원본은 지우지 않는다.
import { IS_MAC } from '../../src/shared/platform'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { addWorktree, checkOnBranch, isWorktreeDir, removeWorktree, setAside } from '../../src/main/orchestration/gitWorktree'

const BRANCH = 'mterm/r-00000000/T1'
const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

async function setup(): Promise<{ root: string; project: string; dir: string }> {
  const root = mkdtempSync(join(tmpdir(), 'grizz-worktree-'))
  cleanups.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  const project = join(root, 'shop')
  mkdirSync(project)
  const git = (...args: string[]): void => void execFileSync('git', args, { cwd: project })
  git('init', '-q')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'first')
  const dir = join(root, 'worktrees', 'T1')
  mkdirSync(join(root, 'worktrees'))
  expect(await addWorktree(project, dir, BRANCH)).toMatchObject({ ok: true })
  return { root, project, dir }
}

describe('별도 작업 폴더', { timeout: 60_000 }, () => {
  // 맥은 쓰는 중인 폴더도 지울 수 있다
  it.skipIf(IS_MAC)('셸이 폴더를 잡고 있어 지우지 못했어도, 놓아주면 다음 시도에 지워진다', async () => {
    const { project, dir } = await setup()
    writeFileSync(join(dir, 'a.txt'), 'x')
    const holder = spawn(process.execPath, ['-e', 'console.log("on"); setInterval(() => {}, 1000)'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] })
    await new Promise((resolve) => holder.stdout.once('data', resolve))
    expect((await removeWorktree(project, dir)).ok).toBe(false)
    const closed = new Promise((resolve) => holder.once('close', resolve))
    holder.kill()
    await closed
    expect(await removeWorktree(project, dir)).toMatchObject({ ok: true })
    expect(existsSync(dir)).toBe(false)
  })

  it('남은 껍데기를 직접 지울 때도 그 안의 링크(정션) 너머 원본은 그대로 둔다', async () => {
    const { root, project, dir } = await setup()
    const original = join(root, 'node_modules')
    mkdirSync(original)
    writeFileSync(join(original, 'keep.txt'), 'keep')
    symlinkSync(original, join(dir, 'node_modules'), 'junction')
    // git이 등록만 풀고 폴더를 다 지우지 못한 모습
    rmSync(join(dir, '.git'))
    rmSync(join(project, '.git', 'worktrees'), { recursive: true })
    expect(await isWorktreeDir(dir)).toBe(false)
    expect(await removeWorktree(project, dir)).toMatchObject({ ok: true })
    expect(existsSync(dir)).toBe(false)
    expect(readFileSync(join(original, 'keep.txt'), 'utf8')).toBe('keep')
  })

  it('프로젝트에 닿지 못하거나 아직 등록된 폴더면 지우지 않는다', async () => {
    const { root, project, dir } = await setup()
    writeFileSync(join(dir, 'mine.txt'), 'mine')
    expect((await removeWorktree(join(root, 'gone'), dir)).ok).toBe(false)
    renameSync(project, `${project}-moved`)
    expect((await removeWorktree(project, dir)).ok).toBe(false)
    expect(readFileSync(join(dir, 'mine.txt'), 'utf8')).toBe('mine')
  })

  it('브랜치를 벗어났는지 알아보고, 옮겨 두기는 있던 것을 덮지 않는다', async () => {
    const { project, dir } = await setup()
    expect(await checkOnBranch(dir, BRANCH)).toEqual({ ok: true, data: null })
    execFileSync('git', ['checkout', '-q', '--detach'], { cwd: dir })
    expect(await checkOnBranch(dir, BRANCH)).toMatchObject({ ok: false, error: expect.stringContaining('git switch') })
    mkdirSync(`${dir}.left-1`)
    expect(await setAside(project, dir)).toBe(`${dir}.left-2`)
    expect(existsSync(dir)).toBe(false)
  })
})
