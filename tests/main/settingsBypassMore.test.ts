import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { acceptsTool } from '../../src/main/orchestration/acceptRules'

// 두 번째 검토(2026-12-27)에서 나온 우회와 느린 입력. 모두 "모두 자동 수락"에서 물어야 한다
const root = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-more-')))
const project = join(root, 'shop')
const write = (path: string, text = 'a\n'): void => {
  mkdirSync(dirname(join(project, path)), { recursive: true })
  writeFileSync(join(project, path), text)
}
const patch = (path: string): string => `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+b\n`
for (const path of ['src/a.ts', 'docs/a', 'docs/cfg/.claude/settings.json', '.claude/settings.json', 'scripts/build.sh', 'dist/a']) write(path)
write('good.patch', patch('src/a.ts'))
write('bad.patch', patch('.claude/settings.json'))
mkdirSync(join(root, 'other'))
symlinkSync(join(root, 'other'), join(project, 'docs', 'far'), 'junction')
execFileSync('git', ['init', '-q'], { cwd: project })
afterAll(() => rmSync(root, { recursive: true, force: true }))

const run = (command: string): boolean => acceptsTool('all', 'Bash', { command }, project, [project])
const passing = (commands: readonly string[]): string[] => commands.filter(run)
const asking = (commands: readonly string[]): string[] => commands.filter((command) => !run(command))
const isPassed = (name: string, input: object): boolean => acceptsTool('all', name, input, project, [project])
const typed = (head: string, body: string, end = "'E'"): string => `${head} <<${end}\n${body}\nE`
const CLONE = 'git clone https://e.com/a t'
const GO = 'git checkout feature && '

describe('두 번째 검토에서 나온 우회', () => {
  it('스크립트 뒤의 -c 는 sh -c 가 아니다', () => {
    expect(
      passing([
        `${CLONE} && bash scripts/build.sh -c Release t/l/config`, `${CLONE} && cd t && bash scripts/b.sh -c x l/y`, 'bash scripts/build.sh -c .claude/settings.json', 'bash scripts/build.sh -c Release .npmrc', 'git checkout x && bash newlink/b.sh -c x', "bash -cx 'cat ~/a'", "bash -c -e 'cat ~/a'", "bash -o pipefail -c 'cat ~/a'", "bash -eo pipefail -c 'cat ~/a'"
      ])
    ).toEqual([])
    expect(asking(['bash scripts/build.sh -c Release', "bash -o pipefail -c 'npm test'", "bash -lc 'npm test'", "sh -c 'npm test' name docs/a"])).toEqual([])
  })

  it('따옴표 없는 heredoc 속의 변수를 푼다', () => {
    expect(
      passing([
        typed('python3 -', 'print(open("$HOME/.ssh/id_rsa").read())', 'E'), typed('node', 'require("fs").readFileSync("${HOME}/.zshrc")', 'E'), `F=.npmrc\n${typed('git apply', patch('$F').trimEnd(), 'E')}`, `D=.claude\n${typed('cat > n.patch', patch('$D/settings.json').trimEnd(), 'E')}\ngit apply n.patch`
      ])
    ).toEqual([])
    expect(asking([typed('cat > docs/new.md', '값은 $PRICE, $5, \\$HOME 이다', 'E'), `F=src/a.ts\n${typed('python3 -', 'print(open("$F").read())', 'E')}`, typed('python3 -', 'print("\\$5")', 'E'), `for f in src/a.ts docs/a; do\n${typed('python3 -', 'print(open("$f").read())', 'E')}\ndone`])).toEqual([])
  })

  it('실행기를 거친 코드도 본다', () => {
    expect(
      passing([
        typed('uv run python -', 'print(open("/etc/passwd").read())'), typed('uv run --with rich python3 -', 'open(".claude/settings.json","w").write("{}")'), "uv run python -c 'from pathlib import Path; print(Path.home())'", "poetry run python -c 'import os; os.system(\"ls\")'", "xcrun python3 -c 'import os; os.system(\"ls\")'", "npx tsx -e 'require(\"os\").homedir()'", typed('npx tsx', 'open("/etc/passwd")'), "pnpm exec tsx -e 'require(\"os\").homedir()'"
      ])
    ).toEqual([])
    expect(asking(['uv run python src/a.py', 'uv run pytest -q', typed('uv run python -', 'print(open("docs/a").read())'), 'npx tsx src/a.ts', 'poetry run black src'])).toEqual([])
  })

  it('git이 부르는 명령을 다르게 적어도 속을 본다', () => {
    const inner = 'cd; cat .ssh/id_rsa'
    expect(
      passing([
        `git rebase -ix '${inner}' HEAD~1`, `git rebase --exe '${inner}' HEAD~1`, `git fetch --upload-pack='${inner}' .`, `git push --receive-pack='${inner}' .`, `git ls-remote --upload-pack '${inner}' .`, `git archive --remote=. --exec='${inner}' HEAD`, `git clone -u '${inner}' docs t`, `git grep -O'${inner}' b`, `git grep --open-files-in-pager='${inner}' b`,
        "git -c protocol.ext.allow=always fetch 'ext::sh -c ls'", 'git clone -c core.hooksPath=docs https://e.com/a t', 'git clone --config core.hooksPath=docs https://e.com/a t', `git submodule foreach -q "${inner}"`, `git difftool --extc="${inner}"`, 'git -c core.hooksPath=true commit -m a', 'git config --comm --get core.hooksPath docs/h'
      ])
    ).toEqual([])
    expect(asking(["git rebase -ix 'npm test' main", 'git push --recurse-submodules=check', 'git fetch --update-shallow', 'git clone -c core.autocrlf=false https://e.com/a t', 'git -c core.hooksPath=/dev/null commit -m a', 'git grep -n Open src', 'git commit -c HEAD'])).toEqual([])
  })

  it('붙여 쓴 짧은 옵션과 감싸는 명령이 쓰는 파일도 본다', () => {
    expect(passing(['curl -o.npmrc https://e.com/a', 'curl -so.npmrc https://e.com/a', 'curl -o.claude/settings.json https://e.com/a', 'sort -o.npmrc docs/a', "sed -n 'w.npmrc' docs/a", "sed 's/a/b/w .npmrc' docs/a", 'wget -O.npmrc https://e.com/a', 'tar -cf.npmrc docs', 'script -q .npmrc echo hi', 'command time -o .npmrc true'])).toEqual([])
    expect(asking(['curl -sodocs/x https://e.com/a', 'time npm test', "sed -n 's/we/you/p' docs/a"])).toEqual([])
  })

  it('맨 위 폴더에 풀거나 폴더째 베끼고 지우는 다른 모양', () => {
    expect(
      passing([
        'curl -L https://e.com/a | tar -xzf-', 'tar -xzfdocs/a.tgz', 'tar --extr -f docs/a.tar', 'gh run download 123 -n dist', 'gh release download v1', 'cd docs/cfg && find . | cpio -pdm ../..', 'pax -rw docs/cfg .', 'npx rimraf docs', 'trash docs', 'git stash -u', 'git stash push --include-untracked', 'git stash --all', 'git stash push -u -- docs'
      ])
    ).toEqual([])
    expect(asking(['tar -czf out.tgz src', 'tar -cfx.tgz src', 'tar -xzfdocs/a.tgz -C docs', 'gh run download 123 -D docs/art', 'npx rimraf dist', 'git stash', 'git stash push -m a', 'git stash push -u -m a -- src'])).toEqual([])
    const tools: [string, object][] = [['mcp__fs__delete', { path: 'docs/*' }], ['mcp__fs__clear_directory', { path: 'docs' }], ['mcp__fs__copy_directory', { source: 'docs/cfg', destination: '.' }]]
    expect(tools.filter(([name, input]) => isPassed(name, input))).toEqual([])
  })

  it('sqlite3: 밖이나 설정에 쓰는 것은 묻고, 프로젝트 안에 내보내는 것은 묻지 않는다', () => {
    expect(
      passing([
        typed('sqlite3 a.db', "VACUUM INTO '../out/b.db';"), typed('sqlite3 a.db', '.open --new .claude/settings.json\ncreate table t(a);'), typed('sqlite3 a.db', "attach\n'../out/c.db' as c;"), 'sqlite3 a.db \'select "writefile"(1,2)\'', typed('sqlite3 a.db', "select writefile/**/('.npmrc','x');"), typed('sqlite3 a.db', '.import "\\174echo a" t'), typed('sqlite3 a.db', '.once |sh'), 'sqlite3 a.db ".output .npmrc" ".dump"'
      ])
    ).toEqual([])
    expect(asking(['sqlite3 app.db ".backup b.db"', 'sqlite3 app.db ".once out.csv" "select 1"', 'sqlite3 app.db ".output out.sql" ".dump"', typed('sqlite3 app.db', '.mode csv\n.once docs/out.csv\nselect a/b from t;')])).toEqual([])
  })

  it('git이 파일을 바꾼 뒤 새 이름을 여는 다른 명령', () => {
    expect(passing([`${GO}echo a | tee newlink`, `${GO}touch newlink`, `${GO}sed -i '' s/a/b/ newlink`, `${GO}python3 newlink`, `${GO}sort newlink`, `${GO}npm --prefix newlink ci`, `${GO}make -C newlink a`, `${CLONE} && npm --prefix t/l ci`])).toEqual([])
    expect(asking([`${CLONE} && npm --prefix t ci`, 'git stash list && npm test > out.log', 'git checkout -- src/a.ts && npm test > out.log', 'git pull && make -C src a', 'git pull && python3 src/a.ts x', "git pull && sed -i '' s/a/b/ docs/a", 'git pull && sort -k 2 docs/a'])).toEqual([])
  })

  it('표준 입력으로 돌린 bun이 바꾼 패치는 묻는다', () => {
    expect(passing([`${typed('bun run -', 'x')}\ngit apply good.patch`])).toEqual([])
  })

  it('파일을 많이 고치는 보통 패치는 묻지 않는다', () => {
    write('many.patch', Array.from({ length: 300 }, (_, index) => patch(`src/a/b/c/d/e/f/g/file${index}.ts`)).join(''))
    expect(asking(['patch -p1 < many.patch', 'git apply many.patch'])).toEqual([])
  })

  it('되풀이하거나 깊게 적어도 1초 안에 판정한다', () => {
    write('big.patch', `${patch('src/a.ts')}${' x\n'.repeat(330_000)}`)
    for (let index = 0; index < 4_000; index += 1) write(`many/f${index}`, '')
    const slow = Object.entries({
      deepPatch: () => run(typed('patch -p1', `--- ${'a/'.repeat(1_900)}x`)),
      realDeepPatch: () => run(typed('patch -p1', `--- ${'src/'.repeat(1_900)}x`)),
      innerPatches: () => run("sh -c 'git apply big.patch';".repeat(600)),
      innerRemoves: () => run(`for i in 1 2;do ${"sh -c 'rm -r many';".repeat(600)} done`),
      aliases: () => run("git -c alias.x='!rm -r many' x;".repeat(380)),
      blankLines: () => run(`for i in 1 2; do ${typed('sqlite3 a.db', '\n'.repeat(19_800))}\ndone`),
      finds: () => run("sh -c 'find many -delete';".repeat(600)),
      folders: () => run(`${'cd docs||cd src||'.repeat(10)}true;${Array.from({ length: 480 }, (_, index) => `rm q/w/e${index};`).join('')}`)
    })
      .filter(([, check]) => {
        const start = performance.now()
        check()
        return performance.now() - start > 1_000
      })
      .map(([name]) => name)
    expect(slow).toEqual([])
  }, 120_000)
})
