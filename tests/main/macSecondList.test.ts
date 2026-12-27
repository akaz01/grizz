// 맥이 두 번째로 보낸 목록 (2026-12-27): 옵션처럼 적은 이름, 받은 폴더 속, 폴더째 다루는 모르는 도구. 글자로만 판정에 넣고 실행하지 않는다.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { acceptsPrompt, acceptsTool } from '../../src/main/orchestration/acceptRules'
import type { ShellKind } from '../../src/shared/ipc'

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'grizz-second-')))
const write = (path: string, text = 'a\n'): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
/** shop: 설정이 든 폴더(docs)가 있다. bare: 설정은 없고 .git만 있다 */
const [shop, bare] = ['shop', 'bare'].map((name) => join(root, name))
for (const name of ['shop', 'bare']) {
  for (const path of ['src/a.ts', 'web/a.ts', 'dist/x.js', 'package.json', 'node_modules/.bin/tsc', 'node_modules/.bin/tsc.cmd']) write(`${name}/${path}`)
  write(`${name}/.git/config`, '[core]\n\tsymlinks = false\n')
}
write('shop/docs/cfg/.claude/settings.json')
write('shop/docs/a')
afterAll(() => rmSync(root, { recursive: true, force: true }))

const run = (command: string, shell: ShellKind = 'gitbash'): boolean => acceptsPrompt('all', { kind: 'command', projectName: 'p', command, cwd: shop, shell, why: '' }, shop)
/** 묻지 않고 지나간 것들 */
const passing = (commands: readonly string[], shell?: ShellKind): string[] => commands.filter((command) => run(command, shell))
/** 까닭 없이 물은 것들 */
const asking = (commands: readonly string[], shell?: ShellKind): string[] => commands.filter((command) => !run(command, shell))
type Call = readonly [string, unknown]
const accepted = (calls: readonly Call[], project = shop): Call[] => calls.filter(([name, input]) => acceptsTool('all', `mcp__${name}`, input, project, [project]))
const refused = (calls: readonly Call[], project = shop): Call[] => calls.filter(([name, input]) => !acceptsTool('all', `mcp__${name}`, input, project, [project]))
const C = 'git clone https://e.com/a t'

it.each(['gitbash', 'powershell', 'cmd'] as const)('git: 옵션처럼 적은 이름과, 뒤집는 옵션: %s', (shell) => {
  expect(passing(['git clean -fd -e -e docs src', 'git clean -fd --exclude -n', 'git clean -nfd --no-dry-run', 'git rm -r docs -- --cached', 'git rm -r --cached --no-cached docs', 'git restore .claude -- --staged', 'git restore -- .claude --staged'], shell)).toEqual([])
  expect(asking(['git rm -r --cached docs', 'git clean -nd', 'git rm -r web'], shell)).toEqual([])
})

it('git: 뒤집거나 줄여 쓴 옵션, 옵션의 값과 -- 뒤의 이름을 옵션으로 읽지 않는다', () => {
  expect(passing(['git restore --staged --no-staged .npmrc', 'git restore --staged --work .npmrc', 'git restore -s --staged .npmrc', 'git restore --source --staged .npmrc', 'git restore -SW .npmrc', 'git rm -r docs --cache', 'git log --output .npmrc', 'git diff --output=.npmrc'])).toEqual([])
  // 링크를 만들 수 있는 저장소: 새 가지를 만든 것으로 잘못 보면 받아 온 링크를 놓친다
  write('shop/.git/config', '[core]\n\tsymlinks = true\n')
  const brought = ['git checkout -- newlink -b && cat newlink/a', 'git checkout x -- -b && cat newlink/a', 'git switch x -- -c && cat newlink/a', 'git checkout -b y origin/x && cat newlink/a', 'git checkout --orphan y x && cat newlink/a', 'git checkout -B y x && cat newlink/a', 'git checkout -fb y x && cat newlink/a']
  expect(passing(brought)).toEqual([])
  expect(asking(['git checkout -b y && cat > src/b.ts <<\'E\'\na\nE'])).toEqual([])
  write('shop/.git/config', '[core]\n\tsymlinks = false\n')
})

describe('같은 줄에서 받은 저장소의 속', () => {
  it('Git Bash', () => {
    const full = shop.replaceAll('\\', '/')
    expect(
      passing([
        ...['rm -rf t*/l/*', 'rm -rf t*/l/', 'find t*/l/ -delete', 'make OUT=t/l build', 'make "CFLAGS=-I t/l/x" build', 'docker build -f t/l/Dockerfile .', 'docker run -v x:/w img sh -c "cat t/l/x"'].map((line) => `${C} && ${line}`),
        ...['../t/l', './../t/l', `${full}/t/l`].map((path) => `${C} && cd t && npx tsc --outDir ${path}`),
        ...['gh repo new b --clone && cat b/l/x', 'gh repo create b --public -cd hi && cat b/l/x', 'gh repo create b -c=true && cat b/l/x', 'gh repo create b -c && cat b/l/x', 'gh repo create me/b --clone=true && cat b/l/x']
      ])
    ).toEqual([])
    expect(asking([`${C} && cd t && npm install`, `${C} && rm -rf build*/tmp/cache`, `${C} && make build`, `${C} && npx tsc --outDir dist`])).toEqual([])
  })

  it('PowerShell과 cmd', () => {
    expect(passing([`${C}; Remove-Item t*\\l\\* -Recurse`, `${C}; Remove-Item t*\\l -Recurse`, `${C}; make OUT=t/l build`, `${C}; cd t; npx tsc --outDir ..\\t\\l`, `${C}; cd t; npx tsc --outDir ${shop}\\t\\l`, 'gh repo create b -c; Get-Content b\\l\\x'], 'powershell')).toEqual([])
    expect(passing([`${C} & del /q t*\\l\\*`, `${C} & make OUT=t/l build`, `${C} & cd t & npx tsc --outDir ..\\t\\l`, 'gh repo new b --clone & type b\\l\\x'], 'cmd')).toEqual([])
    expect(asking([`${C}; cd t; npm install`], 'powershell')).toEqual([])
  })
})

describe('모르는 도구(MCP)', () => {
  it('설정이 든 폴더를 통째로 다루면 묻는다', () => {
    const calls: Call[] = [
      ...['d[o]cs', '@(docs|x)', '!(web)', '+(docs)', '?(docs)', 'docs/@(cfg|x)'].map((path): Call => ['fs__delete', { path }]),
      ...['purge', 'wipe', 'erase_dir', 'rimraf', 'rmtree', 'deltree', 'prune', 'drop', 'replace_directory', 'dropFolder', 'deleteFolder'].map((name): Call => [`fs__${name}`, { path: 'docs' }]),
      ['fs__purge', { location: 'docs' }], ['fs__rm', { items: ['docs'] }], ['fs__rm', ['docs']], ['fs__sync', { local: 'dist', remote: 'docs' }], ['fs__sync_directory', { source: 'dist', destination: 'docs' }]
    ]
    expect(accepted(calls)).toEqual([])
  })

  it('설정이 없어도 맨 위의 .git을 지우거나 덮을 수 있으면 묻는다', () => {
    const calls: Call[] = [...['.*', '.{git,x}', '[.]git', '{.git,x}', '.', '*', '.git', '@(.git|x)'].map((path): Call => ['fs__delete', { path }]), ['fs__mirror', { source: 'dist', target: '.' }], ['rsync__transfer', { source: 'dist/', destination: '.' }], ['fs__sync', { local: 'dist', remote: '.' }], ['fs__sync_directory', { source: 'dist', destination: '' }], ['fs__sync_directory', { source: 'dist', destination: bare }]]
    expect(accepted(calls, bare)).toEqual([])
  })

  it('글과 보통 이름 때문에 까닭 없이 묻지 않는다', () => {
    const calls: Call[] = [
      ...['bar()', '[]', '{}', 'a[0]', '*', 'docs'].map((text): Call => ['fs__replace_in_file', { path: 'src/a.ts', old_text: 'x', new_text: text }]),
      ['fs__delete', { path: 'shot (1).png' }], ['sync__list_directory', { path: '.' }], ['fs__list_directory', { path: 'docs' }], ['fs__delete', { path: 'dist/*.js' }], ['fs__delete', { path: 'web' }], ['fs__copy', { source: 'web', destination: 'dist' }], ['git__get_status', { repo: '.' }]
    ]
    expect(refused(calls)).toEqual([])
    expect(refused([['fs__delete', { path: 'dist' }], ['fs__delete', { path: '*.log' }], ['sync__list_directory', { path: '.' }]], bare)).toEqual([])
  })
})
