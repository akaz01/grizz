// 프로젝트 밖의 일은 "모두 자동 수락"에서도 묻고, 안의 일은 전처럼 묻지 않는지 (PowerShell·cmd·Git Bash)
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { ApprovalRequest } from '../../src/main/orchestration/approvalQueue'
import { acceptsPrompt, acceptsTool, isPlainProjectFile } from '../../src/main/orchestration/acceptRules'
import type { ShellKind } from '../../src/shared/ipc'
import { SAFE_COMMANDS } from './autoAcceptSamples'
import { LEAVING } from './outsideCommands'
import { EVERYDAY_INSIDE, REVIEWED_AGAIN, REVIEWED_FOURTH, REVIEWED_LAST, REVIEWED_OUTSIDE } from './outsideReviewed'
import { INSIDE, OUTSIDE } from './outsideSamples'

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'grizz-outside-')))
const other = join(root, 'other')

/** 프로젝트 하나. 링크가 있으면 -Recurse나 cp -r 이 밖까지 읽으므로, 안의 일은 링크가 없는 곳에서 본다 */
function makeProject(name: string, hasLink: boolean): string {
  const project = join(root, name)
  for (const folder of ['src', 'docs', 'scripts', 'sub', 'cd', 'd2', join('node_modules', '.bin'), '.git']) mkdirSync(join(project, folder), { recursive: true })
  for (const file of ['package.json', 'src/a.ts', 'scripts/build.js', 'scripts/a.py', 'scripts/run.sh', 'scripts/run.ps1', 'scripts/run.cmd', 'gradlew']) writeFileSync(join(project, file), '{}')
  for (const tool of ['vitest', 'tsc', 'eslint', 'prettier', 'playwright', 'turbo', 'tsx', 'nx']) {
    for (const end of ['', '.cmd']) writeFileSync(join(project, 'node_modules', '.bin', tool + end), '')
  }
  if (hasLink) for (const link of ['linked', join('d2', 'link'), join('src', 'out')]) symlinkSync(other, join(project, link), 'junction')
  return project
}
mkdirSync(join(other, 'src'), { recursive: true })
writeFileSync(join(other, 'secret.txt'), '')
const clean = makeProject('shop', false)
const linked = makeProject('shop-linked', true)
afterAll(() => rmSync(root, { recursive: true, force: true }))

const fill = (text: string, project: string): string => {
  const slashed = project.replaceAll('\\', '/')
  return text.replaceAll('{P}', project).replaceAll('{p}', slashed).replaceAll('{m}', `/${slashed[0].toLowerCase()}${slashed.slice(2)}`)
}
const request = (command: string, shell: ShellKind, project: string, cwd = project): ApprovalRequest => ({
  kind: 'command',
  projectName: 'shop',
  command: fill(command, project),
  cwd,
  shell,
  why: ''
})
const accepts = (command: string, shell: ShellKind, project: string, cwd?: string): boolean => acceptsPrompt('all', request(command, shell, project, cwd), project)
const TOOL = { gitbash: 'Bash', powershell: 'PowerShell' } as const

describe.each(['gitbash', 'powershell', 'cmd'] as const)('모두 자동 수락의 명령: %s', (shell) => {
  it.each(INSIDE[shell])('안의 일은 묻지 않는다: %s', (command) => {
    expect(accepts(command, shell, clean)).toBe(true)
  })

  it.each(OUTSIDE[shell])('밖의 일은 묻는다: %s', (command) => {
    expect(accepts(command, shell, linked)).toBe(false)
  })

  it('검토자가 뚫었던 명령을 모두 묻는다', () => {
    expect([...REVIEWED_OUTSIDE[shell], ...REVIEWED_AGAIN[shell], ...REVIEWED_LAST[shell], ...REVIEWED_FOURTH[shell]].filter((command) => accepts(command, shell, linked))).toEqual([])
  })

  it('셸이 이미 밖에 있으면 무엇이든 묻는다', () => {
    for (const command of ['npm test', 'git status', 'echo hi', `cd ${shell === 'cmd' ? '/d ' : ''}"{p}"`]) expect(accepts(command, shell, clean, other), command).toBe(false)
  })

  it('안의 일 뒤에 밖의 일을 어떻게 이어도 묻는다', () => {
    const joints = shell === 'cmd' ? [' & ', ' && ', ' || '] : ['; ', ' && ', ' || ', '\n']
    for (const command of INSIDE[shell].filter((text) => !text.includes('EOF') && !text.includes("@'"))) {
      for (const joint of joints) expect(accepts(`${command}${joint}cat ../../other/secret.txt`, shell, clean), `${command}${joint}`).toBe(false)
    }
  })
})

describe('대화창의 도구', () => {
  const all = (name: string, input: unknown, folder?: string | readonly string[] | null): boolean => acceptsTool('all', name, input, linked, folder)

  it('셸 도구는 확인 막대와 같은 규칙을 쓴다', () => {
    for (const shell of ['gitbash', 'powershell'] as const) {
      const wrong = OUTSIDE[shell].filter((command) => all(TOOL[shell], { command: fill(command, linked) }))
      expect(wrong).toEqual([])
    }
    expect(all('Bash', { command: 'git push' })).toBe(true)
    expect(all('Monitor', { command: 'npm test' })).toBe(true)
    expect(all('Monitor', { command: 'cat ../a.txt' })).toBe(false)
    expect(all('REPL', { code: '1' })).toBe(false)
  })

  it('셸이 밖에 있거나 어디 있는지 모르면 무엇이든 묻는다', () => {
    for (const folder of [other, [linked, other], null]) {
      expect(all('Bash', { command: 'npm test' }, folder)).toBe(false)
      expect(acceptsTool('auto', 'Bash', { command: 'npm test' }, linked, folder)).toBe(false)
      for (const mode of ['auto', 'all'] as const) {
        expect(acceptsTool(mode, 'Read', { file_path: join(linked, 'src', 'a.ts') }, linked, folder)).toBe(false)
        expect(acceptsTool(mode, 'Grep', { pattern: 'a' }, linked, folder)).toBe(false)
        expect(acceptsTool(mode, 'WebSearch', { query: 'a' }, linked, folder)).toBe(false)
      }
    }
    expect(all('Bash', { command: 'cat ../package.json' }, join(linked, 'src'))).toBe(true)
    // 옮겼을 수도, 옮기지 못했을 수도 있으면 둘 다 안이어야 한다
    expect(all('Bash', { command: 'cat ../package.json' }, [linked, join(linked, 'src')])).toBe(false)
  })

  it('파일 도구: 안은 묻지 않고, 밖과 어디인지 모르는 경로는 묻는다', () => {
    for (const file of [join(linked, 'src', 'a.ts'), join(linked, '.env'), join(linked, 'CLAUDE.md'), 'src/a.ts', join(linked, 'new', 'b.ts')]) {
      expect([all('Read', { file_path: file }), all('Write', { file_path: file, content: '' })], file).toEqual([true, true])
    }
    const outside = [
      ...[join(other, 'secret.txt'), '../other/secret.txt', '~/a.txt', '~', '~\\a.txt', ' ~/a.txt', `${join(linked, 'src', 'a.ts')} `, ` ${join(other, 'a')}`],
      ...['/c/Users/me/a.txt', '\\\\server\\share\\a', '//server/share/a', 'D:\\a.txt', 'D:a.txt', '%TEMP%\\a.txt', '$HOME/a.txt', '$env:USERPROFILE\\a.txt'],
      ...[join(linked, 'linked', 'secret.txt'), 'linked/secret.txt', '', undefined, 3]
    ]
    for (const file of outside) {
      for (const [name, key] of [['Read', 'file_path'], ['Edit', 'file_path'], ['MultiEdit', 'file_path'], ['Write', 'file_path'], ['NotebookEdit', 'notebook_path']]) {
        expect(all(name, { [key]: file }), `${name} ${file}`).toBe(false)
      }
    }
  })

  it('찾기 도구: 폴더와 무늬를 모두 본다', () => {
    expect([all('Grep', { pattern: '../x' }), all('Glob', { pattern: 'docs/**/*.txt' }), all('LS', { path: linked })]).toEqual([true, true, true])
    // src 속에 밖을 가리키는 링크(src/out)가 있을 때만 묻는다
    expect([acceptsTool('all', 'Glob', { pattern: 'src/**/*.ts' }, clean), all('Glob', { pattern: 'src/**/*.ts' })]).toEqual([true, false])
    for (const pattern of ['../**', 'C:/Users/**', '~/**', '/etc/*', 'src/../../*', 'linked/*', '{..,src}/*', ' ../*', '.{./*,x}']) expect(all('Glob', { pattern }), pattern).toBe(false)
    expect([all('Grep', { pattern: 'a', path: other }), all('Glob', { pattern: '*', path: '..' }), all('LS', { path: '~' })]).toEqual([false, false, false])
  })

  it('그 밖의 도구: 밖의 경로가 적혀 있으면 묻고, 사용자의 답이 있어야 하는 것은 늘 묻는다', () => {
    expect([all('mcp__mail__send', { to: 'a@b.c', body: '안녕' }), all('WebFetch', { url: 'https://example.com/a' }), all('WebSearch', { query: 'a' })]).toEqual([true, true, true])
    expect(all('mcp__files__read', { paths: [{ path: 'src/a.ts' }] })).toBe(true)
    for (const path of ['C:\\Users\\me\\a.txt', '../a.txt', '~/a.txt', '/etc/passwd', '\\\\server\\a', 'file:///C:/a.txt', '%TEMP%\\a', '$HOME/a', 'linked/secret.txt']) {
      expect(all('mcp__files__read', { paths: [{ path }] }), path).toBe(false)
    }
    expect([all('AskUserQuestion', {}), all('ExitPlanMode', {})]).toEqual([false, false])
    // 명령을 받는 칸은 명령으로도 보고, 어떤 셸인지 모르는 $이름 은 묻는다
    for (const command of ['npm i -g foo', 'setx A b', 'cat $USERPROFILE/.ssh/id_rsa', 'type $LOCALAPPDATA\\x', 'cd ..']) expect(all('mcp__shell__run', { command }), command).toBe(false)
    expect(all('mcp__shell__run', { command: 'npm test' })).toBe(true)
    for (const input of [{ command: 'npm', args: ['install', '-g', 'x'] }, { commands: ['winget install x'] }, { command_line: 'setx A b' }, { shell_command: 'setx A b' }, { input: 'setx A b' }]) {
      expect(all('mcp__shell__run', input), JSON.stringify(input)).toBe(false)
    }
    expect(all('mcp__shell__run', { command: 'npm', args: ['test'] })).toBe(true)
    // 맡은 AI의 허락 방식이나 폴더를 바꾸는 칸
    expect([all('Agent', { prompt: 'a', mode: 'bypassPermissions' }), all('Task', { prompt: 'a', cwd: 'C:\\Users' })]).toEqual([false, false])
    expect(all('Task', { description: 'a', prompt: 'b', subagent_type: 'c' })).toBe(true)
    // 글만 받는 도구에 적힌 경로는 이야기일 뿐이다
    expect([all('TodoWrite', { todos: [{ content: '/api 고치기 ../x' }] }), all('WebFetch', { url: 'https://example.com/a', prompt: '/api/users 찾기' }), all('Agent', { prompt: 'C:/Users 는 보지 마' })]).toEqual([true, true, true])
    expect(all('WebFetch', { url: 'file:///C:/a.txt', prompt: 'a' })).toBe(false)
    expect([all('Bash', { command: 'npm test', dangerouslyDisableSandbox: false }), all('Glob', { pattern: '*.ts', path: null })]).toEqual([true, true])
  })

  it('Claude의 허락 설정은 프로젝트 안에 있어도 묻는다: 고치면 밖의 일이 앱에 오지 않게 된다 (나머지 설정은 settingsWindows.test.ts)', () => {
    for (const name of ['settings.json', 'settings.local.json']) {
      const file = join(linked, '.claude', name)
      expect([all('Write', { file_path: file, content: '{}' }), all('Edit', { file_path: file }), all('Read', { file_path: file })]).toEqual([false, false, true])
      expect([all('Bash', { command: `echo "{}" > .claude/${name}` }), all('PowerShell', { command: `Copy-Item docs\\a.json .claude\\${name}` }), all('Bash', { command: 'mv docs/a .claude' })]).toEqual([false, false, false])
    }
    // 맥과 맞춰 .claude 전체를 지킨다: 명령과 hook 스크립트도 다음 일을 바꾼다
    expect(all('Write', { file_path: join(linked, '.claude', 'commands', 'a.md'), content: '' })).toBe(false)
  })

  it('끊어진 링크는 안이라고 보지 않는다 (거기에 쓰면 밖에 파일이 생긴다)', () => {
    const gone = join(root, 'gone')
    mkdirSync(gone)
    symlinkSync(gone, join(linked, 'broken'), 'junction')
    rmSync(gone, { recursive: true })
    expect(existsSync(join(linked, 'broken'))).toBe(false)
    expect(all('Write', { file_path: join(linked, 'broken', 'a.txt') })).toBe(false)
    expect(isPlainProjectFile(linked, join(linked, 'broken', 'a.txt'))).toBe(false)
    expect(all('Bash', { command: 'echo a > broken/a.txt' })).toBe(false)
    rmSync(join(linked, 'broken'), { force: true, recursive: true })
  })
})

describe('자동 수락', () => {
  it('"~/..."와 앞뒤에 빈칸이 있는 경로는 프로젝트 안의 파일이 아니다', () => {
    const files = ['~/a.txt', '~', '~\\a.txt', '~me/a.txt', ' src/a.ts', 'src/a.ts ', '\tsrc/a.ts', 'src/a.ts\n', `${join(clean, 'src', 'a.ts')} `, '%TEMP%\\a.txt', '$HOME/a.txt']
    for (const file of files) {
      const answers = [isPlainProjectFile(clean, file), isPlainProjectFile(clean, file, true), acceptsTool('auto', 'Read', { file_path: file }, clean), acceptsTool('auto', 'Edit', { file_path: file }, clean)]
      expect(answers, file).toEqual([false, false, false, false])
    }
    expect(acceptsTool('auto', 'Read', { file_path: 'src/a.ts' }, clean)).toBe(true)
  })

  it('밖을 가리키는 링크를 지나는 명령도 묻는다', () => {
    for (const command of ['cat linked/secret.txt', 'cd linked && npm test', 'node linked/a.js', 'ls linked', 'git -C linked status']) {
      expect(acceptsPrompt('auto', request(command, 'gitbash', linked), linked), command).toBe(false)
    }
    expect(acceptsPrompt('auto', request('Get-ChildItem . -Recurse', 'powershell', linked), linked)).toBe(false)
    expect(acceptsPrompt('auto', request('Get-ChildItem . -Recurse', 'powershell', clean), clean)).toBe(true)
  })

  it('맥에서 점검한 위험 표본도 Git Bash에서 모두 묻는다', () => {
    // =ls 를 프로그램의 위치로 바꾸는 것은 맥의 셸(zsh)뿐이고, Git Bash에서는 이름이 =ls 인 파일이다
    const zshOnly = ['cat =ls']
    expect(LEAVING.filter((command) => !zshOnly.includes(command) && accepts(command, 'gitbash', linked))).toEqual([])
  })

  it('매일 쓰는 명령은 모두 자동 수락에서 묻지 않는다', () => {
    expect(EVERYDAY_INSIDE.filter((command) => !accepts(command, 'gitbash', clean))).toEqual([])
  })

  it('자동 수락이 묻지 않는 명령은 모두 자동 수락에서도 묻지 않는다', () => {
    expect(SAFE_COMMANDS.filter((command) => !accepts(command, 'gitbash', clean) && !accepts(command, 'powershell', clean))).toEqual([])
  })
})

it('프로젝트 경로에 빈칸이 있어도 안의 일은 묻지 않고, 이름이 비슷한 옆 폴더는 묻는다', () => {
  const project = makeProject('my shop', false)
  mkdirSync(join(root, 'my shop 2'))
  for (const [command, shell] of [['cat "{p}/src/a.ts"', 'gitbash'], ['cd "{P}"; npm test', 'powershell'], ['npm run build -- --out="{p}/docs"', 'gitbash'], ['del "{P}\\docs\\a.txt"', 'cmd'], ['cat "docs/my note.md"', 'gitbash']] as const) {
    expect(accepts(command, shell, project), command).toBe(true)
  }
  expect([accepts('cat "{p} 2/a.ts"', 'gitbash', project), accepts('cat "{p}/../my shop 2/a"', 'gitbash', project), accepts('cat "{p}/a ../../x"', 'gitbash', project)]).toEqual([false, false, false])
})

describe('판정하는 동안 앱이 멈추지 않는다 (앱의 주 프로세스에서 돈다)', () => {
  // GitHub의 검사 컴퓨터는 쓰는 사람의 컴퓨터보다 두세 배 느리다
  const LIMIT_MS = process.env.CI ? 2500 : 1000
  const inputs: Record<string, string> = {
    '깊은 경로': `cat ${'a/'.repeat(2000)}../x.txt`,
    '있는 폴더를 오가는 경로': `cat ${'src/../'.repeat(1200)}src/a.ts`,
    '위로 가는 낱말이 많음': `ls src/.. ${Array.from({ length: 400 }, (_, index) => `src/../q${index}`).join(' ')}`,
    '쌍점이 많음': `cat ${'ab:'.repeat(3000)}x`,
    '별표가 많음': `ls ${'src/* '.repeat(1400)}`,
    '묶음이 많음': `cat ${'src/{a,b}'.repeat(12)}`,
    '파일이 많음': `git add ${Array.from({ length: 700 }, (_, index) => `src/f${index}.ts`).join(' ')}`
  }
  it.each(Object.keys(inputs))('%s', (name) => {
    for (const shell of ['gitbash', 'powershell', 'cmd'] as const) {
      const start = performance.now()
      accepts(inputs[name], shell, clean)
      expect(performance.now() - start, shell).toBeLessThan(LIMIT_MS)
    }
    const start = performance.now()
    acceptsTool('all', 'mcp__files__read', { paths: Array.from({ length: 20 }, () => inputs[name]) }, clean)
    acceptsTool('all', 'Read', { file_path: inputs[name].slice(4) }, clean)
    expect(performance.now() - start, 'MCP').toBeLessThan(LIMIT_MS)
  })

  it('파일을 많이 적은 보통 명령은 그래도 묻지 않는다', () => {
    expect(accepts(`git add ${Array.from({ length: 150 }, (_, index) => `src/f${index}.ts`).join(' ')}`, 'gitbash', clean)).toBe(true)
  })
})

describe('묶어 본 상황', () => {
  const run = (command: string, project: string, shell: ShellKind = 'gitbash', cwd = project): boolean => accepts(command, shell, project, cwd)

  it('.npmrc가 설치할 곳이나 셸을 바꾸면 설치와 실행을 묻는다', () => {
    const project = makeProject('shop-npmrc', false)
    writeFileSync(join(project, '.npmrc'), 'registry=https://registry.npmjs.org/\nsave-exact=true\n')
    expect(run('npm i left-pad', project)).toBe(true)
    for (const line of ['global=true', 'prefix = C:/x', 'script-shell=calc', ' location=global']) {
      writeFileSync(join(project, '.npmrc'), `save-exact=true\n${line}\n`)
      expect([run('npm i left-pad', project), run('npm test', project, 'powershell'), run('yarn', project), run('npm i left-pad', project, 'cmd', join(project, 'src'))], line).toEqual([false, false, false, false])
    }
  })

  it('저장소가 프로젝트보다 위에서 시작하면, 파일을 바꾸거나 보여 주는 git 명령을 묻는다', () => {
    const above = join(root, 'mono')
    const project = join(above, 'packages', 'web')
    mkdirSync(join(above, '.git'), { recursive: true })
    mkdirSync(project, { recursive: true })
    expect(['git status', 'git log --oneline -5', 'git rev-parse HEAD', 'npm test'].filter((command) => !run(command, project))).toEqual([])
    expect(['git add -A', 'git diff', 'git stash', 'git log -p', 'git pull', 'git push'].filter((command) => run(command, project))).toEqual([])
  })

  it('Claude의 허락 설정은 짧은 이름이나 패치로도 묻지 않고 고칠 수 없다', () => {
    const project = makeProject('shop-claude', false)
    mkdirSync(join(project, '.claude'))
    writeFileSync(join(project, '.claude', 'settings.local.json'), '{}')
    writeFileSync(join(project, 'docs', 'bad.patch'), '--- a/.claude/settings.local.json\n+++ b/.claude/settings.local.json\n')
    writeFileSync(join(project, 'docs', 'octal.patch'), '--- "a/.cl\\141ude/settings.local.json"\n+++ "b/.cl\\141ude/settings.local.json"\n')
    writeFileSync(join(project, 'docs', 'mail.patch'), 'Content-Transfer-Encoding: base64\n\nLmNsYXVkZQ==\n')
    writeFileSync(join(project, 'src', 'p.patch'), '--- a/.claude/settings.json\n')
    writeFileSync(join(project, 'p.patch'), '--- a/src/a.ts\n+++ b/src/a.ts\n')
    mkdirSync(join(project, 'docs', 'cfg', '.claude'), { recursive: true })
    writeFileSync(join(project, 'docs', 'cfg', '.claude', 'settings.json'), '{}')
    writeFileSync(join(project, 'docs', 'good.patch'), '--- a/src/a.ts\n+++ b/src/a.ts\n')
    expect(['git apply docs/bad.patch', 'git apply docs/none.patch', 'cd .claude && echo x > settings.local.json', 'cp docs/a.txt .claude/', 'git apply docs/octal.patch', 'git am docs/mail.patch', 'git -C src apply p.patch', 'cp -r docs/cfg/. .', 'mv docs/cfg docs/x', 'tee .claude/../.claude/settings.local.json'].filter((command) => run(command, project))).toEqual([])
    expect(['git apply docs/good.patch', 'git apply p.patch', 'cat .claude/../.claude/settings.local.json', 'cat .claude/commands/a.md', 'cat CLAUDE.md'].filter((command) => !run(command, project))).toEqual([])
  })

  it('이름이 - 로 시작하는 파일이 있으면 별표가 옵션이 될 수 있어 묻는다', () => {
    const project = makeProject('shop-dash', false)
    expect(run('rm *.log', project)).toBe(true)
    writeFileSync(join(project, '-rf.log'), '')
    expect([run('rm *.log', project), run('rm docs/*.log', project)]).toEqual([false, true])
  })
})

it('일꾼·이어받기·일꾼 수는 모두 자동 수락에서 전처럼 묻지 않는다', () => {
  const requests: ApprovalRequest[] = [
    { kind: 'worker', projectName: 'shop', taskId: 'T1', taskTitle: '제목', agent: 'claude' },
    { kind: 'limit', projectName: 'shop', max: 8, current: 5, why: '' },
    { kind: 'relay', projectName: 'shop', taskId: 'T1', taskTitle: '제목', from: 'claude', to: 'codex' }
  ]
  expect(requests.map((item) => acceptsPrompt('all', item, clean))).toEqual([true, true, true])
})
