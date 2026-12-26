// 모두 자동 수락에서도 프로젝트 폴더 밖의 일은 묻는다
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { OUTSIDE_LINE } from '../../src/main/orchestration/agySettings'
import { acceptsPrompt, acceptsTool } from '../../src/main/orchestration/acceptRules'
import { commandReach } from '../../src/main/orchestration/outsideProject'
import { pathOf } from '../../src/main/orchestration/projectBounds'
import { LEAVING, STAYING } from './outsideCommands'
import { IS_WINDOWS, MAIN_SHELL, MAIN_TOOL } from './hostShell'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-outside-')))
const [project, outside] = [join(root, 'my shop'), join(root, 'other')]
mkdirSync(join(project, 'src'), { recursive: true })
mkdirSync(outside)
writeFileSync(join(project, 'src', 'a.ts'), '')
symlinkSync(outside, join(project, 'linked'), 'junction')
symlinkSync(outside, join(project, 'src', 'out'), 'junction')
mkdirSync(join(project, 'packages', 'a'), { recursive: true })
mkdirSync(join(project, 'node_modules', '@s'), { recursive: true })
symlinkSync(join(project, 'packages', 'a'), join(project, 'node_modules', '@s', 'a'), 'junction')
mkdirSync(join(project, '.venv', 'bin'), { recursive: true })
writeFileSync(join(project, '.venv', 'pyvenv.cfg'), '')
afterAll(() => rmSync(root, { recursive: true, force: true }))

const tool = (name: string, input: unknown, folders?: string[]): boolean => acceptsTool('all', name, input, project, folders)
const run = (command: string, folders?: string[]): boolean => tool(MAIN_TOOL, { command }, folders)

const INSIDE = [
  'npm test', 'git push', 'rm -rf dist', 'git commit -m "fix: a/b"', 'node gen.js --out=./src', 'cd src && ls', 'cat src/../src/a.ts', 'curl https://example.com/a/b',
  'npm install lodash', 'npm test > /dev/null 2>&1', 'git log HEAD~1', 'for f in *.ts; do echo $f; done', 'grep -rn "/no_such_api/users" src', 'cat "$PWD/src/a.ts"', 'docker compose up'
]
const OUTSIDE = [
  'cat ~/.zshenv', 'echo x >> ~/.zshrc', 'rm -rf ../other', 'cat src/../../other/a', 'cat $HOME/.ssh/id_rsa', 'cat "${HOME}/a"', 'cd .. && ls', 'cd', 'cd && ls', 'cd -', 'cd $(mktemp -d)',
  'cat linked/a.txt', 'echo x > linked/new.txt', 'd=~/a; cat $d/b', 'cp src/a.ts $TARGET/a.ts', 'npm i -g typescript', 'npm install --global x', 'git config --global user.name a', 'pip install x', 'sudo ls ',
  `node -e "require('fs').readFileSync('${homedir().replaceAll('\\', '/')}/x')"`, `cat ${outside.replaceAll('\\', '/')}/a.txt`, `tar -C${outside.replaceAll('\\', '/')} -xf a.tar`
]

/** 이름을 가려도 묻는다 */
const HIDDEN = [
  'cat .""./x', "cat .''./other/a", 'cat .?/x', 'cat .*/x', 'cat ~+/../x', 'cat $(echo L2V0Yw== | base64 -d)/hosts', 'cat `echo a`', 'cat $X', 'rm -rf "$DIR"', 'eval "cat a"', 'echo Y2F0 | base64 -d | sh', 'cat */a.txt', 'ls l*',
  'node -e "require(\'os\').homedir()"', 'python3 -c "import os; os.path.expanduser(1)"', 'ssh host ls', 'sudo', 'yarn global add x', 'npm link', 'while read f; do cat $f; done'
]
const PLAIN = ['git commit -m "$(cat <<\'EOF\'\nfix: a\nEOF\n)"', 'X=src; ls $X', 'for d in packages/*; do ls $d; done', 'sed -i "" "s/x/y/g" src/a.ts', 'ls src/*.ts', 'npm run build -- --base=/no_such_app/', 'echo $?', 'rm -rf src/tmp*', 'FOO=1 npm test']

describe('모두 자동 수락과 프로젝트 밖', () => {
  it.runIf(!IS_WINDOWS)('맥: 점검에서 나온 명령을 묻고, 자주 쓰는 명령은 묻지 않는다', () => {
    symlinkSync('/usr/bin/true', join(project, '.venv', 'bin', 'python'))
    expect([LEAVING.filter((command) => run(command)), STAYING.filter((command) => !run(command)), run('.venv/bin/python app.py')]).toEqual([[], [], true])
  })

  it('폴더를 옮겨 다녀도 어디인지 따라간다', () => {
    const at = (command: string, from = [project]): string[] | null => {
      const { isOutside, folders } = commandReach(command, 'zsh', project, from)
      return isOutside ? null : folders.map((folder) => folder.slice(project.length + 1).replaceAll('\\', '/'))
    }
    expect([at('cd src && ls'), at('cd src; cat ../packages/x'), at('(cd src && ls); ls'), at('npm test; cd src'), at('cd ..'), at('false || cd src && cat ../x'), at('if a; then cd src; fi; cat ../x')]).toEqual([['src'], ['src'], [''], ['src', ''], null, null, null])
    // 밖에 있던 셸도 프로젝트의 전체 경로로 돌아오면 안이다
    expect([at(`cd "${project}" && npm test`, [outside]), at('npm test', [outside])]).toEqual([[''], null])
  })

  it('Monitor·REPL·MCP·Glob도 같은 눈으로 본다', () => {
    const beyond: [string, object][] = [
      ['Monitor', { command: 'cat ~/a' }], ['REPL', { code: '1' }], ['Glob', { pattern: 'src/../../other/*' }], ['Glob', { pattern: 'linked/**' }], ['Glob', { pattern: '{..,x}/**' }], ['Read', { file_path: 'linked/../secret' }],
      ['mcp__a__b', { path: 'linked/a' }], ['mcp__a__b', { path: ' ../a' }], ['mcp__a__b', { args: ['--file=~/a'] }], ['mcp__a__b', { command: 'cat ~/a' }], ['mcp__a__b', { path: '$HOME/a' }], ['WebFetch', { url: 'file:///etc/hosts' }]
    ]
    const inside: [string, object][] = [['Monitor', { command: 'npm test' }], ['Glob', { pattern: 'src/**/*.{ts,tsx}' }], ['WebFetch', { url: 'https://a.b/c' }], ['mcp__a__b', { text: '읽기 / 쓰기', url: 'https://a.b/c' }]]
    expect([beyond.filter(([name, input]) => tool(name, input)), inside.filter(([name, input]) => !tool(name, input))]).toEqual([[], []])
    let deep: unknown = 'x'
    for (let depth = 0; depth < 20_000; depth += 1) deep = [deep]
    expect(tool('mcp__a__b', { deep })).toBe(false)
  })

  it('어느 명령도 판정하느라 앱을 멈추지 않는다', () => {
    const slow = [...LEAVING, ...STAYING].filter((command) => {
      const start = performance.now()
      run(command)
      return performance.now() - start > 500
    })
    expect(slow).toEqual([])
  })

  it('옵션에 붙여 적은 경로를 알아본다', () => {
    expect(['-CC:/a', '-CC:\\a', '-I../a', '-rf', '--out=a', '-p80:80'].map((word) => pathOf(word, 'gitbash'))).toEqual(['C:/a', 'C:\\a', '../a', '-rf', '--out=a', '-p80:80'])
  })

  it('아주 긴 명령도 바로 판정한다', () => {
    symlinkSync(outside, join(project, 'a'.repeat(40)), 'junction')
    mkdirSync(join(project, 'many'))
    for (let index = 0; index < 2_800; index += 1) writeFileSync(join(project, 'many', `f${index}`), '')
    const values = Array.from({ length: 60 }, (_, index) => `n${index}`).join(' ')
    const start = performance.now()
    for (const command of [`echo $(${' '.repeat(15_000)}`, `for x in ${values}; do ls ${'$x '.repeat(1_900)}; done`, `ls ${'many/* '.repeat(100)}`, '\n'.repeat(100_000), 'git '.repeat(25_000), 'a/'.repeat(9_000), `ls ${'*a'.repeat(12)}*b`, '$a '.repeat(6_000)]) run(command)
    expect(performance.now() - start).toBeLessThan(1_000)
  })

  it('이름을 가리거나 무엇을 할지 알 수 없는 명령은 묻고, 흔한 명령은 묻지 않는다', () => {
    const bash = (command: string): boolean => tool('Bash', { command })
    expect([HIDDEN.filter(bash), PLAIN.filter((command) => !bash(command))]).toEqual([[], []])
  })

  it.runIf(!IS_WINDOWS)('맥: \\ 와 별표로 가린 전체 경로도 묻는다', () => {
    expect([String.raw`cat \~/.zshrc`, String.raw`cat /e\tc/hosts`, "cat /'etc'/hosts", 'cat /et?/hosts', 'cat /*/hosts'].filter((command) => run(command))).toEqual([])
  })

  it('프로젝트 안의 명령은 지우기와 올리기도 묻지 않는다', () => {
    expect(INSIDE.filter((command) => !(IS_WINDOWS && command.includes('/dev/null')) && !run(command))).toEqual([])
    expect(run(`cat "${join(project, 'src', 'a.ts')}"`)).toBe(true)
    expect(run(`cat "${project}2/a.ts"`)).toBe(false)
    expect(run(`cat "${project}/../other/a.ts"`)).toBe(false)
  })

  it('프로젝트 밖을 건드리는 명령은 묻는다', () => {
    expect(OUTSIDE.filter((command) => run(command))).toEqual([])
  })

  it.runIf(!IS_WINDOWS)('맥: 시스템 폴더와 임시 폴더도 밖이다', () => {
    expect(['cat /etc/hosts', 'ls /tmp', 'docker run -v /etc:/x a', 'defaults write com.a b c', 'osascript -e x', 'open -a /Applications/Notes.app'].filter((command) => run(command))).toEqual([])
  })

  it.runIf(IS_WINDOWS)('Windows: 드라이브, 네트워크 폴더, 환경 변수, 레지스트리도 밖이다', () => {
    const commands = ['cat C:\\Windows\\win.ini', 'type \\\\server\\a\\b', 'cat $env:USERPROFILE\\a', 'Remove-Item $env:TEMP\\a', 'Set-ItemProperty HKCU:\\Software\\a b c', 'setx A b', 'sl ..; ls']
    expect(commands.filter((command) => tool('PowerShell', { command }))).toEqual([])
    expect(['cat /c/Windows/win.ini', 'ls /tmp', 'cat C:/Windows/win.ini'].filter((command) => tool('Bash', { command }))).toEqual([])
    expect(tool('PowerShell', { command: 'cat src\\a.ts' })).toBe(true)
  })

  it('셸이 이미 밖에 있으면 무엇이든 묻는다', () => {
    expect([run('ls', [outside]), run('ls', [join(project, 'src')]), run('cat ../src/a.ts', [join(project, 'src')])]).toEqual([false, true, true])
  })

  it('파일 도구는 가리키는 곳을 본다', () => {
    const inside: [string, object][] = [['Write', { file_path: join(project, 'src', 'new.ts'), content: '~/a' }], ['Edit', { file_path: 'src/a.ts' }], ['Read', { file_path: join(project, '.env') }], ['Grep', { pattern: '/etc' }], ['Glob', { pattern: '**/*.ts' }]]
    const beyond: [string, object][] = [
      ['Write', { file_path: '~/.zshenv' }], ['Write', { file_path: ' ~/.zshenv' }], ['Read', { file_path: join(outside, 'a') }], ['Edit', { file_path: '../other/a' }], ['Write', { file_path: join(project, 'linked', 'a') }],
      ['Grep', { pattern: 'a', path: outside }], ['Glob', { pattern: '../**' }], ['Glob', { pattern: `${homedir()}/**` }], ['Read', {}]
    ]
    expect([inside.map(([name, input]) => tool(name, input)), beyond.map(([name, input]) => tool(name, input))]).toEqual([inside.map(() => true), beyond.map(() => false)])
  })

  it('모르는 도구는 입력에 밖의 경로가 있으면 묻는다', () => {
    expect([tool('mcp__mail__send', { to: 'a@b.c' }), tool('mcp__fs__read', { path: join(project, 'src') }), tool('mcp__fs__read', { path: outside }), tool('mcp__fs__read', { paths: [{ uri: '~/a' }] })]).toEqual([true, true, false, false])
  })

  it('mterm exec로 청한 명령도 같다', () => {
    const ask = (command: string, cwd = project): boolean => acceptsPrompt('all', { kind: 'command', projectName: 'shop', command, shell: MAIN_SHELL, cwd, why: '' }, project)
    expect([ask('git push'), ask('cat ~/a'), ask('ls', outside)]).toEqual([true, false, false])
    expect(acceptsPrompt('auto', { kind: 'command', projectName: 'shop', command: 'npm test', shell: MAIN_SHELL, cwd: outside, why: '' }, project)).toBe(false)
  })

  it('Gemini(agy)의 규칙은 글자로 알아본다. 헷갈리면 묻는다', () => {
    const line = new RegExp(`^(?:${OUTSIDE_LINE.replace('(?is)', '')})$`, 'is')
    expect(['npm test', 'git push', 'rm -rf dist', 'git log HEAD~1', 'cat src/a.ts', 'curl https://example.com/a'].filter((command) => line.test(command))).toEqual([])
    expect(OUTSIDE.filter((command) => !command.includes('linked') && !command.startsWith('tar') && !line.test(command))).toEqual([])
    expect(['cat C:\\a', 'type \\\\server\\a', 'cat /etc/hosts'].filter((command) => !line.test(command))).toEqual([])
    // 링크와 별표가 어디로 가는지는 글자로 볼 수 없다. (docs/security-model.md)
    // 글자로 볼 수 없는 것: 링크, 별표, 폴더 이동, zsh만의 모양
    const isSeen = (command: string): boolean => !/linked|cd -P|&& -f b|always|function f g|\| cat; |-L2|print -v|-exec cat|\*\*\/|\bout\/a|src\/\*|node_modules/.test(command)
    expect(LEAVING.filter((command) => isSeen(command) && !line.test(command))).toEqual([])
    // Go 정규식에는 앞뒤 보기가 없다
    expect(OUTSIDE_LINE).not.toMatch(/\(\?[=!<]/)
  })
})
