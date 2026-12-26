// 자동 수락: 폴더 전체 찾기와 git diff·show·log -p 가 비밀 파일의 속을 실제로 보여 줄 때만 묻는지 (실제 git과 폴더로)
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { grepShowsSecrets, hasSecrets, showsSecrets } from '../../src/main/orchestration/secretView'

const GIT_TEST_TIMEOUT_MS = 30_000
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'grizz-secret-')))
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))

const git = (cwd: string, ...args: string[]): void =>
  void execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false', ...args], { cwd, windowsHide: true, stdio: 'ignore' })
function put(project: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(project, name)), { recursive: true })
    writeFileSync(join(project, name), text)
  }
}
function repo(name: string, files: Record<string, string>): string {
  const project = join(root, name)
  put(project, files)
  git(project, 'init', '-q')
  git(project, 'add', '-A')
  git(project, 'commit', '-q', '-m', 'first')
  return project
}
const shows = (project: string, command: string, shell: 'gitbash' | 'powershell' = 'gitbash', folder = project): Promise<boolean> => showsSecrets(command, shell, [folder], project)
/** 그 가운데 물어야 한다고 답한 명령들 */
async function askedIn(project: string, commands: readonly string[]): Promise<string[]> {
  const found = await Promise.all(commands.map((command) => shows(project, command)))
  return commands.filter((_command, index) => found[index])
}

// 비밀을 무시 목록에 둔 보통 프로젝트
const plain = repo('plain', { '.gitignore': '.env\nnode_modules\n', 'src/a.ts': 'KEY', 'README.md': 'KEY', '.env.example': 'KEY=' })
put(plain, { '.env': 'KEY=1', 'config/.env': 'KEY=1', 'node_modules/a/test.pem': 'KEY', 'src/a.ts': 'KEY 2' })
// 비밀이 저장소에 담겨 있고, 고쳐졌다
const leaky = repo('leaky', { 'src/a.ts': 'KEY', '.env': 'KEY=1', 'deploy/secrets.json': '{"a":"KEY"}', 'data/credentials.csv': 'KEY' })
put(leaky, { '.env': 'KEY=2', 'src/a.ts': 'KEY 2' })
git(leaky, 'commit', '-q', '-am', 'change env')
put(leaky, { 'src/a.ts': 'KEY 3' })

describe('git', () => {
  it('비밀이 나오지 않으면 묻지 않는다', async () => {
    expect(await askedIn(plain, ['git diff', 'git show', 'git log -p', 'git show HEAD:src/a.ts', 'git grep KEY', 'git log --oneline -5', 'git status'])).toEqual([])
    const quiet = [
      ...['git diff', 'git diff -- src', 'git diff HEAD -- "src/*.ts"', 'git log --oneline', 'git log --stat', 'git show --stat', 'git show --name-only HEAD'],
      ...['git log -p -- src', 'git diff HEAD~1 -- . ":!.env"', 'git grep KEY src', 'git grep -l KEY']
    ]
    expect(await askedIn(leaky, quiet)).toEqual([])
  }, GIT_TEST_TIMEOUT_MS)

  it('비밀 파일의 속이 나오면 묻는다', async () => {
    const commands = [
      ...['git diff HEAD~1', 'git show', 'git show HEAD', 'git log -p', 'git log -p -1', 'git log -U3 --oneline', 'git log --patch --stat', 'git diff HEAD~1 | head -50'],
      ...['npm test && git show', 'git -C src show', 'git grep KEY', 'git grep -n KEY deploy', 'git --no-pager log -p']
    ]
    expect(await askedIn(leaky, commands)).toEqual(commands)
    expect(await shows(leaky, 'git show', 'powershell', join(leaky, 'src'))).toBe(true)
  }, GIT_TEST_TIMEOUT_MS)

  it('파일 내용의 번호(blob)를 바로 보여 주는 것과, git이 답하지 못하는 것은 묻는다', async () => {
    const blob = execFileSync('git', ['rev-parse', 'HEAD:.env'], { cwd: leaky, encoding: 'utf8' }).trim()
    expect(await askedIn(leaky, [`git show ${blob}`, `git show ${blob.slice(0, 8)}`, 'git diff no-such-branch', 'git show no-such-branch'])).toHaveLength(4)
  }, GIT_TEST_TIMEOUT_MS)
})

describe('검토에서 나온 길', () => {
  it('빼는 조건(:!), 옛 가지에만 있는 비밀, 두 커밋의 범위', async () => {
    const old = repo('old', { 'src/a.ts': 'KEY', 'README.md': 'KEY', '.env': 'KEY=1' })
    git(old, 'branch', 'before')
    git(old, 'rm', '-q', '.env')
    git(old, 'commit', '-q', '-m', 'no secret')
    put(old, { 'src/a.ts': 'KEY 2' })
    git(old, 'commit', '-q', '-am', 'plain')
    const asked = ['git log -p ":!README.md"', 'git log -p --all', 'git grep KEY before', 'git diff before HEAD', 'git show HEAD~1', 'git show HEAD~2..HEAD', 'git diff HEAD:src/a.ts src/a.ts']
    expect(await askedIn(old, asked)).toEqual(asked)
    expect(await askedIn(old, ['git grep KEY', 'git grep KEY HEAD', 'git show HEAD~1..HEAD', 'git diff HEAD~1 ":!README.md"', 'git log -p -1 ":!README.md"'])).toEqual([])
  }, GIT_TEST_TIMEOUT_MS)

  it('파일 내용의 번호는 이름만 보는 옵션으로도 속이 나온다', async () => {
    const blob = execFileSync('git', ['rev-parse', 'HEAD:.env'], { cwd: leaky, encoding: 'utf8' }).trim()
    const asked = [`git show --stat ${blob}`, `git show -s ${blob}`, `git diff ${blob} ${blob}`, `git diff --stat ${blob} src/a.ts`]
    expect(await askedIn(leaky, asked)).toEqual(asked)
    expect(await askedIn(leaky, ['git diff --stat HEAD~1', 'git show --stat HEAD src/a.ts'])).toEqual([])
  }, GIT_TEST_TIMEOUT_MS)

  it('비밀 폴더에 들어가 읽는 것, 이름 끝의 점, 링크 속까지 찾는 것', async () => {
    const folders = repo('folders', { 'src/a.ts': 'KEY', 'secrets/prod.yaml': 'KEY', 'private/.env': 'KEY', 'private/token.json': 'KEY' })
    mkdirSync(join(folders, 'data'))
    symlinkSync(join(folders, 'private'), join(folders, 'data', 'link'), 'junction')
    const asked = ['cd secrets && cat prod.yaml', 'cd secrets && grep KEY prod.yaml', 'cd secrets && git grep KEY', 'cat secrets./prod.yaml', 'grep -Rn KEY data', 'rg -L KEY data']
    expect(await askedIn(folders, asked)).toEqual(asked)
    expect(await shows(folders, 'Get-Content prod.yaml', 'powershell', join(folders, 'secrets'))).toBe(true)
    expect(await askedIn(folders, ['cat src/a.ts', 'grep -rn KEY data', 'cd src && cat a.ts'])).toEqual([])
  }, GIT_TEST_TIMEOUT_MS)

  it('무시 목록을 git과 찾기가 다르게 읽는 곳', async () => {
    const mixed = repo('mixed', { '.gitignore': '.env\ndata/\nsecrets.json\n', 'src/a.ts': 'KEY' })
    put(mixed, { 'data/secrets.json': 'KEY', 'secrets.json': 'KEY', 'src/a.ts': 'KEY' })
    expect(await askedIn(mixed, ['rg KEY', 'rg KEY src'])).toEqual([])
    expect(await askedIn(mixed, ['rg KEY data', 'cd data && rg KEY', 'rg -L KEY data'])).toEqual(['rg KEY data', 'cd data && rg KEY', 'rg -L KEY data'])
    // 속에 든 다른 저장소는 자기 무시 목록만 본다
    put(mixed, { 'vendor/lib/.git/HEAD': '', 'vendor/lib/secrets.json': 'KEY' })
    expect(await shows(mixed, 'rg KEY')).toBe(true)
    rmSync(join(mixed, 'vendor'), { recursive: true })
    expect(await shows(mixed, 'rg KEY')).toBe(false)
    put(mixed, { '.ignore': '!secrets.json' })
    expect(await shows(mixed, 'rg KEY')).toBe(true)
  }, GIT_TEST_TIMEOUT_MS)
})

describe('폴더 전체 찾기', () => {
  it('찾는 곳에 비밀이 없거나 이름만 보여 주면 묻지 않는다', async () => {
    expect(await askedIn(plain, ['grep -rn KEY src', 'rg KEY', 'rg -n KEY .', 'grep -rn --include=*.ts KEY .', 'cat src/*.ts', 'grep KEY src/a.ts', 'cd src && grep -rn KEY src'])).toEqual([])
    expect(await askedIn(leaky, ['grep -rn KEY src', 'grep -rl KEY deploy', 'rg -l KEY', 'grep -rn --include=*.ts KEY .', 'cat src/*.csv', 'rg KEY src'])).toEqual([])
  }, GIT_TEST_TIMEOUT_MS)

  it('찾는 곳에 비밀이 있으면 묻는다', async () => {
    expect(await askedIn(plain, ['grep -rn KEY config'])).toEqual(['grep -rn KEY config'])
    const commands = ['grep -rn KEY deploy', 'grep KEY -r deploy src', 'rg KEY', 'rg KEY deploy', 'cd deploy && rg KEY', 'cat data/*.csv', 'rg -g "*.csv" KEY', 'grep -rn --include=*.csv KEY .']
    expect(await askedIn(leaky, commands)).toEqual(commands)
    expect(await shows(leaky, 'Select-String -Path data\\*.csv -Pattern KEY', 'powershell')).toBe(true)
  }, GIT_TEST_TIMEOUT_MS)

  it('Grep 도구: 속을 보여 줄 때만, 무시 목록에 없는 비밀이 있으면 묻는다', async () => {
    const grep = (project: string, input: object, folder: string | null = project): Promise<boolean> => grepShowsSecrets({ pattern: 'KEY', ...input }, folder === null ? null : [folder], project)
    const content = { output_mode: 'content' }
    const quiet = [grep(plain, content), grep(leaky, {}), grep(leaky, { output_mode: 'count' }), grep(leaky, { ...content, path: 'src' }), grep(leaky, { ...content, glob: '*.ts' }), grep(leaky, { ...content, type: 'ts' })]
    expect(await Promise.all(quiet)).toEqual(quiet.map(() => false))
    const loud = [grep(leaky, content), grep(leaky, { ...content, path: join(leaky, 'deploy') }), grep(leaky, { ...content, glob: '*.csv' }), grep(leaky, content, null)]
    expect(await Promise.all(loud)).toEqual(loud.map(() => true))
  }, GIT_TEST_TIMEOUT_MS)

  it('프로젝트에 볼 수 있는 비밀이 있는지 (agy: 켤 때 한 번)', async () => {
    expect([await hasSecrets(plain), await hasSecrets(leaky)]).toEqual([true, true])
    const none = join(root, 'none')
    put(none, { 'src/a.ts': 'a', '.env.example': 'KEY=' })
    expect(await hasSecrets(none)).toBe(false)
  }, GIT_TEST_TIMEOUT_MS)
})
