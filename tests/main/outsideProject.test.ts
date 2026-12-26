// 모두 자동 수락에서도 프로젝트 폴더 밖의 일은 묻는다
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { OUTSIDE_LINE } from '../../src/main/orchestration/agySettings'
import { acceptsPrompt, acceptsTool } from '../../src/main/orchestration/acceptRules'
import { IS_WINDOWS, MAIN_SHELL, MAIN_TOOL } from './hostShell'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-outside-')))
const [project, outside] = [join(root, 'my shop'), join(root, 'other')]
mkdirSync(join(project, 'src'), { recursive: true })
mkdirSync(outside)
writeFileSync(join(project, 'src', 'a.ts'), '')
symlinkSync(outside, join(project, 'linked'), 'junction')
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

describe('모두 자동 수락과 프로젝트 밖', () => {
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
    // Go 정규식에는 앞뒤 보기가 없다
    expect(OUTSIDE_LINE).not.toMatch(/\(\?[=!<]/)
  })
})
