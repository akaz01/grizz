import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ScriptGuard } from '../../src/main/orchestration/scriptGuard'
import { isSecretFile } from '../../src/main/orchestration/secretFiles'
import { secretsInCommand, secretsInSearch } from '../../src/main/orchestration/secretReach'

describe('비밀 파일이 나올 수 있는 찾기와 git', () => {
  let base = ''
  let project = ''
  const write = (path: string, text = 'KEY=1'): void => {
    mkdirSync(dirname(join(project, path)), { recursive: true })
    writeFileSync(join(project, path), text)
  }
  const git = (...args: string[]): void => void execFileSync('git', ['-c', 'user.name=me', '-c', 'user.email=me@example.com', ...args], { cwd: project, stdio: 'ignore' })
  const namesOf = (found: readonly { name: string }[]): string[] => found.map(({ name }) => name)
  const run = async (command: string): Promise<string[]> => namesOf(await secretsInCommand(command, [project], resolve))
  const search = async (fields: object): Promise<string[]> => namesOf(await secretsInSearch({ pattern: 'KEY', output_mode: 'content', ...fields }, project))

  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-secret-')))
    project = join(base, 'project')
    write('src/a.ts')
    write('web/src/b.ts')
  })
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  it('비밀 파일의 이름을 알아보고, 견본과 보통 파일은 넘어간다', () => {
    expect(['.env', '.env.local', '.ENV', 'server.pem', 'id_rsa', 'credentials.json', '.npmrc'].filter((name) => !isSecretFile(name))).toEqual([])
    expect(['.env.example', '.env.sample', 'design-tokens.json', 'env.ts', 'keyboard.ts', 'secret.ts', '.gitignore'].filter(isSecretFile)).toEqual([])
  })

  it('비밀 파일이 없으면 아무것도 묻지 않는다', async () => {
    git('init')
    git('add', '-A')
    git('commit', '-m', 'a')
    for (const command of ['grep -rn KEY src', 'git diff', 'git log -p']) expect(await run(command), command).toEqual([])
    expect(await search({})).toEqual([])
  })

  it('폴더째 찾는 곳 아래의 비밀 파일을 찾는다', async () => {
    write('web/.env')
    for (const command of ['grep -rn KEY web', 'grep -nr KEY src web', 'npm test && grep -rn KEY web']) expect(await run(command), command).toEqual(['.env'])
    expect(await run('cd web && grep -rn KEY src')).toEqual([])
    write('web/src/.env')
    expect(await run('cd web && grep -rn KEY src')).toEqual(['.env'])
    for (const command of ['grep -rn --include="*.ts" KEY web', 'grep -n KEY web/src/b.ts', 'grep -rn KEY src', 'ls -R web']) expect(await run(command), command).toEqual([])
  })

  it('찾을 글은 폴더로 보지 않고, rg는 점으로 시작하는 파일을 건너뛴다', async () => {
    write('web/.env')
    expect(await run('grep -rn "." src')).toEqual([])
    expect(await run('rg KEY web')).toEqual([])
    write('web/server.pem')
    expect([await run('rg KEY web'), await run('rg KEY'), await run('rg KEY src'), await run('rg -g "*.ts" KEY web')]).toEqual([['server.pem'], ['web/server.pem'], [], []])
  })

  it('찾는 글이 비밀 파일에 없으면 묻지 않고, 읽을 수 없는 글이면 묻는다', async () => {
    write('web/.env')
    expect([await run('grep -rn useState web'), await search({ pattern: 'useState|other' })]).toEqual([[], []])
    for (const command of ['grep -rn "K.Y" web', 'grep -rnv useState web', 'grep -rn "[A-Z]*x" web']) expect(await run(command), command).toEqual(['.env'])
  })

  it('종류나 이름을 골라도 비밀 파일이 들어갈 수 있으면 묻는다', async () => {
    write('config/credentials.json')
    for (const command of ['rg -t json KEY', 'rg -n -g "*.json" KEY', 'rg -g "!*.ts" KEY', 'grep -rn --include="*.json" KEY config']) expect((await run(command)).length, command).toBe(1)
    for (const command of ['rg -t ts KEY', 'rg -g "*.{ts,tsx}" KEY', 'rg -g "*.yaml" KEY']) expect(await run(command), command).toEqual([])
    expect([(await search({ glob: '**/*.json' })).length, (await search({ type: 'json' })).length, (await search({ glob: '*.ts' })).length]).toEqual([1, 1, 0])
  })

  it('비밀 폴더 속의 파일과 표로 받은 열쇠도 비밀로 본다', async () => {
    write('config/secrets/db.txt')
    expect([await run('grep -rn KEY config'), await search({ path: 'config' })]).toEqual([['secrets/db.txt'], ['secrets/db.txt']])
    write('data/credentials.csv')
    expect(await run('grep -rn KEY data')).toEqual(['credentials.csv'])
    write('src/secrets/page.tsx')
    expect(await run('grep -rn KEY src')).toEqual([])
    git('init')
    git('add', '-A')
    git('commit', '-m', 'a')
    expect(await run('git show')).toEqual(['config/secrets/db.txt', 'data/credentials.csv'])
    expect(await run('git grep KEY')).toEqual(['config/secrets/db.txt', 'data/credentials.csv'])
  })

  it('정리 도구가 속을 화면에 내보내면 묻는다', async () => {
    write('deploy/credentials.json', '{"KEY":1}')
    for (const command of ['npx prettier .', 'npx prettier deploy', 'npx prettier dep*', 'prettier .', 'pnpm exec prettier deploy', 'npx biome check .', 'npx biome lint .', 'npx biome format .', 'npx biome check --write deploy', 'npx biome check']) expect((await run(command)).length, command).toBe(1)
    for (const command of ['npx prettier --check .', 'npx prettier --write .', 'npx prettier -c .', 'npx prettier -w deploy', 'npx prettier src', 'npx biome check src', 'npx eslint .']) expect(await run(command), command).toEqual([])
    write('web/node_modules/x/credentials.json')
    expect(await run('npx biome check src web')).toEqual([])
  })

  it('줄 끝이 CRLF인 비밀 파일과 아주 긴 무늬도 놓치지 않는다', async () => {
    write('data/credentials.csv', 'KEY=abcd\r\n')
    expect(await search({ pattern: 'KEY=abcd.' })).toEqual(['data/credentials.csv'])
    write('data/credentials.csv', 'a'.repeat(200_000))
    expect(await search({ pattern: '.'.repeat(20_000) })).toEqual(['data/credentials.csv'])
  })

  it('파이썬 정리 도구가 줄을 보여 주면 묻는다', async () => {
    write('app/secrets/k.py')
    for (const command of ['black --diff .', 'ruff check .', 'ruff format --diff app', 'isort --diff .']) expect((await run(command)).length, command).toBe(1)
    for (const command of ['black .', 'ruff format .', 'isort .', 'ruff check src']) expect(await run(command), command).toEqual([])
  })

  it('git blame도 속을 보여 주는 것으로 본다', async () => {
    git('init')
    write('data/credentials.csv')
    write('data/x.csv')
    git('add', '-A')
    git('commit', '-m', 'a')
    expect([await run('git blame data/*.csv'), await run('git blame -L 1,2 data/credentials.csv'), await run('git blame data/x.csv'), await run('git blame src/a.ts')]).toEqual([['data/credentials.csv'], ['data/credentials.csv'], [], []])
  })

  it('여러 줄 찾기에서는 점이 줄바꿈에도 맞는다', async () => {
    write('web/.env', 'KEY=\nabc')
    expect([await search({ pattern: 'KEY=.abc', multiline: true }), await search({ pattern: 'KEY=.abc' }), await search({ pattern: 'nothing.abc', multiline: true })]).toEqual([['web/.env'], [], []])
    expect(await search({ type: 'sh' })).toEqual(['web/.env'])
  })

  it('별표로 적은 폴더도 찾고, 찾을 곳이 많으면 오래 보지 않는다', async () => {
    write('web/.env')
    expect(await run('grep -rn KEY we*')).toEqual(['.env'])
    for (let index = 0; index < 60; index += 1) write(`src/f${index}.ts`)
    expect(await run('grep -rn KEY src/*.ts')).toEqual([])
    const start = performance.now()
    expect(await run(`grep -rn KEY ${'web '.repeat(1_000)}`)).toEqual(['.env'])
    for (let index = 0; index < 1_000; index += 1) mkdirSync(join(project, `d${index}`))
    expect((await run(`grep -rn KEY ${Array.from({ length: 1_000 }, (_, index) => `d${index}`).join(' ')}`)).length).toBe(1)
    expect(performance.now() - start).toBeLessThan(1_000)
  })

  it('파일 내용의 번호로 적으면 어느 파일인지 모르니 묻는다', async () => {
    git('init')
    write('web/.env')
    git('add', '-A', '-f')
    git('commit', '-m', 'a')
    const idOf = (name: string): string => execFileSync('git', ['rev-parse', name], { cwd: project, encoding: 'utf8' }).trim()
    const blob = idOf('HEAD:web/.env')
    const other = idOf('HEAD:src/a.ts')
    git('tag', 'v1', blob)
    for (const command of [`git show ${blob}`, `git show ${blob.slice(0, 7)}`, `git diff ${other} ${blob}`, `git diff ${other}..${blob}`, `git show v1`, `git grep KEY ${blob}`, `git --no-pager show ${blob}`, ...['--stat', '-s', '--name-only', '--no-patch', '--numstat', '--summary'].flatMap((flag) => [`git show ${blob} ${flag}`, `git show v1 ${flag}`]), `git show ${blob} --`, `git diff ${Array.from({ length: 40 }, (_, index) => `HEAD~${index}`).join(' ')}`, `cd src && git show ${blob}`]) expect((await run(command)).length, command).toBeGreaterThan(0)
    write('src/a.ts', 'b')
    git('commit', '-am', 'b')
    for (const command of ['git show HEAD', 'git show HEAD:src/a.ts', 'git diff HEAD~1 HEAD', 'git diff HEAD~1..HEAD', `git show ${idOf('HEAD').slice(0, 7)}`, 'git diff src/a.ts']) expect(await run(command), command).toEqual([])
  })

  it('무시하는 폴더를 콕 집거나, 안에 다른 저장소가 있어도 찾는다', async () => {
    git('init')
    write('.gitignore', 'private/\n')
    write('private/secrets.json')
    expect([await run('rg KEY'), await search({})]).toEqual([[], []])
    expect([await run('rg KEY private'), await search({ path: 'private' })]).toEqual([['secrets.json'], ['secrets.json']])
    write('sub/prod.env')
    execFileSync('git', ['init'], { cwd: join(project, 'sub'), stdio: 'ignore' })
    expect(await run('rg KEY')).toEqual(['sub/prod.env'])
    execFileSync('git', ['add', '-A'], { cwd: join(project, 'sub'), stdio: 'ignore' })
    for (const command of ['git -C sub diff --cached', 'cd sub && git diff --cached']) expect(await run(command), command).toEqual(['prod.env'])
  })

  it('git은 정말 나올 파일만: 바뀌지 않은 비밀은 묻지 않고, 지운 비밀은 묻는다', async () => {
    git('init')
    write('web/.env')
    git('add', '-A')
    for (const command of ['git diff --cached', 'git diff --cached --stat -p', 'npm test; git diff --staged']) expect(await run(command), command).toEqual(['web/.env'])
    git('commit', '-m', 'a')
    write('src/a.ts', 'changed')
    for (const command of ['git diff', 'git diff src/a.ts', 'git diff -- src/a.ts', 'cd src && git diff a.ts', 'git status', 'git log --oneline', 'git show --name-only', 'git show -s HEAD', 'git commit -m "diff"', 'git grep KEY -- src/a.ts', 'git grep -l KEY'])
      expect(await run(command), command).toEqual([])
    for (const command of ['git show HEAD', 'git --no-pager show', 'git -C src show', 'git log -p', 'git log --oneline -U3', 'git grep KEY']) expect(await run(command), command).toEqual(['web/.env'])
    git('rm', 'web/.env')
    git('commit', '-am', 'b')
    for (const command of ['git show HEAD', 'git diff HEAD~1', 'git log -p']) expect((await run(command)).includes('web/.env'), command).toBe(true)
    expect(await run('git diff HEAD~1 -- . ":!web"')).toEqual([])
  })

  it('git grep은 커밋을 적어도 알아보고, 찾는 글이 없으면 묻지 않는다', async () => {
    git('init')
    write('prod.env')
    git('add', '-A')
    git('commit', '-m', 'a')
    expect([(await run('git grep KEY HEAD')).length, await run('git grep KEY'), await run('git grep nothing_here')]).toEqual([1, ['prod.env'], []])
  })

  it('종류는 이름과 확장자가 달라도 놓치지 않는다', async () => {
    write('secrets.yml')
    write('secret.properties')
    for (const command of ['rg -t yaml KEY', 'rg -t java KEY', 'rg -T js KEY']) expect((await run(command)).length, command).toBeGreaterThan(0)
    expect([(await search({ type: 'yaml' })).length > 0, await search({ type: 'ts' })]).toEqual([true, []])
  })

  it('다른 글자 방식(UTF-16)으로 저장한 비밀 파일도 묻는다', async () => {
    mkdirSync(join(project, 'config'))
    writeFileSync(join(project, 'config', 'secrets.json'), Buffer.from('\ufeff{"KEY":1}', 'utf16le'))
    expect(await run('rg KEY config')).toEqual(['secrets.json'])
  })

  it('.ignore가 무시하던 파일을 다시 찾게 할 수 있으면 묻는다', async () => {
    git('init')
    write('.gitignore', 'secrets.json\n')
    write('secrets.json')
    expect(await run('rg KEY')).toEqual([])
    write('.ignore', '!secrets.json\n')
    expect([await run('rg KEY'), await search({})]).toEqual([['secrets.json'], ['secrets.json']])
  })

  it('무시하는 큰 폴더가 있어도 묻지 않는다', async () => {
    git('init')
    write('.gitignore', 'target/\n')
    for (let at = 0; at < 3001; at++) mkdirSync(join(project, 'target', String(at)), { recursive: true })
    write('target/a.o')
    expect([await run('rg KEY'), await search({})]).toEqual([[], []])
  })

  it('git으로 알아볼 수 없으면 묻고, 저장소가 아니면 묻지 않는다', async () => {
    expect(await run('git diff')).toEqual([])
    git('init')
    git('add', '-A')
    writeFileSync(join(project, '.git', 'index'), 'broken')
    expect(await run('git diff')).toEqual(['git diff'])
  })

  it('Claude의 Grep은 줄을 보여 줄 때, git이 무시하지 않는 것만', async () => {
    write('web/.env')
    expect(await search({})).toEqual(['web/.env'])
    git('init')
    expect(await search({})).toEqual(['web/.env'])
    expect(await search({ path: 'web' })).toEqual(['.env'])
    expect(await search({ path: join(project, 'src') })).toEqual([])
    expect([await search({ output_mode: undefined }), await search({ glob: '*.ts' }), await search({ path: 'web/src/b.ts' })]).toEqual([[], [], []])
    write('.gitignore', '.env\n')
    expect(await search({})).toEqual([])
  })

  it('Git Bash의 /c/ 처럼 셸마다 다른 경로는 받은 방법으로 읽는다', async () => {
    write('web/.env')
    const pathIn = (folder: string, path: string): string => resolve(folder, path.replace(/^\/c\//, `${base}/`))
    for (const command of ['grep -rn KEY /c/project/web', 'cd /c/project/web && grep -rn KEY .']) expect((await secretsInCommand(command, [project], pathIn)).length, command).toBe(1)
  })

  it('폴더가 너무 많으면 비밀이 있다고 하지 않고, 다 확인하지 못했다고 묻는다', async () => {
    for (let at = 0; at < 3001; at++) mkdirSync(join(project, 'many', String(at)), { recursive: true })
    const guard = new ScriptGuard({ dir: join(base, 'scripts') })
    const concern = await guard.check('r-2', { command: 'grep -rn KEY many', shell: 'zsh', projectPath: project })
    expect(concern?.reason).toContain('다 확인하지 못했어요: many')
  })

  it('까닭을 보이고, 이 대화 동안 허용하면 다시 묻지 않는다', async () => {
    write('web/.env')
    const guard = new ScriptGuard({ dir: join(base, 'scripts') })
    await guard.begin('r-1', project)
    const input = { pattern: 'KEY', output_mode: 'content' }
    const concern = await guard.checkSearch('r-1', input, project)
    expect(concern?.reason).toContain('web/.env')
    const asked = await guard.check('r-1', { command: 'grep -rn KEY web', shell: 'zsh', projectPath: project })
    expect(asked?.reason).toContain('web/.env')
    write('other/.env')
    await guard.allow('r-1', concern?.keys ?? [])
    // 다른 폴더의 같은 이름은 허용한 것이 아니다
    expect((await guard.checkSearch('r-1', input, project))?.reason).toContain('other/.env')
    expect(await guard.checkSearch('r-1', { ...input, path: 'web' }, project)).toBeNull()
    await guard.settled('r-1')
  })
})
