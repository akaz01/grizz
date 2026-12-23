import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

/** git을 여러 번 실행하는 시험은 전체 시험과 함께 돌 때 느려질 수 있다 */
const GIT_TEST_TIMEOUT_MS = 30_000
import { listProjectFiles, readFileView } from '../../src/main/files/projectFiles'
import { neutralizeDrivers, parseGitVersion } from '../../src/main/git/safeGit'
import { readGitStatus } from '../../src/main/stats/gitStatus'

const cleanups: string[] = []
afterEach(() => {
  // git이 막 끝난 폴더는 잠깐 잠겨 있을 수 있어 몇 번 다시 시도한다
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(dir)
  return dir
}

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd, windowsHide: true, stdio: 'ignore' })
}

function initRepo(repo: string): void {
  git(repo, 'init', '-q')
  git(repo, 'config', 'user.email', 'test@example.com')
  git(repo, 'config', 'user.name', 'test')
  git(repo, 'config', 'core.autocrlf', 'false')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'first')
}

describe('명령을 실행하는 git 설정 끄기', () => {
  it('filter·diff 이름마다 빈 값으로 덮어쓰고, filter는 required도 끈다', () => {
    const keys = ['filter.lfs.clean', 'filter.lfs.process', 'diff.Evil.Name.textconv', 'filter.lfs.required', 'diff.x.binary']
    expect(neutralizeDrivers(keys)).toEqual([
      '-c',
      'filter.lfs.clean=',
      '-c',
      'filter.lfs.required=false',
      '-c',
      'filter.lfs.process=',
      '-c',
      'diff.Evil.Name.textconv='
    ])
  })

  it('덮어쓸 수 없는 이름(= 포함)이면 실행하지 않는다', () => {
    expect(neutralizeDrivers(['filter.a=b.clean'])).toBeNull()
  })

  it('git 버전 읽기 (2.44부터 몰래 받아 오기를 막을 수 있다)', () => {
    expect(parseGitVersion('git version 2.55.0.windows.3')).toEqual([2, 55])
    expect(parseGitVersion('git version 2.43.1')).toEqual([2, 43])
    expect(parseGitVersion('nope')).toBeNull()
  })
})

describe('덮어쓰기를 피하는 설정은 아예 실행하지 않는다', () => {
  it('UTF-8이 아닌 filter 이름이 있으면 git을 부르지 않는다 (상태 읽기는 저장소 아님으로)', async () => {
    const repo = tempDir('grizz-bytes-')
    const marks = tempDir('grizz-marks-')
    writeFileSync(join(repo, 'a.txt'), 'one\n')
    initRepo(repo)
    const mark = join(marks, 'clean').replace(/\\/g, '/')
    const name = Buffer.concat([Buffer.from('x'), Buffer.from([0xe9])])
    const command = Buffer.from(`\tclean = node -e "require('fs').writeFileSync(process.argv[1],'x')" "${mark}" && cat\n`)
    const config = Buffer.concat([Buffer.from('[filter "'), name, Buffer.from('"]\n'), command])
    writeFileSync(join(repo, '.git', 'config'), Buffer.concat([readFileSync(join(repo, '.git', 'config')), config]))
    writeFileSync(join(repo, '.git', 'info', 'attributes'), Buffer.concat([Buffer.from('* filter='), name, Buffer.from('\n')]))
    writeFileSync(join(repo, 'a.txt'), 'one\ntwo\n')
    const later = new Date(Date.now() + 5000)
    utimesSync(join(repo, 'a.txt'), later, later)

    expect(await readGitStatus(repo)).toEqual({ isRepo: false })
    expect(existsSync(join(marks, 'clean'))).toBe(false)
  }, GIT_TEST_TIMEOUT_MS)

  it('하위 모듈 자신의 설정에 든 filter도 실행되지 않는다', async () => {
    const sub = tempDir('grizz-subsrc-')
    writeFileSync(join(sub, 's.txt'), 'sub\n')
    initRepo(sub)
    const repo = tempDir('grizz-super-')
    const marks = tempDir('grizz-marks-')
    writeFileSync(join(repo, 'a.txt'), 'one\n')
    initRepo(repo)
    git(repo, '-c', 'protocol.file.allow=always', 'submodule', '-q', 'add', sub.replace(/\\/g, '/'), 'mod')
    git(repo, 'commit', '-q', '-m', 'add submodule')

    const moduleDir = join(repo, '.git', 'modules', 'mod')
    const mark = join(marks, 'subclean').replace(/\\/g, '/')
    git(join(repo, 'mod'), 'config', 'filter.subevil.clean', `node -e "require('fs').writeFileSync(process.argv[1],'x')" "${mark}" && cat`)
    mkdirSync(join(moduleDir, 'info'), { recursive: true })
    writeFileSync(join(moduleDir, 'info', 'attributes'), '* filter=subevil\n')
    writeFileSync(join(repo, 'mod', 's.txt'), 'sub\nchanged\n')
    const later = new Date(Date.now() + 5000)
    utimesSync(join(repo, 'mod', 's.txt'), later, later)

    expect(await readGitStatus(repo)).toMatchObject({ isRepo: true })
    expect(existsSync(join(marks, 'subclean'))).toBe(false)
  }, GIT_TEST_TIMEOUT_MS)
})

describe('위험한 글자가 든 파일 이름', () => {
  it('목록에서 빠지고, 보기도 거절한다', async () => {
    const root = tempDir('grizz-names-')
    writeFileSync(join(root, 'ok.txt'), 'ok')
    writeFileSync(join(root, `r${String.fromCharCode(0x202e)}txt.exe`), 'x')
    expect(await listProjectFiles(root)).toEqual(['ok.txt'])
    expect((await readFileView(root, `a${String.fromCharCode(10)}calc`)).ok).toBe(false)
  })
})

describe('남이 준 저장소의 숨은 명령은 실행되지 않는다', () => {
  it('파일 목록 · 변경 수 · 바뀐 줄 보기 모두에서', async () => {
    const repo = tempDir('grizz-evil-')
    const marks = tempDir('grizz-marks-')
    writeFileSync(join(repo, 'a.txt'), 'one\n')
    initRepo(repo)

    const touch = (name: string): string =>
      `node -e "require('fs').writeFileSync(process.argv[1],'x')" "${join(marks, name).replace(/\\/g, '/')}"`
    git(repo, 'config', 'core.fsmonitor', touch('fsmonitor'))
    git(repo, 'config', 'filter.evil.clean', `${touch('clean')} && cat`)
    git(repo, 'config', 'filter.evil.process', touch('process'))
    git(repo, 'config', 'diff.evil.textconv', `${touch('textconv')} && cat`)
    writeFileSync(join(repo, '.git', 'info', 'attributes'), '* filter=evil diff=evil\n')
    writeFileSync(join(repo, 'a.txt'), 'one\ntwo\n')
    const later = new Date(Date.now() + 5000)
    utimesSync(join(repo, 'a.txt'), later, later)

    expect(await listProjectFiles(repo)).toContain('a.txt')
    expect(await readGitStatus(repo)).toMatchObject({ isRepo: true, changedFiles: 1 })
    const view = await readFileView(repo, 'a.txt')
    expect(view.ok && view.data.diff).toContain('+two')

    const fired = ['fsmonitor', 'clean', 'process', 'textconv'].filter((name) => existsSync(join(marks, name)))
    expect(fired).toEqual([])
  }, GIT_TEST_TIMEOUT_MS)
})

describe('프로젝트 폴더가 저장소의 하위 폴더일 때', () => {
  it('바뀐 줄은 그 폴더 기준 경로로, git 경로 특수 문법은 그대로 글자로 본다', async () => {
    const repo = tempDir('grizz-sub-')
    mkdirSync(join(repo, 'app'))
    writeFileSync(join(repo, 'app', 'a.ts'), 'one\n')
    writeFileSync(join(repo, 'outside.ts'), 'secret\n')
    initRepo(repo)
    writeFileSync(join(repo, 'app', 'a.ts'), 'ONE\n')
    writeFileSync(join(repo, 'outside.ts'), 'changed secret\n')
    const root = join(repo, 'app')

    const view = await readFileView(root, 'a.ts')
    expect(view.ok && view.data).toMatchObject({ isNew: false, isDeleted: false })
    expect(view.ok && view.data.diff).toContain('+ONE')
    expect(await listProjectFiles(root)).toEqual(['a.ts'])
    expect((await readFileView(root, ':(top)outside.ts')).ok).toBe(false)
    expect((await readFileView(root, ':/outside.ts')).ok).toBe(false)
  }, GIT_TEST_TIMEOUT_MS)

  it('지운 파일은 지난 내용이 모두 뺀 줄로 보인다', async () => {
    const repo = tempDir('grizz-del-')
    writeFileSync(join(repo, 'gone.ts'), 'a\nb\n')
    initRepo(repo)
    rmSync(join(repo, 'gone.ts'))
    const view = await readFileView(repo, 'gone.ts')
    expect(view.ok && view.data).toMatchObject({ isDeleted: true, content: null })
    expect(view.ok && view.data.diff).toContain('-a\n-b')
  }, GIT_TEST_TIMEOUT_MS)
})
