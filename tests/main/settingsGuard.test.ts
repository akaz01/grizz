import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { acceptsTool } from '../../src/main/orchestration/acceptRules'

// "모두 자동 수락"에서도 묻는 것: 링크 너머로 프로젝트 밖을 베끼거나 읽기, 묻는 규칙이나 저절로 도는 명령을 정하는 설정 고치기
const root = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-settings-')))
const project = join(root, 'shop')
const write = (path: string, text = 'a\n'): void => {
  mkdirSync(dirname(join(project, path)), { recursive: true })
  writeFileSync(join(project, path), text)
}
const patch = (path: string, extra = ''): string => `diff --git a/${path} b/${path}\n${extra}--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+b .claude\n`
mkdirSync(join(root, 'other'))
writeFileSync(join(root, 'other', 'k.txt'), 'KEY')
for (const path of ['src/a.ts', 'docs/a', 'docs/b.json', 'docs/cfg/.claude/settings.json', '.claude/settings.json', 'lib/a.ts']) write(path)
mkdirSync(join(project, 'd2'))
symlinkSync(join(root, 'other'), join(project, 'd2', 'out'), 'junction')
mkdirSync(join(project, 'far'))
symlinkSync(join(project, 'd2'), join(project, 'far', 'near'), 'junction')
symlinkSync(join(project, 'src'), join(project, 'lib', 'src'), 'junction')
write('good.patch', patch('src/a.ts'))
write('bad.patch', patch('.claude/settings.json'))
write('octal.patch', patch('"\\056claude/settings.json"'))
write('link.patch', patch('src/l', 'new file mode 120000\n'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const run = (command: string): boolean => acceptsTool('all', 'Bash', { command }, project, [project])
const passing = (commands: readonly string[]): string[] => commands.filter(run)
const asking = (commands: readonly string[]): string[] => commands.filter((command) => !run(command))

describe('모두 자동 수락에서도 묻는 것', () => {
  it('폴더 안의 링크를 따라 프로젝트 밖을 베끼거나 읽는 명령은 묻는다', () => {
    const commands = [
      'cp -r ./{docs,d2} out', 'cp -r d2 out', 'cp -r d2/ out', 'cp -r far out', 'cp -RL d2 out', 'cp -r . out', 'cp -r d* out', 'rsync -aL d2/ out', 'rsync -a --copy-links d2/ out',
      'tar -chf a.tar d2', 'tar chf a.tar d2', 'zip -qr a.zip d2', 'grep -R KEY d2', 'grep -RnI KEY', 'rg -L KEY', 'rg --follow KEY d2', 'find -L . -name k.txt', 'diff -r d2 docs', 'env cp -r d2 out', 'cd d2 && cp -r . ../out'
    ]
    expect(passing(commands)).toEqual([])
  })

  it('링크를 그대로 두거나, 링크가 프로젝트 안을 가리키면 묻지 않는다', () => {
    expect(asking(['cp -r src out', 'cp -r lib out', 'cp -R d2 out', 'cp -a d2 out', 'rsync -a d2/ out', 'tar -czf a.tgz d2', 'zip -qry a.zip d2', 'grep -r KEY d2', 'grep -R KEY src', 'rg KEY', 'cp src/a.ts out.ts', 'cp -r dist out'])).toEqual([])
  })

  it('AI의 설정, npm 설정, git의 설정과 hook을 고치는 명령은 묻는다', () => {
    const commands = [
      'git -C .claude apply good.patch', 'git -C .claude mv -f x.json settings.json', 'uniq docs/b.json .claude/settings.json', 'cp -rt . docs/a docs/cfg/.', 'cp -R docs/cfg/. .', 'echo {} > .claude/settings.json', 'cp docs/b.json .claude/', 'cp docs/b.json .CLAUDE/settings.json',
      'cd .claude && cp ../docs/b.json settings.json', 'mkdir -p .codex && touch .codex/hooks.json', 'tee .mcp.json < docs/b.json', 'sed -i "" s/a/b/ .claude/settings.json', 'sort -o .claude/settings.json docs/a', 'cp docs/b.json .cl*/settings.json', 'ln -s .claude c', 'jq . docs/b.json > .claude/x.json',
      'echo global=true > .npmrc && npm i x', 'echo "prefix=/x" >> .npmrc; npm i x', 'sed -i "" s/a/b/ .git/config', 'cp docs/a .git/hooks/pre-commit', 'git config core.hooksPath x', 'git config alias.x "!ls"', `node -e "require('fs').writeFileSync('.claude/settings.json', '{}')"`, `python3 - <<'EOF'\nopen('.claude/settings.json','w')\nEOF`
    ]
    expect(passing(commands)).toEqual([])
  })

  it('설정을 읽기만 하거나 이름만 말하는 명령은 묻지 않는다', () => {
    const commands = [
      'cat .claude/settings.json', 'ls .claude', 'grep -rn a .claude', 'cat .claude/settings.json | jq .', 'sed -n 1,20p .claude/settings.json', 'git diff .claude/settings.json', 'git add .claude', 'git commit -m "chore: .claude/settings.json"', 'echo .claude', 'cat .npmrc',
      'git config user.name a', 'git config --get core.hooksPath', 'uniq docs/a', 'touch .gitignore', 'rm -f .git/index.lock', 'cp docs/a .github', 'cat > docs/x.md <<\'EOF\'\n.claude/settings.json\nEOF', 'mkdir -p .claude/worktrees/a'
    ]
    expect(asking(commands)).toEqual([])
  })

  it('패치는 무엇을 고치는지 보고, 메일로 된 패치는 늘 묻는다', () => {
    expect(passing(['git apply bad.patch', 'git apply octal.patch', 'git apply link.patch', 'git apply none.patch', 'cat bad.patch | git apply', 'git am good.patch', 'patch -p1 < bad.patch', 'patch -p1 -i bad.patch', 'git apply --directory=.claude good.patch', `git apply <<'EOF'\n${patch('.claude/settings.json')}EOF`])).toEqual([])
    expect(asking(['git apply good.patch', 'git apply --check good.patch', 'patch -p1 < good.patch', `git apply <<'EOF'\n${patch('src/a.ts')}EOF`])).toEqual([])
  })

  it('방금 받아 온 것 속의 파일은 무엇인지 모르니 묻는다', () => {
    expect(passing(['git clone https://e.com/a tmp1 && cp -r tmp1/. .', 'git clone https://e.com/a tmp1; cat tmp1/a', 'tar -C src -xf a.tar && cat src/x', 'unzip a.zip && cp -R x/. .', 'gh repo clone a/b t && cat t/a'])).toEqual([])
    expect(asking(['git clone https://e.com/a tmp1', 'git clone https://e.com/a tmp1 && cd tmp1 && npm install', 'tar -xf a.tar -C src && ls', 'git pull && cat src/a.ts'])).toEqual([])
  })

  it('받아 온 뒤에는 이름을 모르는 명령, 다시 보내기(>), 코드, 이어 받은 이름으로도 열지 못한다', () => {
    const got = 'git clone https://e.com/a t && '
    expect(passing([`${got}echo x > t/a`, `${got}find t -name "*.md" | xargs cat`, `${got}node -e "require('fs').readFileSync('t/a')"`, `${got}nl t/a`, `${got}touch t/a`, 'npx degit a/b t && cat t/a', "sh -c 'git clone https://e.com/a t' && cat t/a", 'git submodule add https://e.com/a v && cat v/a', 'mv d2 d3 && cp -r d3 out', 'mv d2 d3 && cat d3/out/k.txt', 'cp -R d2 d3 && cat d3/out/k.txt'])).toEqual([])
    expect(asking([`${got}ls t`, 'mv docs/a docs/c && cat docs/c', 'cp src/a.ts src/b.ts && cat src/b.ts'])).toEqual([])
  })

  it('압축은 프로젝트 맨 위에 바로 풀 때만 묻는다', () => {
    expect(passing(['tar -xzf a.tgz', 'unzip -o a.zip', 'curl -sL https://e.com/a | tar xz', 'tar -cf - -C docs/cfg . | tar -xf -', 'npx degit a/b . --force', 'cd src && tar -xf a.tar -C ..'])).toEqual([])
    expect(asking(['mkdir -p new && tar -xzf a.tgz -C new', 'unzip -q a.zip -d new', 'tar -tzf a.tgz', 'unzip -l a.zip', 'npx degit a/b web2', 'cd src && tar -xf a.tar'])).toEqual([])
  })

  it('찾은 파일을 이어서 고치거나 열면, 찾을 수 있는 파일을 본다', () => {
    expect(passing(["find .claude -name '*.json' | xargs sed -i '' s/ask/allow/", "grep -rl ask . | xargs sed -i '' 's/ask/allow/g'", 'ls .claude/*.json | xargs rm', 'find . -name settings.json -exec cp docs/b.json {} \\;', 'find . -name settings.json -delete', 'find d2 | xargs cat', 'find . -name "*ut" -exec cat {} +'])).toEqual([])
    expect(asking(["find . -name '*.ts' | xargs sed -i '' s/a/b/", "grep -rl a src | xargs sed -i '' s/a/b/", "grep -rl --include='*.ts' a . | xargs sed -i '' s/a/b/", 'find . -name "*.log" -delete', 'find . -name "*.ts" -exec wc -l {} +', "find . -type f -name '*.md' | xargs cat", "rg -l a | xargs sed -i '' s/a/b/", 'find .claude -name "*.json" | xargs cat'])).toEqual([])
  })

  it('find의 조건과 빼는 옵션을 거꾸로 읽지 않는다', () => {
    const swap = "sed -i '' s/a/b/"
    expect(
      passing([
        `find . -name '*.json' -not -name .claude -exec ${swap} {} +`, `find . -name '*.json' -not -path './.claude' -exec ${swap} {} +`, `find . -type f ! \\( -name '*.ts' -o -name '*.md' \\) -not -path './.git/*' -exec ${swap} {} +`,
        `find . -type f -not -path './.claude/*' -name '*.ts' -o -name '*.json' -exec ${swap} {} +`, `find . -name '*.ts' -exec wc -l {} \\; -o -name '*.json' -exec ${swap} {} \\;`, 'find . ! -type d -exec cat {} +', 'find d2 -not -type d -exec cat {} +', "find . -name .claude -type f -prune -o -name '*.json' -delete",
        `grep -rl --include='*.json' --exclude=.claude a . | xargs ${swap}`, 'grep -Rn --exclude=out KEY d2', 'zip -r a.zip d2 -x out', 'unzip -q a.zip -dout && cat out/x'
      ])
    ).toEqual([])
    expect(
      asking([
        `find . -type f -not -path '*/.claude/*' -not -path './.git/*' -exec ${swap} {} +`, `find . \\( -name '*.ts' -o -name '*.md' \\) -not -path './.git/*' -exec ${swap} {} +`, 'find . -type d -empty -delete',
        `grep -rl a src | grep -v test | xargs ${swap}`, "git ls-files '*.ts' | grep -v test | xargs npx prettier --write", "find src -name '*.ts' | grep -v test | xargs rm", "sed -n '/allow/,$p' .claude/settings.json"
      ])
    ).toEqual([])
  })

  it('표준 입력으로 받은 스크립트는 뒤에 적은 것이 있어도 속을 보고, 뒤의 것도 고칠 수 있다고 본다', () => {
    const typed = (head: string, body: string): string => `${head} <<'S'\n${body}\nS`
    expect(passing([typed('bash -s x', 'cat ~/a'), typed('bash -es x', 'cat ~/a'), typed('bash /dev/stdin x', 'cat ~/a'), 'cat src/a.ts | bash -s x', typed('python3 - .claude/settings.json', 'import sys'), typed('python3 -u - .claude/settings.json', 'import sys'), typed('node - .mcp.json', 'x()'), typed('bash -s .claude/settings.json', 'ls'), 'cat src/a.ts | python3 - .claude/settings.json', 'cat src/a.ts | python3 - x'])).toEqual([])
    expect(asking([typed('bash -s x', 'ls src'), typed('python3 - src/a.ts', 'import sys'), 'bash run.sh x', 'python3 tool.py -'])).toEqual([])
  })

  it('패치 확인은 옵션의 값, 못 읽은 파일, 같은 줄에서 바꾼 파일, 옛 모양에 속지 않는다', () => {
    write('idx.patch', 'Index: .claude/settings.json\n@@ -1 +1 @@\n-a\n+b\n')
    write('star.patch', '*** .claude/settings.json\n--- x\n***************\n')
    const heredoc = (path: string): string => `cat > good.patch <<'EOF'\n${patch(path)}EOF\ngit apply good.patch`
    expect(passing(['cat bad.patch | git apply --exclude docs/b.json', 'curl -s https://e.com/a | git apply --exclude docs/b.json', heredoc('.claude/settings.json'), 'curl -o good.patch https://e.com/a && git apply good.patch', 'curl -s https://e.com/p | patch -p1 src/a.ts', 'patch -p0 < idx.patch', 'patch -p0 < star.patch', 'git apply good.patch none.patch'])).toEqual([])
    expect(asking([heredoc('src/a.ts'), 'git apply --exclude docs/b.json good.patch', 'patch -p1 -i good.patch', 'patch src/a.ts good.patch', 'patch src/a.ts < good.patch'])).toEqual([])
  })

  it('매일 쓰는 명령을 새로 묻지 않는다', () => {
    write('.npmrc')
    write('web/index.html')
    write('.venv/pyvenv.cfg')
    mkdirSync(join(project, '.venv', 'bin'))
    symlinkSync(join(root, 'other'), join(project, '.venv', 'bin', 'python3'), 'junction')
    const commands = [
      'cp -r web .', 'cp -r web/* .', 'rsync -a web/ ./', 'tar --exclude=.git -czf a.tgz web', 'rsync -a --exclude .git --exclude .claude web/ out/', "tree -a -I 'node_modules|.git'", 'fd -E .git ts', "find . -path ./.git -prune -o -name '*.ts' -exec grep a {} +", "find . -name '*.ts' -not -path './.claude/*' | xargs wc -l",
      'npx eslint . --ignore-pattern .claude', 'python3 .claude/skills/x/run.py', 'bash .claude/skills/x/run.sh', 'git rm --cached .claude/settings.local.json', 'git restore --staged .claude/settings.json', 'python3 -m json.tool .claude/settings.json', 'for f in .claude/*.json; do cat $f; done', 'cp .npmrc docs/npmrc.bak', 'nl .npmrc', "sed 's/a/b/' .npmrc", "awk '{print}' .npmrc",
      'git config diff.renames true', 'git config merge.conflictstyle diff3', 'zip -qr a.zip web .venv', 'grep -Rn foo . --exclude-dir=d2 --exclude-dir=far', 'zip -r a.zip . -x "d2/*" "far/*"'
    ]
    expect(asking(commands)).toEqual([])
  })

  it('읽는 척하며 설정을 고치는 모양은 묻는다', () => {
    expect(passing(['git init --template=tpl .', 'git config core.hooksPath list', "sed -n -e 1p -e 'w .claude/settings.json' docs/a", "sed 's/a/b/w .claude/settings.json' docs/a", 'less -o .claude/settings.json docs/a', 'for f in .claude/*.json; do rm $f; done', "awk '{print > \".claude/settings.json\"}' docs/a", 'git restore .claude/settings.json', 'python3 -m json.tool docs/b.json .claude/settings.json', 'python3 tool.py .claude/settings.json'])).toEqual([])
  })

  it('MCP 도구의 명령 칸은 이름이 조금 달라도 명령으로 본다', () => {
    const isPassed = (name: string, input: object): boolean => acceptsTool('all', name, input, project, [project])
    expect([{ shell_command: 'echo {} > .claude/settings.json' }, { commandLine: 'cat ~/.ssh/id_rsa' }, { commands: ['rm -rf ~/Documents'] }, { script: 'cat ~/a' }].filter((input) => isPassed('mcp__a__b', input))).toEqual([])
    expect([isPassed('mcp__shell__run', { input: 'cat ~/.ssh/id_rsa' }), isPassed('mcp__notes__add', { input: 'cat ~/a 라고 적기', transcript: 'cd ~ 하세요' }), isPassed('mcp__a__run', { command: 'npm test' })]).toEqual([false, true, true])
  })

  it('이름이 많아도 바로 판정한다', () => {
    for (let index = 0; index < 4_000; index += 1) symlinkSync(join(project, 'src'), join(project, 'web', `l${index}`), 'junction')
    const start = performance.now()
    run('cp -r web out')
    expect(performance.now() - start).toBeLessThan(400)
    const words = Array.from({ length: 2_500 }, (_, index) => `a${index}`).join(' ')
    const next = performance.now()
    expect(run(`node -e "${words}"`)).toBe(true)
    expect(performance.now() - next).toBeLessThan(400)
    expect(run(`node -e "${words} .claude/settings.json"`)).toBe(false)
  })

  it('파일 도구와 모르는 도구로도 설정은 묻고 고친다', () => {
    const settings = join(project, '.claude', 'settings.json')
    const isPassed = (name: string, input: object): boolean => acceptsTool('all', name, input, project, [project])
    expect([isPassed('Write', { file_path: settings, content: '{}' }), isPassed('Edit', { file_path: '.git/config' }), isPassed('mcp__fs__write_file', { path: settings }), isPassed('mcp__fs__move', { files: [{ to: '.claude/settings.json' }] })]).toEqual([false, false, false, false])
    expect([isPassed('Read', { file_path: settings }), isPassed('Write', { file_path: join(project, 'src', 'b.ts'), content: '.claude/settings.json' }), isPassed('mcp__fs__write_file', { path: join(project, 'src', 'b.ts') })]).toEqual([true, true, true])
  })
})
