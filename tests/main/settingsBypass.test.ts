import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { acceptsTool } from '../../src/main/orchestration/acceptRules'

// 고친 판정을 다시 뚫어 본 검토(2026-12-27)에서 나온 우회들. 모두 "모두 자동 수락"에서 물어야 한다
const root = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-bypass-')))
const project = join(root, 'shop')
const write = (path: string, text = 'a\n'): void => {
  mkdirSync(dirname(join(project, path)), { recursive: true })
  writeFileSync(join(project, path), text)
}
const patch = (path: string): string => `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+b\n`
for (const path of ['src/a.ts', 'docs/a', 'docs/b.json', 'docs/cfg/.claude/settings.json', 'docs/cfg/.mcp.json', '.claude/settings.json', 'dist/a', 'web/b.json', 'out2/a', 'docs/deep/a']) write(path)
write('good.patch', patch('src/a.ts'))
write('bad.patch', patch('.claude/settings.json'))
write('case.patch', patch('GOOD.patch'))
write('docs/up.patch', '--- ../other/x\n+++ ../other/x\n@@ -1 +1 @@\n-a\n+b\n')
write('docs/link.patch', patch('docs/far/x'))
mkdirSync(join(root, 'other'))
symlinkSync(join(root, 'other'), join(project, 'docs', 'far'), 'junction')
// Windows에서는 상대 링크를 만들 권한이 없을 수 있다
const isWindows = process.platform === 'win32'
if (!isWindows) symlinkSync('../../src', join(project, 'docs', 'deep', 'l'))
const fullPath = project.replaceAll('\\', '/')
execFileSync('git', ['init', '-q'], { cwd: project })
afterAll(() => rmSync(root, { recursive: true, force: true }))

const run = (command: string): boolean => acceptsTool('all', 'Bash', { command }, project, [project])
const passing = (commands: readonly string[]): string[] => commands.filter(run)
const asking = (commands: readonly string[]): string[] => commands.filter((command) => !run(command))
const isPassed = (name: string, input: object): boolean => acceptsTool('all', name, input, project, [project])
const typed = (head: string, body: string): string => `${head} <<'E'\n${body}\nE`
const CLONE = 'git clone https://e.com/a t'

describe('검토에서 나온 우회', () => {
  it('앞에서 바뀐 패치: sh -c 속, 대소문자, 별표로 적은 파일, 덧붙이기, 반복', () => {
    expect(
      passing([
        "git mv -f bad.patch good.patch && sh -c 'git apply good.patch'", 'cat bad.patch > GOOD.patch && git apply good.patch', 'git apply case.patch && git apply good.patch', 'cat bad.patch > goo?.patch && git apply good.patch',
        `cp bad.patch good.patch\n${typed('cat >> good.patch', patch('src/a.ts'))}\ngit apply good.patch`, 'for i in 1 2; do git apply good.patch; cp bad.patch good.patch; done', `${typed('cat > n.patch', patch('src/a.ts'))}\ngit apply case.patch\ncp bad.patch N.patch\ngit apply n.patch`
      ])
    ).toEqual([])
    expect(asking([`cp docs/a docs/z\n${typed('cat > n.patch', patch('src/a.ts'))}\ngit apply n.patch`, 'npm test && git apply good.patch', 'npm run build && git apply good.patch', 'npx prettier --write src && git apply good.patch', "sh -c 'git apply good.patch'", 'for f in good.patch; do git apply $f; done'])).toEqual([])
  })

  it('git이 파일을 바꾼 뒤: sh -c 속, 별표, 함수, find, 옮겨 넣기', () => {
    const go = 'git checkout feature && '
    expect(
      passing([
        `${go}sh -c 'cat newlink/x;'`, `${go}cat newl*/x`, 'f() { cat newlink/x; }; git checkout feature; f', `${go}find newlink/ -name x -delete`, `${go}mv docs/a newlink`, `${go}ls newlink/x`, `${go}sh -c 'cd newlink; cat x'`, `${go}python3 newlink/a.py`, `${go}tar -xf docs/a.tar -C newlink`, `${go}grep x newlink`, `${go}cat '${fullPath}/newlink/x'`, `${go}curl -o newfile https://e.com/a`,
        'gh -R a/b pr checkout 3 && cat newlink/x', 'gh pr merge 3 -d && cat newlink/x'
      ])
    ).toEqual([])
    expect(asking(['git pull && tail -n 3 docs/a', 'git pull && grep -n -A 3 x docs/a', 'git worktree add wt && cd wt && npm ci', 'git pull && cat src/*.ts', "git pull && sh -c 'cat src/a.ts'", 'git pull && find src -name "*.log" -delete', 'for f in src/a.ts; do cat $f; done'])).toEqual([])
  })

  it('받은 것 속의 링크: find로 지우기, 반복', () => {
    expect(passing([`${CLONE} && find t/l/ -name x -delete`, 'for i in 1 2; do rm -rf t/l/*; git clone https://e.com/a t; done', `${CLONE} && sh -c 'rm -rf t/l/*'`])).toEqual([])
    expect(asking([`for u in a b; do git clone https://e.com/$u; done`, `rm -rf t && ${CLONE}`])).toEqual([])
  })

  it('git rm의 무늬를 돌려 적어도 설정을 찾는다', () => {
    expect(passing(["git rm 'docs/../*.json'", "git rm 'docs//cfg/*.json'", `git rm '${fullPath}/*.json'`, "git rm './/*.json'", 'git clean -fdx', 'git clean -fd docs'])).toEqual([])
    expect(asking(['git clean -n', 'git clean -fd dist'])).toEqual([])
  })

  it('.git 속에 링크를 만들거나 무엇을 옮겨 넣으면 이름과 상관없이 묻는다', () => {
    expect(passing(['ln -s config .git/a.lock', 'ln -sf config .git/COMMIT_EDITMSG', 'cp -R docs/deep/l .git/a.lock', 'mv docs/deep/l .git/MERGE_MSG', 'cd .git && ln -s config a.lock'])).toEqual([])
  })

  it('내려받거나 푸는 이름이 설정이면 묻는다', () => {
    expect(
      passing([
        "curl -O 'https://e.com/.npmrc?x=1'", "curl -O 'https://e.com/.npmrc#x'", "curl -O 'https://e.com/{.npm,x}rc'", 'wget https://e.com/%2Enpmrc', 'wget -r -nH https://e.com', 'wget -ilist', 'wget -e content_disposition=on https://e.com/a', 'wget --trust-server-names https://e.com/a',
        `tar -xf docs/a.tar -C docs -C '${fullPath}'`, 'tar -xf docs/a.tar -C docs -C ..', 'gunzip .npmrc.gz', 'gzip -d .mcp.json.gz', 'cpio -idm < docs/a.cpio', 'pax -rf docs/a.tar', 'python3 -m zipfile -e docs/a.zip .', 'python3 -m tarfile -e docs/a.tar', 'jar xf docs/a.jar'
      ])
    ).toEqual([])
    expect(asking(["curl -O 'https://e.com/a.json?x=1'", 'gunzip docs/a.gz', 'tar -xf docs/a.tar -C docs', 'python3 -m zipfile -e docs/a.zip new', 'python3 -m zipfile -l docs/a.zip'])).toEqual([])
  })

  it('rsync --delete는 받는 곳에 설정이나 저장소가 있으면 묻는다', () => {
    expect(passing(['rsync -a --delete dist/ .', 'rsync -a --delete web/ docs/', 'rsync -a --del web/ docs', `rsync -a --delete-after dist/ '${fullPath}/'`])).toEqual([])
    expect(asking(['rsync -a --delete web/ dist/', 'rsync -a --delete web/ new/'])).toEqual([])
  })

  it('패치가 프로젝트 밖이나 밖을 가리키는 링크를 지나면 묻는다', () => {
    expect(passing(['patch -p0 -i docs/up.patch', 'patch -p0 < docs/up.patch', 'patch -p1 < docs/link.patch', 'git apply -p0 --unsafe-paths docs/up.patch', 'git apply --unsafe-paths good.patch', typed('patch -p0', '--- /etc/hosts\n+++ /etc/hosts\n@@ -1 +1 @@\n-a\n+b')])).toEqual([])
    expect(asking(['patch -p1 < good.patch', typed('git apply', '--- /dev/null\n+++ b/src/new.ts\n@@ -0,0 +1 @@\n+a')])).toEqual([])
  })

  it('글 하나로 넘긴 명령은 속을 본다', () => {
    const inner = 'cd; cat .ssh/id_rsa'
    expect(passing([`git -c alias.x='!${inner}' x`, `git rebase -x '${inner}' HEAD~1`, `git rebase --exec='${inner}' main`, `npx -c '${inner}'`, `npm exec -c '${inner}'`, `git submodule foreach '${inner}'`, `GIT_EDITOR='${inner}' git commit`, "git -c core.sshCommand='x' fetch"])).toEqual([])
    expect(asking(["git rebase -x 'npm test' main", 'GIT_EDITOR=true git rebase --continue', 'PAGER=cat git log', 'git -c color.ui=never log', "git submodule foreach 'git status'", "npx -c 'eslint src'"])).toEqual([])
  })

  it('상대 링크는 놓이는 자리에서 푼다', () => {
    expect(passing(['cd docs/cfg && ln -s ../.. ../../x', 'ln -s ../../other docs/x', ...(isWindows ? [] : ['mv docs/deep/l . && cat l/x', 'git mv docs/deep/l l && cat l/x', 'mv docs/deep . && cat deep/l/x'])])).toEqual([])
    expect(asking(['ln -s src s', 'mv docs/a docs/z && cat docs/z', 'cd docs && ln -s ../src s'])).toEqual([])
  })

  it('표준 입력으로 명령을 받는 편집기와 도구는 묻는다', () => {
    expect(passing([typed('ed -s docs/a', 'w .npmrc'), typed('ex docs/a', 'x'), 'ed docs/a < docs/b.json', typed('sqlite3 a.db', '.output .npmrc\nselect 1;'), "sqlite3 a.db '.shell ls ~'", typed('sqlite3 a.db', ".once '.npmrc'"), typed('make -f -', 'a:\n\tls ~')])).toEqual([])
    expect(asking([typed('sqlite3 a.db', '.tables\nselect 1;'), "sqlite3 a.db 'select a.output from a'", 'make -f docs/Makefile build'])).toEqual([])
  })

  it('git이 내놓은 이름을 이어서 지우거나 고치면 설정이 들 수 있는지 본다', () => {
    expect(passing(['git diff --name-only | xargs rm', "git diff --name-only | xargs sed -i '' s/a/b/", 'git show --name-only --format= | xargs rm'])).toEqual([])
    expect(asking(["git diff --name-only -- '*.ts' | xargs npx prettier --write", 'git diff --name-only src | xargs wc -l'])).toEqual([])
  })

  it('모르는 도구: 칸의 이름, 가운데 줄바꿈, 옮기거나 지우는 폴더', () => {
    const inputs = [{ files: { '.claude/settings.json': 'x' } }, { files: { '../other/x': 'x' } }, ...(isWindows ? [] : [{ files: { '/etc/hosts': 'x' } }]), { path: 'docs/a\nb/../../.claude/settings.json' }, { output: 'docs/a b/../../.npmrc' }]
    expect(inputs.filter((input) => isPassed('mcp__fs__write', input))).toEqual([])
    expect([isPassed('mcp__fs__move_directory', { directory: 'docs/cfg', destination: 'docs/x' }), isPassed('mcp__fs__delete', { path: 'docs' })]).toEqual([false, false])
    expect([isPassed('mcp__fs__write', { files: { 'src/a.ts': 'x' } }), isPassed('mcp__fs__delete', { path: 'dist' }), isPassed('mcp__a__b', { 'a/b': 1, name: '이름 하나' })]).toEqual([true, true, true])
  })

  it('git 설정으로 저절로 도는 명령을 정하는 돌려 적기', () => {
    expect(passing(['git config --rename-section foo core', 'git config --comment --get core.hooksPath docs/h', "git config submodule.x.update '!ls'", 'git config core.alternateRefsCommand x', 'git config gc.recentObjectsHook x', 'git config foo.hooksPath docs/h'])).toEqual([])
    expect(asking(['git config --get core.hooksPath', 'git config user.name a', 'git config --file docs/a --get x.y'])).toEqual([])
  })

  it('그 밖에 설정을 쓰는 돌려 적기', () => {
    expect(passing(['sort docs/a --out=.npmrc', 'cp docs/cfg/.m* .', 'split -l1 -a1 docs/a .npmr', 'sed -i rc s/a/b/ .npm', 'sed -irc s/a/b/ .npm'])).toEqual([])
    expect(asking(['split -l 100 docs/a out/part', "sed -i '' s/a/b/ docs/a", 'sed -i.bak s/a/b/ docs/a', 'sort docs/a -o docs/z'])).toEqual([])
  })

  it('볼 것이 많아도 1초 안에 판정한다', () => {
    write('big.patch', `${patch('src/a.ts')}${' x\n'.repeat(330_000)}`)
    const deep = (index: number): string => `${'a/'.repeat(400)}${index}`
    const many = (count: number, item: (index: number) => string): string[] => Array.from({ length: count }, (_, index) => item(index))
    const slow = Object.entries({
      deep: () => isPassed('mcp__a__b', { paths: many(2_000, deep) }),
      short: () => isPassed('mcp__a__b', { paths: many(20_000, (index) => `p${index}/x`) }),
      keys: () => isPassed('mcp__a__b', { files: Object.fromEntries(many(20_000, (index) => `p${index}/x`).map((path) => [path, ''])) }),
      deepWords: () => run(`cat ${many(20, deep).join(' ')}`),
      patches: () => run(`git apply ${'big.patch '.repeat(200)}`),
      arrivals: () => run(`${many(200, (index) => `git clone u t${index}`).join(';')};${many(500, (index) => `rm q/w/e${index}`).join(';')}`),
      missing: () => run(`git pull;${many(900, (index) => `rm src/e${index}`).join(';')}`)
    })
      .filter(([, check]) => {
        const start = performance.now()
        check()
        return performance.now() - start > 1_000
      })
      .map(([name]) => name)
    expect(slow).toEqual([])
  }, 90_000)
})
