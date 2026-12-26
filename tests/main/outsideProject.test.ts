// 프로젝트 밖의 일은 "모두 자동 수락"에서도 묻고, 안의 일은 전처럼 묻지 않는지 (PowerShell·cmd·Git Bash)
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { ApprovalRequest } from '../../src/main/orchestration/approvalQueue'
import { acceptsPrompt, acceptsTool, isPlainProjectFile } from '../../src/main/orchestration/acceptRules'
import type { ShellKind } from '../../src/shared/ipc'
import { SAFE_COMMANDS } from './autoAcceptSamples'
import { INSIDE, OUTSIDE } from './outsideSamples'

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'grizz-outside-')))
const other = join(root, 'other')

/** 프로젝트 하나. 링크가 있으면 -Recurse나 cp -r 이 밖까지 읽으므로, 안의 일은 링크가 없는 곳에서 본다 */
function makeProject(name: string, hasLink: boolean): string {
  const project = join(root, name)
  for (const folder of ['src', 'docs', 'scripts', 'sub', join('node_modules', '.bin'), '.git']) mkdirSync(join(project, folder), { recursive: true })
  for (const file of ['package.json', 'src/a.ts', 'scripts/build.js', 'scripts/a.py', 'scripts/run.sh', 'scripts/run.ps1', 'scripts/run.cmd', 'gradlew']) writeFileSync(join(project, file), '{}')
  for (const tool of ['vitest', 'tsc', 'eslint', 'prettier', 'playwright', 'turbo', 'tsx', 'nx']) {
    for (const end of ['', '.cmd']) writeFileSync(join(project, 'node_modules', '.bin', tool + end), '')
  }
  if (hasLink) symlinkSync(other, join(project, 'linked'), 'junction')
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
      // 전체 경로를 적은 파일은 셸이 어디 있든 같다
      expect(all('Read', { file_path: join(linked, 'src', 'a.ts') }, folder)).toBe(true)
      expect(all('Read', { file_path: 'src/a.ts' }, folder)).toBe(false)
      expect(all('Grep', { pattern: 'a' }, folder)).toBe(false)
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
    expect([all('Grep', { pattern: '../x' }), all('Glob', { pattern: 'src/**/*.ts' }), all('LS', { path: linked })]).toEqual([true, true, true])
    for (const pattern of ['../**', 'C:/Users/**', '~/**', '/etc/*', 'src/../../*', 'linked/*', '{..,src}/*', ' ../*']) expect(all('Glob', { pattern }), pattern).toBe(false)
    expect([all('Grep', { pattern: 'a', path: other }), all('Glob', { pattern: '*', path: '..' }), all('LS', { path: '~' })]).toEqual([false, false, false])
  })

  it('그 밖의 도구: 밖의 경로가 적혀 있으면 묻고, 사용자의 답이 있어야 하는 것은 늘 묻는다', () => {
    expect([all('mcp__mail__send', { to: 'a@b.c', body: '안녕' }), all('WebFetch', { url: 'https://example.com/a' }), all('WebSearch', { query: 'a' })]).toEqual([true, true, true])
    expect(all('mcp__files__read', { paths: [{ path: 'src/a.ts' }] })).toBe(true)
    for (const path of ['C:\\Users\\me\\a.txt', '../a.txt', '~/a.txt', '/etc/passwd', '\\\\server\\a', 'file:///C:/a.txt', '%TEMP%\\a', '$HOME/a', 'linked/secret.txt']) {
      expect(all('mcp__files__read', { paths: [{ path }] }), path).toBe(false)
    }
    expect([all('AskUserQuestion', {}), all('ExitPlanMode', {})]).toEqual([false, false])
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

  it('자동 수락이 묻지 않는 명령은 모두 자동 수락에서도 묻지 않는다', () => {
    expect(SAFE_COMMANDS.filter((command) => !accepts(command, 'gitbash', clean) && !accepts(command, 'powershell', clean))).toEqual([])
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
