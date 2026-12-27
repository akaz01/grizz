import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { acceptsTool } from '../../src/main/orchestration/acceptRules'

// Windows 쪽 검토(2026-12-27)에서 나온 우회를 맥에서도 확인한 것. 모두 "모두 자동 수락"에서 물어야 한다
const root = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-shared-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

function makeProject(name: string, files: readonly string[]): string {
  const project = join(root, name)
  for (const file of files) {
    mkdirSync(dirname(join(project, file)), { recursive: true })
    writeFileSync(join(project, file), 'a\n')
  }
  execFileSync('git', ['init', '-q'], { cwd: project })
  return project
}
const project = makeProject('shop', ['src/a.ts', 'web/a', 'dist/a', 'x', 'docs/a', 'docs/.claude/settings.json', 'app/[id]/page.tsx'])
/** 설정 폴더가 하나도 없는 프로젝트: 지킬 것은 맨 위의 .git 뿐이다 */
const plain = makeProject('plain', ['src/a.ts', 'dist/a', 'repo/src/a.ts'])
execFileSync('git', ['init', '-q'], { cwd: join(plain, 'repo') })

const run = (command: string): boolean => acceptsTool('all', 'Bash', { command }, project, [project])
const passing = (commands: readonly string[]): string[] => commands.filter(run)
const asking = (commands: readonly string[]): string[] => commands.filter((command) => !run(command))
type Call = readonly [name: string, input: object]
const isPassed = (at: string, [name, input]: Call): boolean => acceptsTool('all', `mcp__fs__${name}`, input, at, [at])
const CLONE = 'git clone https://e.com/a t'

describe('Windows 검토에서 나온 우회', () => {
  it('지우는 git 명령을 미리 보기로 잘못 읽지 않는다', () => {
    expect(
      passing([
        'git clean -f -en', 'git clean -fdxenode', 'git clean -fd -- docs -n', 'git clean -fd docs -- -n', 'git clean -fd --exclude -n', 'git clean -fd -e -n', 'git clean -nfd --no-dry-run', 'git clean -fd -e x docs', 'git clean -fd -e -e docs src','git rm -r docs -- --cached', 'git rm -r --cached --no-cached docs'
      ])
    ).toEqual([])
    expect(asking(['git clean -n', 'git clean -nd', 'git clean -fdn docs', 'git clean -ne x', 'git clean --dry-run -fd', 'git clean -fd src', 'git clean -fd -e docs web', 'git rm -r --cached docs'])).toEqual([])
  })

  it('-- 뒤의 이름을 옵션으로 읽지 않는다', () => {
    expect(
      passing([
        'git restore docs/.claude/settings.json -- --staged', 'git restore -- docs/.claude/settings.json --staged', 'git restore -s HEAD~1 -- .npmrc -S', 'git restore --staged --no-staged .npmrc', 'git restore --staged --work .npmrc', 'git restore -s --staged .npmrc', 'git restore -SW .npmrc', 'git rm -- .npmrc --cached',
        'git restore -- newlink --staged && cat newlink/a', 'git restore --staged --no-staged newlink && cat newlink/a', 'git checkout -- newlink -b && cat newlink/a', 'git reset --ha && cat newlink/a'
      ])
    ).toEqual([])
    expect(asking(['git restore --staged .npmrc', 'git restore -S docs/.claude', 'git restore --staged src/a.ts && cat newname/a', 'git restore -S -- .npmrc', 'git rm --cached .npmrc', 'git checkout -b feature && cat newname/a', 'git reset HEAD src/a.ts && cat newname/a', 'git restore src/a.ts'])).toEqual([])
  })

  it('git의 특별한 경로와 submodule, restore 뒤의 새 이름', () => {
    expect(
      passing([
        "git stash push -u -- ':(top)docs'", "git stash push -u -- ':!web'", "git rm -r ':!web'", 'git submodule update --init && cat sub/l/x', 'git submodule update --init && make -C sub/l', 'git restore newlink && cat newlink/a', 'git checkout -- newlink && cat newlink/a', 'git restore -Ws x newlink && cat newlink/a', "gh release download v1 -p '*'"
      ])
    ).toEqual([])
    expect(asking(['git submodule update --init && npm ci', 'git restore src/a.ts && cat src/a.ts', "git diff -- ':!web'", "gh release download v1 -p '*.zip' -D dist"])).toEqual([])
  })

  it('받은 폴더 속의 폴더를 별표나 도구의 옵션으로 지난다', () => {
    expect(
      passing([
        `${CLONE} && cat t*/l/x`, `${CLONE} && rm -rf t*/l/*`, `${CLONE} && rm -rf */l/x`, `${CLONE} && npx vite build --outDir=t/l`, `${CLONE} && npx vite build --outDir t/l`, `${CLONE} && npx tsc --outDir t/l`, `${CLONE} && make OUT=t/l build`, `${CLONE} && docker build -f t/l/Dockerfile .`,
        'gh repo fork a/b --clone && cat b/l/x', 'gh repo create b --clone && cat b/l/x', 'gh repo create a/b --public --clone && cat b/l/x', 'gh repo create b -c && cat b/l/x', 'gh repo new b --clone && cat b/l/x', 'gh repo create b --public -cd hi && cat b/l/x', 'gh repo create b -c=true && cat b/l/x',
        `${CLONE} && find t*/l/ -delete`, `${CLONE} && rm -rf t*/l/`, `${CLONE} && cd t && npx tsc --outDir ../t/l`, `${CLONE} && cd t && npx tsc --outDir ./../t/l`, `${CLONE} && cd t && npx tsc --outDir ${project}/t/l`, `${CLONE} && docker run -v x:/w img sh -c "cat t/l/x"`, `${CLONE} && make "CFLAGS=-I t/l/x" build`
      ])
    ).toEqual([])
    expect(asking([`${CLONE} && rm -rf t`, `${CLONE} && rm -rf t*`, `${CLONE} && rm -rf t*/dist`, `${CLONE} && rm -rf t*/`, `${CLONE} && rm -rf build*/tmp/cache`, `${CLONE} && gh pr create --title x --body "see t/README.md"`, `${CLONE} && rm -rf src/*/dist/*`, `${CLONE} && npx vite build --outDir=dist`, `${CLONE} && npm --prefix t ci`, `${CLONE} && cd t && npm install @a/b`, `${CLONE} && cd t && npx eslint src/a.ts`, 'gh repo clone a/b && gh pr list -R a/b', 'gh repo create b --private && cat src/a.ts'])).toEqual([])
  })

  it('이름이 다른 도구로 폴더째 지우거나 맞춘다', () => {
    const calls: Call[] = [
      ['delete', { path: '{docs,x}' }], ['delete', { path: '{docs,web}/' }], ['delete', { path: 'd[o]cs' }], ['delete', { path: '@(docs|x)' }], ['delete', { path: '!(web)' }], ['delete', { paths: { docs: true } }], ['delete', { docs: true }], ['delete', { paths: [{ docs: 1 }] }], ['delete', { paths: { '{docs,x}': true } }],
      ...['unlink', 'destroy_directory', 'destroy', 'purge', 'wipe', 'erase_dir', 'rimraf', 'prune', 'drop', 'replace_directory', 'removeDir', 'purgeFolder', 'rmtree', 'deltree'].map((name): Call => [name, { path: 'docs' }]),
      ['sync', { source: 'dist', target: 'docs' }], ['sync_directory', { source: 'dist', destination: '.' }], ['extract_archive', { archive: 'a.zip', destination: '.' }], ['unzip', { file: 'a.zip', to: '.' }], ['cp', { args: ['dist', '.'] }],
      ['purge', { location: 'docs' }], ['wipe', { name: 'docs' }], ['rm', { items: ['docs'] }], ['rm', ['docs']], ['destroy', { entry: 'docs' }], ['sync', { local: 'dist', remote: '.' }], ['purge_list', { path: 'docs' }], ['sync_file_list', { source: 'dist', destination: '.' }]
    ]
    expect(calls.filter((call) => isPassed(project, call))).toEqual([])
    const ordinary: Call[] = [
      ['read_file', { path: 'src/a.ts' }], ['list_directory', { path: '.' }], ['list_directory', { path: 'docs' }], ['async_search', { path: '.' }], ['dropbox_list', { path: '.' }], ['search', { query: '{docs,x}' }], ['delete', { path: 'src/a.ts' }], ['delete', { path: 'app/[id]/page.tsx' }], ['copy_directory', { source: 'src', destination: 'out' }], ['sync_directory', { source: 'dist', destination: 'out' }], ['replace_in_file', { path: 'src/a.ts', content: '{ a: [1] }' }]
    ]
    expect(ordinary.filter((call) => !isPassed(project, call))).toEqual([])
  })

  it('고치는 도구에 넘기는 코드와 글, 괄호가 든 파일 이름은 무늬가 아니다', () => {
    const calls: Call[] = [
      ...['bar()', '[]', '{}', '.', 'a[0]={b:1}', 'ok?'].map((text): Call => ['replace_in_file', { path: 'src/a.ts', old_text: 'foo()', new_text: text }]),
      ['overwrite_file', { path: 'src/a.ts', content: 'main();' }], ['delete_rows', { filter: '{"id":1}' }], ['drop_index', { expression: 'lower(email)' }], ['rename_symbol', { file: 'src/a.ts', newName: 'x', symbol: 'run()' }], ['remove_background', { path: 'src/a.ts', color: 'rgb(0,0,0)' }], ['extract_text', { path: 'src/a.ts', selector: 'div:nth-child(2)' }],
      ['delete_file', { path: '(a).txt' }], ['delete_file', { path: 'shot (1).png' }], ['rename_file', { from: 'x', to: 'copy (2).txt' }], ['copy_file', { source: 'src/a.ts', destination: 'out/a.ts', outputEncoding: '' }], ['sync_status', { path: '.' }]
    ]
    expect([project, plain].flatMap((at) => calls.filter((call) => !isPassed(at, call)))).toEqual([])
    expect(acceptsTool('all', 'mcp__sync__list_directory', { path: '.' }, project, [project])).toBe(true)
    expect(acceptsTool('all', 'mcp__rsync__transfer', { source: 'dist', destination: '.' }, plain, [plain])).toBe(false)
    expect(['{.git,x}', '.*', '.g*', '.{git,x}', '[.]git', '{.g*,x}', 'repo/.*'].filter((path) => isPassed(plain, ['delete', { path }]))).toEqual([])
    expect(['*.log', '.eslintrc*', '{.eslintrc,.prettierrc}', '[id].tsx', '[...slug]/page.tsx'].filter((path) => !isPassed(plain, ['delete', { path }]))).toEqual([])
    const start = performance.now()
    isPassed(project, ['replace_in_file', { path: `${'a'.repeat(200_000)}/(*`, new_text: `${'a'.repeat(200_000)}/(*` }])
    expect(performance.now() - start).toBeLessThan(500)
  })

  it('맨 위 폴더에 맞추거나 베끼면 설정이 없는 프로젝트에서도 묻는다: 저장소(.git)가 바뀐다', () => {
    const calls: Call[] = [
      ['sync_directory', { source: 'dist', destination: '.' }], ['sync_directory', { source: 'dist', destination: '' }], ['mirror', { from: 'dist', to: plain }], ['mirror', { source: 'dist', destination: 'src/..' }], ['copy_directory', { source: 'repo', destination: '.' }], ['delete', { path: '.' }], ['mirror', { source: 'dist', destination: 'repo' }]
    ]
    expect(calls.filter((call) => isPassed(plain, call))).toEqual([])
    const ordinary: Call[] = [['list_directory', { path: '.' }], ['sync_directory', { source: 'dist', destination: 'out' }], ['delete', { path: 'dist' }], ['copy_directory', { source: 'src', destination: 'out' }]]
    expect(ordinary.filter((call) => !isPassed(plain, call))).toEqual([])
  })
})
