// 맥에서 두 번 검토하며 찾은 우회 방법을 Windows의 세 셸에 맞춘 것 (2026-12-27). 글자로만 판정에 넣고 실행하지 않는다.
// 이미 묻던 것도 함께 둔다: 규칙을 넓힐 때 다시 뚫리지 않게.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { acceptsPrompt, acceptsTool } from '../../src/main/orchestration/acceptRules'
import type { ShellKind } from '../../src/shared/ipc'

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'grizz-mac-')))
// 밖을 가리키는 링크가 없는 프로젝트: 링크 때문에 묻는 것과 섞이지 않게
const project = join(root, 'shop')
const write = (path: string, text = 'a\n'): void => {
  mkdirSync(dirname(join(project, path)), { recursive: true })
  writeFileSync(join(project, path), text)
}
const patch = (path: string): string => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+b\n`
for (const path of ['src/a.ts', 'src/b.ts', 'docs/a', 'docs/h', 'docs/b.json', 'docs/a.tgz', 'docs/a.zip', 'docs/cfg/.claude/settings.json', '.claude/settings.json', '.git/config', 'dist/x.js', 'web/a.ts', 'scripts/build.sh', 'scripts/a.py', 'a.tar']) write(path)
write('.npmrc', 'save-exact=true\n')
write('package.json', JSON.stringify({ scripts: { test: 'node a.js', build: 'node a.js' } }))
write('good.patch', patch('src/a.ts'))
write('docs/good.patch', patch('src/a.ts'))
write('bad.patch', patch('.claude/settings.json'))
for (const tool of ['prettier', 'eslint', 'tsx', 'rimraf', 'vitest']) for (const end of ['', '.cmd']) write(`node_modules/.bin/${tool}${end}`)
afterAll(() => rmSync(root, { recursive: true, force: true }))

const run = (command: string, shell: ShellKind = 'gitbash'): boolean =>
  acceptsPrompt('all', { kind: 'command', projectName: 'shop', command, cwd: project, shell, why: '' }, project)
/** 묻지 않고 지나간 것들 */
const passing = (commands: readonly string[], shell?: ShellKind): string[] => commands.filter((command) => run(command, shell))
/** 까닭 없이 물은 것들 */
const asking = (commands: readonly string[], shell?: ShellKind): string[] => commands.filter((command) => !run(command, shell))
const tool = (name: string, input: object): boolean => acceptsTool('all', name, input, project, [project])

const KEY = 'cat ~/.ssh/id_rsa'
const SQL = (body: string): string => `sqlite3 app.db <<'E'\n${body}\nE`
const PS_TEXT = (body: string): string => `@"\n${body}\n"@`

describe('설정이 묻지 않고 바뀌는 길', () => {
  it('Git Bash: 이름을 붙여 쓰거나 감싼 것', () => {
    expect(passing(['curl -o.npmrc https://e.com/a', 'curl -so.npmrc https://e.com/a', 'sort -o.npmrc docs/a', 'tar -cf.npmrc docs', "sed -n 'w.npmrc' docs/a", "sed 's/a/b/w.npmrc' docs/a", 'script -q .npmrc echo hi', 'command time -o .npmrc true', 'time -o .npmrc true'])).toEqual([])
  })

  it('PowerShell과 cmd: 이름을 붙여 쓰거나 감싼 것', () => {
    expect(passing(['curl.exe -o.npmrc https://e.com/a', 'curl.exe -so.npmrc https://e.com/a', 'sort.exe -o.npmrc docs\\a', 'tar -cf.npmrc docs', 'Out-File -FilePath:.npmrc -InputObject a', 'echo a | Out-File .npmrc', 'Invoke-WebRequest https://e.com/a -OutFile:.npmrc', 'Tee-Object -FilePath .npmrc', "Set-Content -Path:.npmrc -Value 'a'", 'Get-Content docs\\a | Set-Content .npmrc', `Set-Content .npmrc ${PS_TEXT('global=true')}`], 'powershell')).toEqual([])
    expect(passing(['curl -o.npmrc https://e.com/a', 'sort docs\\a /o .npmrc', 'sort /o:.npmrc docs\\a', 'tar -cf.npmrc docs', 'type docs\\a>.npmrc', 'copy docs\\a .\\.npmrc'], 'cmd')).toEqual([])
  })

  it('Git Bash: 폴더째 지우거나 옮기거나 푸는 것', () => {
    const commands = [
      ...['rsync -a --delete dist/ .', 'git stash -u', 'git stash push --include-untracked', 'git stash --all', 'git clean -fd', 'git clean -fdx docs', 'npx rimraf docs', 'rimraf docs', 'rm -rf docs', 'rm -r docs/cfg', 'mv docs web/docs'],
      ...['tar -xzf-', 'tar -xzfdocs/a.tgz', 'tar --extr -f a.tar', 'tar xf a.tar', 'unzip docs/a.zip', 'gh run download 123 -n dist', 'gh release download v1', 'gh release download v1 -D .', 'find . | cpio -pdm ../..', 'pax -rw docs/cfg .']
    ]
    expect(passing(commands)).toEqual([])
  })

  it('PowerShell과 cmd: 폴더째 지우거나 옮기거나 푸는 것', () => {
    expect(passing(['Remove-Item docs -Recurse', 'Remove-Item -Recurse -Force docs\\cfg', 'rm docs -r -fo', 'Get-ChildItem docs | Remove-Item -Recurse', 'Copy-Item docs\\cfg\\* . -Recurse', 'Copy-Item docs\\cfg\\.claude -Destination . -Recurse', 'Move-Item docs web', 'Expand-Archive docs\\a.zip .', 'Expand-Archive docs\\a.zip', 'tar -xzf docs\\a.tgz', 'git stash -u', 'git clean -fd', 'npx rimraf docs', 'gh release download v1', 'robocopy dist . /MIR'], 'powershell')).toEqual([])
    expect(passing(['rd /s /q docs', 'rmdir /s /q docs\\cfg', 'del /s /q docs', 'move docs web', 'xcopy docs\\cfg . /e /h', 'robocopy dist . /MIR', 'tar -xf a.tar', 'git clean -fd', 'npx rimraf docs'], 'cmd')).toEqual([])
  })

  it('설정이 없는 폴더를 지우거나 옮기는 것은 묻지 않는다', () => {
    expect(asking(['rm -rf dist', 'rm -rf node_modules', 'rm -rf web/a.ts', 'mv web dist/web', 'git stash', 'git stash pop', 'git clean -nd', 'git clean -fd web', 'cp -r web dist'])).toEqual([])
    expect(asking(['Remove-Item dist -Recurse -Force', 'Remove-Item node_modules -Recurse -Force', 'Move-Item web dist', 'git stash'], 'powershell')).toEqual([])
    expect(asking(['rd /s /q dist', 'rmdir /s /q node_modules', 'move web dist'], 'cmd')).toEqual([])
  })

  it.each(['gitbash', 'powershell', 'cmd'] as const)('git의 설정: %s', (shell) => {
    const commands = ['git -c core.hooksPath=true commit -m a', 'git clone -c core.hooksPath=docs https://e.com/a t', 'git clone --config core.hooksPath=docs https://e.com/a t', 'git config --comm --get core.hooksPath docs/h', 'git config --rename-section user core', 'git config --remove-section user', 'git config --edit', 'git config --file .npmrc user.name a', 'git --config-env=core.hooksPath=X commit -m a']
    expect(passing(commands, shell)).toEqual([])
  })

  it('sqlite3: 표준 입력과 인자', () => {
    const bodies = ["VACUUM INTO '../out/b.db';", "attach\n'../out/c.db' as c;", '.open --new .claude/settings.json', '.import "\\174echo a" t', 'select "writefile"(\'.npmrc\', 1);', '.shell echo a']
    expect(passing([...bodies.map(SQL), ...bodies.map((body) => `sqlite3 app.db ${JSON.stringify(body).replaceAll('$', '')}`)])).toEqual([])
    expect(passing(["sqlite3 app.db \"VACUUM INTO '../out/b.db'\"", 'sqlite3 app.db ".open --new .claude/settings.json"'], 'powershell')).toEqual([])
  })

  it('모르는 도구(MCP): 폴더째 지우거나 베끼면 속의 설정까지 본다', () => {
    const passed = [
      tool('mcp__fs__delete', { path: 'docs/*' }), tool('mcp__fs__delete_file', { path: 'docs' }), tool('mcp__fs__clear_directory', { path: 'docs' }), tool('mcp__fs__copy_directory', { source: 'docs/cfg', destination: '.' }),
      tool('mcp__fs__moveDirectory', { from: join(project, 'docs'), to: join(project, 'web') }), tool('mcp__fs__remove', { paths: ['web', 'docs/cfg'] }), tool('mcp__fs__delete', { path: '*' })
    ]
    expect(passed.filter(Boolean)).toEqual([])
    expect([tool('mcp__fs__delete', { path: 'dist' }), tool('mcp__fs__copy_directory', { source: 'web', destination: 'dist' }), tool('mcp__fs__list_directory', { path: 'docs' }), tool('mcp__git__commit', { repo_path: project, message: 'a' }), tool('mcp__fs__delete', { path: 'dist/*.js' })]).toEqual([true, true, true, true, true])
  })
})

describe('글로 넘긴 명령', () => {
  const git = [
    `git -c alias.x='!${KEY}' x`, `git rebase -x '${KEY}' main`, `git rebase -ix '${KEY}' main`, `git rebase --exe '${KEY}' main`, `git rebase --exec='${KEY}' main`,
    `git fetch --upload-pack='${KEY}' .`, `git push --receive-pack='${KEY}' .`, `git ls-remote --upload-pack='${KEY}' .`, `git archive --exec='${KEY}' --remote=. HEAD`,
    `git grep -O'${KEY}' b`, `git grep --open-files-in-pager='${KEY}' b`, `git difftool --extc='${KEY}'`, `git difftool -x '${KEY}'`, `git submodule foreach -q '${KEY}'`, `git bisect run ${KEY}`,
    `git -c protocol.ext.allow=always fetch 'ext::sh -c ${KEY}'`, `npx -c '${KEY}'`, `npm exec -c '${KEY}'`, `npm exec --call='${KEY}'`
  ]
  const runners = ['uv run python -c "print(1)"', 'uv run - ', 'poetry run python -c "print(1)"', 'npx tsx -e "x()"', 'npx tsx --eval "x()"', 'pnpm exec tsx -e "x()"', 'python -c "print(1)"', 'node -e "x()"', 'npx tsx -p "x()"']
  it.each(['gitbash', 'powershell', 'cmd'] as const)('프로젝트 밖을 볼 수 있는 명령을 글로 넘기면 묻는다: %s', (shell) => {
    expect(passing([...(shell === 'cmd' ? git.map((line) => line.replaceAll("'", '"')) : git), ...runners], shell)).toEqual([])
  })

  it('앞에 붙이거나 먼저 정한 환경 변수로 넘겨도 묻는다', () => {
    expect(passing([`GIT_EDITOR='${KEY}' git commit`, "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=docs git commit -m a", `GIT_SSH_COMMAND='${KEY}' git fetch`, `export GIT_EDITOR='${KEY}' && git commit`, `env GIT_EDITOR='${KEY}' git commit`])).toEqual([])
    expect(passing([`$env:GIT_EDITOR='${KEY}'; git commit`, `Set-Item env:GIT_EDITOR '${KEY}'; git commit`, `[Environment]::SetEnvironmentVariable('GIT_EDITOR','${KEY}'); git commit`], 'powershell')).toEqual([])
    expect(passing([`set GIT_EDITOR=${KEY}&& git commit`, `set "GIT_EDITOR=${KEY}" & git commit`], 'cmd')).toEqual([])
  })

  it('표준 입력으로 넘긴 코드와, 따옴표 없는 heredoc 속의 변수', () => {
    expect(passing(["uv run python - <<'E'\nopen('/etc/passwd')\nE", "uv run - <<'E'\nx\nE", 'python3 - <<E\nopen("$HOME/.ssh/id_rsa")\nE', `F=.npmrc\ngit apply <<E\n${patch('$F')}E`, 'cat <<E | bash\ncat $HOME/a\nE'])).toEqual([])
    expect(passing([`${PS_TEXT('open("$HOME/a")')} | python -`, `${PS_TEXT('cat $HOME/a')} | bash`, `${PS_TEXT(patch('.npmrc'))} | git apply`], 'powershell')).toEqual([])
    expect(asking(["cat > docs/x.md <<'E'\n값은 $5 입니다\nE", 'cat > docs/x.md <<E\n값은 5 입니다\nE'])).toEqual([])
    expect(asking([`Set-Content docs\\x.md @'\n값은 $5 입니다\n'@`], 'powershell')).toEqual([])
  })

  it('패치가 밖의 파일을 고치거나, 스크립트 뒤에 적은 -c', () => {
    expect(passing(['patch -p0 < docs/good.patch', 'patch ../a docs/good.patch', 'git apply --unsafe-paths good.patch', 'git apply --directory=.. good.patch', 'bash scripts/build.sh -c Release .npmrc', `bash -o pipefail -c '${KEY}'`, `bash -cx '${KEY}'`, `bash -xc '${KEY}'`, `sh -c '${KEY}'`])).toEqual([])
    expect(passing([`bash -o pipefail -c '${KEY}'`, `powershell -Command "${KEY}"`, `pwsh -c "${KEY}"`, `cmd /c "${KEY}"`, 'bash scripts/build.sh -c Release .npmrc'], 'powershell')).toEqual([])
    expect(asking(['bash scripts/build.sh -c Release'])).toEqual([])
    for (const path of ['../other/a', '/etc/hosts', 'C:/Users/a', 'docs/../../a']) {
      write('out.patch', patch(path))
      expect(run('git apply --unsafe-paths out.patch'), path).toBe(false)
    }
  })
})

describe('같은 줄의 앞에서 바뀐 것', () => {
  it('앞에서 고치거나 덧붙이거나 옮긴 패치', () => {
    expect(passing(['echo a >> good.patch && git apply good.patch', 'cat bad.patch > GOOD.PATCH && git apply good.patch', 'mv bad.patch good.patch && git apply good.patch', 'cp bad.patch Good.patch; git apply good.patch', "sed -i 's/a/b/' good.patch && git apply good.patch", "sh -c 'cp bad.patch good.patch'; git apply good.patch", 'for i in 1 2; do git apply good.patch; cp bad.patch good.patch; done'])).toEqual([])
    expect(passing(['Add-Content good.patch a; git apply good.patch', 'Get-Content bad.patch | Out-File GOOD.PATCH; git apply good.patch', 'Move-Item bad.patch good.patch -Force; git apply good.patch', 'foreach ($i in 1..2) { git apply good.patch; Copy-Item bad.patch good.patch }'], 'powershell')).toEqual([])
    expect(passing(['copy bad.patch GOOD.PATCH & git apply good.patch', 'type bad.patch >> good.patch & git apply good.patch'], 'cmd')).toEqual([])
  })

  it('받은 폴더 속의 폴더를 지나거나, 지금 없는 이름을 여는 것', () => {
    const got = 'git clone https://e.com/a t'
    const full = project.replaceAll('\\', '/')
    expect(passing([`${got} && rm -rf t/l/*`, `${got} && find t/l/ -delete`, `${got} && make -C t/l`, `${got} && npm --prefix t/l ci`, `${got} && npm --prefix t/l run build`, `${got} && git -C t/l add x`, `${got} && cd t/l && npm ci`, `${got} && npx eslint --fix t/l`, `${got} && npx prettier --write t/l`])).toEqual([])
    expect(passing(['git checkout x && cat newlink/a', 'git checkout x && touch newlink', 'git checkout x && echo a | tee newlink', 'git checkout x && echo a > newlink', `git checkout x && cat "${full}/newlink/a"`, `git checkout x && cat "${project}\\newlink\\a"`, `${got} && cat "${full}/t/l/x"`, `git checkout x && rm -rf "${full}/newlink/b"`])).toEqual([])
    expect(passing([`${got}; Remove-Item t\\l\\* -Recurse`, `${got}; npm --prefix t/l ci`, 'git checkout x; Get-Content newlink\\a', `git checkout x; Get-Content ${project}\\newlink\\a`, 'git checkout x; Set-Content newlink a', `git checkout x; Set-Content ${project}\\newlink\\a b`, `git checkout x; New-Item ${project}\\newlink\\a`], 'powershell')).toEqual([])
    expect(passing([`git checkout x & type ${project}\\newlink\\a`, `${got} & del /q t\\l\\*`, `${got} & npm --prefix t/l ci`], 'cmd')).toEqual([])
  })

  it('git이 링크를 만들지 않는 저장소(core.symlinks=false)에서는 받아 온 뒤의 새 이름을 묻지 않는다. 새로 받은 저장소는 그래도 묻는다', () => {
    const added = ['git pull && touch src/new.ts', 'git pull && npm test > log.txt 2>&1', 'git checkout x && cat newlink/a', 'git merge dev && mkdir -p out && cp src/a.ts out/a.ts', 'git pull && cp -r src dist']
    expect(passing(added)).toEqual([])
    write('.git/config', '[core]\n\tsymlinks = false\n')
    expect(asking(added)).toEqual([])
    expect(passing(['git clone https://e.com/a t && cat t/l/x', 'git clone https://e.com/a t && make -C t/l', 'git config core.symlinks true', 'git -c core.symlinks=true checkout x'])).toEqual([])
    for (const text of ['[core]\n\tsymlinks = false\n[include]\n\tpath = x\n', '[core]\n\tsymlinks = true\n', '[extensions]\n\tworktreeConfig = true\n[core]\n\tsymlinks = false\n', '[core]\n']) {
      write('.git/config', text)
      expect(run('git checkout x && cat newlink/a'), text).toBe(false)
    }
    write('.git/config')
  })

  it('흔한 것은 묻지 않는다', () => {
    const quiet = ['git pull && cat src/a.ts', 'git pull && rm -rf dist', 'git clone https://e.com/a t && rm -rf t', 'git pull && npm ci', 'git checkout -- src/a.ts && npm test > out.log', 'git clone https://e.com/a t && cd t && npm ci', 'git pull && npx prettier --write src']
    expect(asking(quiet)).toEqual([])
    expect(asking(['git pull; Get-Content src\\a.ts', 'git pull; Remove-Item dist -Recurse -Force', 'git clone https://e.com/a t; Remove-Item t -Recurse -Force', 'git pull; npm ci', 'git checkout -- src/a.ts; npm test > out.log'], 'powershell')).toEqual([])
    expect(asking(['git pull & type src\\a.ts', 'git pull & rd /s /q dist', 'git pull && npm ci'], 'cmd')).toEqual([])
  })
})

describe('판정하는 동안 앱이 멈추지 않는다', () => {
  it('맥에서 오래 걸리던 입력들이 1초 안에 끝난다', () => {
    const deep = `${'a/'.repeat(1_900)}x`
    write('deep.patch', `--- a/${deep}\n+++ b/${deep}\n`.repeat(200))
    write('big.patch', patch('src/a.ts') + ' a\n'.repeat(300_000))
    for (let index = 0; index < 4_000; index++) write(`big/f${index}`, '')
    const inputs: (readonly [string, () => unknown])[] = [
      ['깊은 패치 글', () => run(`patch -p1 <<'E'\n--- a/${deep}\n+++ b/${deep}\nE`)],
      ['깊은 패치 파일', () => run('git apply deep.patch')],
      ['sh -c 패치 600번', () => run("sh -c 'git apply big.patch'; ".repeat(600))],
      ['패치 500번', () => run('git apply big.patch; '.repeat(450))],
      ['sh -c 지우기 600번', () => run("sh -c 'rm -r big'; ".repeat(400))],
      ['지우기 900번', () => run('rm -r big; '.repeat(900))],
      ['Remove-Item 400번', () => run('Remove-Item big -Recurse; '.repeat(380), 'powershell')],
      ['alias 380번', () => run("git -c alias.x='!rm -r big' x; ".repeat(320))],
      ['빈 줄 2만 개', () => run(`sqlite3 a.db <<'E'\n${'\n'.repeat(9_000)}E`)],
      ['MCP 빈 줄 2만 개', () => tool('mcp__shell__run', { command: `sqlite3 a.db <<'E'\n${'\n'.repeat(20_000)}E` })],
      ['여러 폴더', () => run(`${'cd docs||cd src||'.repeat(10)} true; ${'rm q/w/e; '.repeat(480)}`)],
      ['여러 폴더 2', () => run(`${'cd docs||cd src/..||'.repeat(6)} true; ${Array.from({ length: 480 }, (_, at) => `rm q/w/e${at}`).join('; ')}`)],
      ['MCP 깊은 경로', () => tool('mcp__fs__delete', { paths: Array.from({ length: 5_000 }, (_, at) => `${'a/'.repeat(100)}${at}`) })],
      ['MCP 있는 깊은 경로', () => tool('mcp__fs__read', { paths: Array.from({ length: 5_000 }, (_, at) => `docs/cfg/.claude/${at}/b/c/d`) })],
      ['MCP 명령 여럿', () => tool('mcp__shell__run', { commands: Array.from({ length: 400 }, () => 'git apply big.patch; rm -r big') })]
    ]
    const slow = inputs.map(([name, judge]) => {
      const start = performance.now()
      judge()
      return [name, Math.round(performance.now() - start)] as const
    })
    // GitHub의 검사 컴퓨터는 쓰는 사람의 컴퓨터보다 두세 배 느리다
    const limit = process.env.CI ? 2500 : 1000
    expect(slow.filter(([, time]) => time > limit)).toEqual([])
  })
})
