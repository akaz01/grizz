import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { acceptsTool } from '../../src/main/orchestration/acceptRules'

// "모두 자동 수락"의 빈틈 (2026-12-27): 이름을 돌려 적은 설정, .git 속의 파일, 같은 줄의 앞에서 바뀐 것, 판정이 느려지는 글
const root = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-gaps-')))
const project = join(root, 'shop')
const write = (path: string, text = 'a\n'): void => {
  mkdirSync(dirname(join(project, path)), { recursive: true })
  writeFileSync(join(project, path), text)
}
const patch = (path: string): string => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+b\n`
for (const path of ['src/a.ts', 'docs/a', 'docs/b.json', 'docs/cfg/.claude/settings.json', '.claude/settings.json', 'dist/a', 'web/b.json']) write(path)
write('good.patch', patch('src/a.ts'))
write('bad.patch', patch('.claude/settings.json'))
write('next.patch', patch('good.patch'))
write('docs/good.patch', patch('src/a.ts'))
execFileSync('git', ['init', '-q'], { cwd: project })
afterAll(() => rmSync(root, { recursive: true, force: true }))

const run = (command: string): boolean => acceptsTool('all', 'Bash', { command }, project, [project])
const passing = (commands: readonly string[]): string[] => commands.filter(run)
const asking = (commands: readonly string[]): string[] => commands.filter((command) => !run(command))
const isPassed = (name: string, input: object): boolean => acceptsTool('all', name, input, project, [project])
const CLONE = 'git clone https://e.com/a t'

describe('모두 자동 수락의 빈틈', () => {
  it('받는 이름이 설정이면 묻는다', () => {
    expect(
      passing([
        'curl -O https://e.com/.npmrc', 'curl --output-dir docs -O https://e.com/.mcp.json', 'curl -OJ https://e.com/a', 'curl -sLOJ https://e.com/a', "curl -o '.npm#1' 'https://e.com/[r-r]c'", "curl -O 'https://e.com/.npm[r-r]c'", 'curl -K docs/a', 'wget --content-disposition https://e.com/a', 'wget -i docs/a',
        'git clone https://e.com/x/.claude.git', 'git clone https://e.com/x/.claude.git/', 'git clone "https://e.com/x/ .claude.git"', 'git clone docs/.claude.bundle', 'git submodule add https://e.com/x/.claude.git', 'gh repo clone me/.claude.git', 'gh repo fork me/.claude.git --clone', 'cd docs/cfg && cp --parents .claude/settings.json ../..'
      ])
    ).toEqual([])
    expect(asking(['curl -O https://e.com/a.json', 'curl -s https://e.com/a -o docs/c', 'wget https://e.com/a', 'git clone https://e.com/a.git', 'gh repo clone me/a', 'cp docs/a src/a'])).toEqual([])
  })

  it('읽는 것처럼 적어도 쓰는 자리가 설정이면 묻는다', () => {
    expect(passing(['cat docs/b.json | uniq - .claude/settings.json', 'uniq 1 .npmrc', 'python3 -m json.tool 1 .claude/settings.json', 'cat docs/b.json | python3 -m json.tool - .claude/settings.json', 'npx vitest run --outputFile .claude/settings.json --exclude .claude/settings.json'])).toEqual([])
    expect(asking(['cat .npmrc | uniq -', 'cat .claude/settings.json | python3 -m json.tool -', 'uniq -c .npmrc'])).toEqual([])
  })

  it('.git 안은 괜찮은 이름만 빼고 묻는다', () => {
    expect(
      passing([
        'echo ../docs/g > .git/commondir', 'echo x > .git/rebase-merge/git-rebase-todo', "sed -i '' s/a/b/ .git/rebase-merge/git-rebase-todo", 'cp docs/a .git/sequencer/todo', 'echo a > .git/HEAD', 'cp docs/a .git/objects/info/alternates',
        'find . -name HEAD -exec cp docs/a {} +', "find .git -name 'con*' -delete"
      ])
    ).toEqual([])
    expect(asking(['rm -f .git/index.lock', 'rm .git/HEAD.lock', 'rm -f .git/refs/heads/a.lock', 'cat .git/HEAD', 'ls .git', 'echo a > .git/COMMIT_EDITMSG', "find . -name '*.ts' -delete", "find .git -name '*.lock' -delete"])).toEqual([])
  })

  it('폴더째 지우거나 옮기는 것 속에 설정이 있으면 묻는다', () => {
    expect(
      passing([
        "git rm '*.json'", "git rm 'docs/*'", "git rm -r ':(top).claude'", "git rm -r ':/docs'", 'git rm -rf .', 'git rm -r docs/cfg', 'git -C docs rm -r cfg', 'git rm --pathspec-from-file=docs/a', 'git mv docs/cfg docs/x', 'git mv docs web', 'mv docs/cfg docs/x', 'mv docs/c* web', 'rm -rf docs/cfg', 'rm -r docs', 'cd docs && git rm -r .'
      ])
    ).toEqual([])
    expect(asking(["git rm 'src/*.ts'", "git rm 'web/*.json'", 'git rm src/a.ts', 'git rm -r web', 'git rm -r --cached .', 'git mv docs/a docs/z', 'git mv web web2', 'mv web web2', 'rm -rf dist', 'rm -rf dist node_modules', 'rm -f docs/a'])).toEqual([])
  })

  it('같은 줄의 앞에서 바뀌었을 수 있는 패치는 묻는다', () => {
    expect(
      passing([
        'git mv -f bad.patch good.patch && git apply good.patch', 'cp docs/good.patch . && git apply good.patch', 'cp -t . docs/good.patch && git apply good.patch', 'git diff HEAD~1 HEAD --output=good.patch && git apply good.patch', 'git stash && git apply good.patch', 'git checkout x && git apply good.patch', 'git pull; git apply good.patch',
        'git apply next.patch && git apply good.patch', `cat > n.patch <<'E'\n${patch('src/a.ts')}E\ncp docs/x/n.patch .\ngit apply n.patch`
      ])
    ).toEqual([])
    expect(asking(['git apply --check good.patch && git apply good.patch', 'git apply docs/good.patch && git apply good.patch', 'git status && git apply good.patch', 'mkdir -p out && git apply good.patch', 'git add -A && git commit -m a && git apply good.patch', 'git apply good.patch && npm test'])).toEqual([])
  })

  it('방금 받은 것 속의 폴더를 지나는 경로는 묻고, 받은 폴더 자체는 묻지 않는다', () => {
    expect(
      passing([`${CLONE} && rm -rf t/l/*`, `${CLONE} && mkdir t/l/x`, `${CLONE} && rm -rf t/l/x`, `${CLONE} && rm -rf t/l/`, `${CLONE} && rmdir t/l/x`, `${CLONE} && cd t/l && rm -rf x`, `${CLONE} && cd t && cd l && rm x`, `${CLONE} && cd t && rm -rf l/x`, `${CLONE} && git -C t/l mv a b`])
    ).toEqual([])
    expect(asking([`${CLONE} && rm -rf t`, `${CLONE} && rm -rf t/l`, `${CLONE} && rm -rf t/x.txt`, `${CLONE} && mkdir t/x`, `${CLONE} && cd t && npm install`, `${CLONE} && ls t/src`, `${CLONE} && cd t && git checkout feat/x`])).toEqual([])
  })

  it('git이 파일을 바꾼 뒤, 지금 없는 폴더를 지나는 경로는 묻는다', () => {
    expect(
      passing([
        'git checkout feature && cat newlink/secret.txt', 'git switch feature; cat newlink/secret.txt', 'git pull && echo a > newlink/x', 'git merge x && rm -rf newlink/x', 'git stash pop && cp newlink/a docs', 'gh pr checkout 3 && cat newlink/a', "sh -c 'git checkout x' && cat newlink/a", 'git checkout feature && cd newlink && cat a', 'git checkout feature && cat newlink',
        "git checkout feature && node -e \"require('fs').readFileSync('newlink/a')\""
      ])
    ).toEqual([])
    expect(
      asking([
        'git pull && cat src/a.ts', 'git pull && rm -rf dist', 'git pull && rm -rf build', 'git checkout -b new && mkdir -p a/b && echo x > a/b/c', 'git pull && npm run build', 'git checkout main && git pull && git checkout -b feat/x', "git pull && sed -n '/x/y/p' src/a.ts", 'git pull && grep -rn a/b src', 'git status && cat no/file', "git pull && awk '/^## 2026/{n++} n==1' docs/a | cut -c1-900", "git pull && sed -i '' 's/a b/c·d/; s/e/f(g)/' docs/a", "git pull && sed -n '/맥 확인/,$p' docs/a", "git pull && python3 - <<'EOF'\np='docs/a'; s=open(p).read()\nnew='''## 쪽 수 46/59, mac-us/x 와 open·OWE'''\nEOF", 'git restore --staged src/a.ts && cat no/file', 'git pull && ls src'
      ])
    ).toEqual([])
  })

  it('모르는 도구의 경로는 길게 돌려 적거나 줄바꿈, 빈칸이 있어도 본다', () => {
    const paths = [`${'./'.repeat(200)}.claude/settings.json`, '.claude/settings.json\n', 'docs/a b/../../.claude/settings.json', 'docs/a b/../../../other/k']
    expect(paths.filter((path) => isPassed('mcp__fs__write_file', { path }))).toEqual([])
    expect([isPassed('mcp__fs__write_file', { path: 'docs/a b.md' }), isPassed('mcp__notes__add', { text: '설정은 .claude/settings.json 에 있다' })]).toEqual([true, true])
  })

  it('컴퓨터 전체의 연결을 만드는 내장 명령은 같은 이름의 스크립트가 있어도 묻는다', () => {
    write('package.json', '{"scripts":{"setup":"echo a","link":"echo a"}}')
    expect(passing(['pnpm setup', 'pnpm link', 'yarn link', 'pnpm link ../x'])).toEqual([])
    expect(asking(['pnpm run setup', 'npm run link'])).toEqual([])
  })

  it('일부러 길게 적은 글도 1초 안에 판정한다', () => {
    const timed = (check: () => unknown): number => {
      const start = performance.now()
      check()
      return performance.now() - start
    }
    write('dots.patch', `--- a/${'.'.repeat(200_000)}x\n+++ b/a\n`)
    for (let index = 0; index < 4_000; index += 1) write(`many/f${index}`, '')
    const dots = `${'.'.repeat(200_000)}x`
    const commas = `{${','.repeat(150_000)}`
    const globs = (shape: (index: number) => string): string => Array.from({ length: 300 }, (_, index) => shape(index)).join(' ')
    const slow = Object.entries({
      patch: () => run('git apply dots.patch'),
      dots: () => isPassed('mcp__fs__write_file', { path: dots }),
      autoDots: () => acceptsTool('auto', 'Read', { file_path: dots }, project, [project]),
      commas: () => [isPassed('mcp__fs__write_file', { path: commas }), isPassed('mcp__a__run', { command: commas }), isPassed('Glob', { pattern: commas }), acceptsTool('auto', 'Glob', { pattern: commas }, project)],
      globs: () => run(`rm ${globs((index) => `many/*${index}`)}`),
      dotGlobs: () => run(`cat ${globs((index) => `many/.*${index}`)}`),
      autoGlobs: () => acceptsTool('auto', 'Bash', { command: `cat ${globs((index) => `many/f${index % 10}*${index}`)}` }, project, [project]),
      copies: () => run(`cp -r ${'many '.repeat(1_000)}out`),
      removes: () => run(`rm -rf ${'many '.repeat(1_000)}`),
      removesGit: () => run(`git rm -r ${globs((index) => `'many/*${index}'`)}`)
    })
      .filter(([, check]) => timed(check) > 1_000)
      .map(([name]) => name)
    expect(slow).toEqual([])
  }, 60_000)
})
