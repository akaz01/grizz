// 자동 수락: 도구 요청과 확인 막대 질문을 어디까지 묻지 않고 수락하는지
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { ApprovalRequest } from '../../src/main/orchestration/approvalQueue'
import { IS_WINDOWS, MAIN_SHELL, MAIN_TOOL } from './hostShell'
import { acceptedSummary, acceptsPrompt, acceptsTool, isPlainProjectFile } from '../../src/main/orchestration/acceptRules'

const root = mkdtempSync(join(tmpdir(), 'grizz-accept-'))
const project = join(root, 'shop')
const outside = join(root, 'other')
mkdirSync(join(project, 'src'), { recursive: true })
mkdirSync(outside)
writeFileSync(join(project, 'src', 'a.ts'), '')
symlinkSync(outside, join(project, 'linked'), 'junction')
afterAll(() => rmSync(root, { recursive: true, force: true }))

const tool = (name: string, input: unknown, mode: 'ask' | 'auto' | 'all' = 'auto'): boolean => acceptsTool(mode, name, input, project)

describe('도구 요청', () => {
  it('매번 묻기는 아무것도 수락하지 않고, 모두 자동 수락은 다 수락한다', () => {
    expect(tool('PowerShell', { command: 'npm test' }, 'ask')).toBe(false)
    expect(tool('PowerShell', { command: 'git push' }, 'all')).toBe(true)
    expect(tool('mcp__mail__send', {}, 'all')).toBe(true)
  })

  it('자동 수락: 셸 명령은 되돌리기 어려운 것과 모르는 칸이 있는 것만 묻는다', () => {
    expect(tool(MAIN_TOOL, { command: 'npm test', description: '시험', timeout: 1000 })).toBe(true)
    expect(tool('Bash', { command: 'git push' })).toBe(false)
    expect(tool('Bash', { command: 'npm test', dangerouslyDisableSandbox: true })).toBe(false)
    expect(tool('Bash', undefined)).toBe(false)
  })

  it('사용자의 답이 있어야 하는 도구는 모두 자동 수락에서도 묻는다', () => {
    expect(tool('AskUserQuestion', {}, 'all')).toBe(false)
    expect(tool('ExitPlanMode', {}, 'all')).toBe(false)
  })

  it('자동 수락: 읽기는 프로젝트 안의 비밀이 아닌 파일만, 웹은 검색만 수락한다', () => {
    expect(tool('Read', { file_path: join(project, 'src', 'a.ts') })).toBe(true)
    expect(tool('Grep', { pattern: 'total' })).toBe(true)
    expect(tool('Glob', { pattern: '**/*.ts', path: project })).toBe(true)
    expect(tool('WebSearch', { query: 'vitest' })).toBe(true)
    expect(tool('Read', { file_path: 'C:\\Users\\me\\.ssh\\id_rsa' })).toBe(false)
    expect(tool('Read', { file_path: join(project, '.env') })).toBe(false)
    expect(tool('Read', {})).toBe(false)
    expect(tool('Grep', { pattern: 'KEY', path: outside })).toBe(false)
    expect(tool('WebFetch', { url: 'https://example.com/?d=secret' })).toBe(false)
  })

  it('자동 수락: npx는 프로젝트에 설치된 도구만 (없으면 묻지 않고 내려받는다)', () => {
    mkdirSync(join(project, 'node_modules', '.bin'), { recursive: true })
    for (const file of ['vitest', 'vitest.cmd', 'tsc.cmd']) writeFileSync(join(project, 'node_modules', '.bin', file), '')
    const run = (command: string): boolean => tool('Bash', { command })
    expect(['npx vitest run', 'npx tsc --noEmit', 'npx vitest run; npx tsc', 'cd src; npx vitest run', 'cd src; npm test', 'npx --version'].map(run)).toEqual([true, false, false, false, true, true])
  })

  it('자동 수락: Grep의 glob은 확장자를 적은 것만 받는다 (무시 목록의 비밀 파일도 불러낸다)', () => {
    const grep = (glob: string): boolean => tool('Grep', { pattern: 'KEY', glob })
    for (const glob of ['.e{nv,x}', '.{en,e}v', '.en{v,}', '*nv', '*.en?', '*', '**/*', '*.json', '.env']) expect(grep(glob), glob).toBe(false)
    for (const glob of ['*.ts', '**/*.{ts,tsx}', 'src/**/*.md']) expect(grep(glob), glob).toBe(true)
  })

  it('자동 수락: 도구가 쓰지 않는 칸이 있으면 묻는다 (검사한 칸과 실제로 쓰는 칸이 다를 수 있다)', () => {
    expect(tool('Grep', { pattern: 'a', file_path: 'src', path: 'C:/Windows' })).toBe(false)
    expect(tool('Read', { file_path: join(project, 'src', 'a.ts'), path: 'C:/Windows' })).toBe(false)
    expect(tool('NotebookEdit', { file_path: join(project, 'a'), notebook_path: join(project, 'n.ipynb') })).toBe(false)
  })

  it.each(['C:/Users/**/*.pem', '../../**', '/etc/*', '\\\\server\\share\\*', '**/.env', '**/.e*', '**/*env', '.git/**', '[.]env', '{a.ts,.env}', 'certs/*.pem'])(
    '자동 수락: 밖이나 비밀을 찾는 무늬는 묻는다: %s',
    (pattern) => expect([tool('Glob', { pattern }), tool('Grep', { pattern: 'a', glob: pattern })]).toEqual([false, false])
  )

  it('자동 수락: 보통 무늬는 묻지 않는다', () => {
    expect(['**/*', 'src/**/*.{ts,tsx}', '*.md', '**/.github/**'].every((pattern) => tool('Glob', { pattern }))).toBe(true)
    expect(tool('Grep', { pattern: 'https?://[a-z]+', glob: '*.ts' })).toBe(true)
  })

  it('자동 수락: AI 지시문과 앞으로 돌 명령을 적은 파일은 읽기만 되고 고칠 때 묻는다', () => {
    for (const name of ['CLAUDE.md', 'sub/AGENTS.override.md', '.cursorrules', 'lefthook.yml', 'sub/HEAD', 'node_modules/a/index.js']) {
      expect([tool('Read', { file_path: join(project, name) }), tool('Write', { file_path: join(project, name) })], name).toEqual([true, false])
    }
  })

  it('자동 수락: 프로젝트 안의 파일 고치기는 수락하고, 모르는 도구는 묻는다', () => {
    expect(tool('Edit', { file_path: join(project, 'src', 'a.ts') })).toBe(true)
    expect(tool('Write', { file_path: join(project, 'new', 'deep', 'b.ts') })).toBe(true)
    expect(tool('NotebookEdit', { notebook_path: join(project, 'n.ipynb') })).toBe(true)
    expect(tool('Edit', { file_path: join(outside, 'a.ts') })).toBe(false)
    expect(tool('Edit', {})).toBe(false)
    expect(tool('Monitor', { command: 'npm test' })).toBe(false)
    expect(tool('mcp__mail__send', {})).toBe(false)
  })
})

describe('프로젝트의 보통 파일인지', () => {
  it.each(['.git/hooks/pre-commit', '.claude/settings.json', '.CODEX/config.toml', 'sub/.git/config', '.env', '.env.local', '.vscode/tasks.json', '.git./config', '.multiterm/mailbox/a.json', '.mcp.json', '_agents/hooks.json', '.husky/pre-commit', 'certs/server.pem'])(
    '지키는 곳은 묻는다: %s',
    (file) => expect(isPlainProjectFile(project, join(project, file))).toBe(false)
  )

  it('지시문 폴더는 쓸 수 있다', () => {
    expect(isPlainProjectFile(project, join(project, '.multiterm', 'runs', 'r-1', 'T1.md'))).toBe(true)
  })

  it('밖으로 나가는 경로, 밖을 가리키는 링크, 프로젝트 폴더 자신은 아니다', () => {
    expect(isPlainProjectFile(project, `${project}\\..\\other\\a.ts`)).toBe(false)
    expect(isPlainProjectFile(project, join(project, 'linked', 'a.ts'))).toBe(false)
    expect(isPlainProjectFile(project, project)).toBe(false)
    expect(isPlainProjectFile(project, `${project}-2\\a.ts`)).toBe(false)
  })
})

describe('확인 막대의 질문', () => {
  const command = (text: string): ApprovalRequest => ({ kind: 'command', projectName: 'shop', command: text, cwd: project, shell: MAIN_SHELL, why: '' })
  const worker = (extra: object = {}): ApprovalRequest => ({ kind: 'worker', projectName: 'shop', taskId: 'T1', taskTitle: '제목', agent: 'claude', ...extra })
  const limit: ApprovalRequest = { kind: 'limit', projectName: 'shop', max: 8, current: 5, why: '' }
  const relay: ApprovalRequest = { kind: 'relay', projectName: 'shop', taskId: 'T1', taskTitle: '제목', from: 'claude', to: 'codex' }

  it('자동 수락: 보통 명령·새 일꾼·이어받기는 수락하고, 나머지는 묻는다', () => {
    expect([command('npm test'), worker(), relay].map((request) => acceptsPrompt('auto', request, project))).toEqual([true, true, true])
    expect(
      [command('git push'), worker({ tabTitle: '내 탭' }), worker({ gitRisks: ['훅 2개'] }), limit].map((request) => acceptsPrompt('auto', request, project))
    ).toEqual([false, false, false, false])
  })

  it('어느 셸에서 돌지에 맞춰 본다', () => {
    const cmd = { ...command("echo 'a & del /q src & echo b'"), shell: 'cmd' } as ApprovalRequest
    // 역슬래시는 PowerShell에서만 경로 구분이다
    expect([acceptsPrompt('auto', cmd, project), acceptsPrompt('auto', command('cat src\\a.ts'), project)]).toEqual([false, IS_WINDOWS])
  })

  it('매번 묻기는 모두 묻고, 모두 자동 수락은 모두 수락한다', () => {
    const all = [command('git push'), worker({ tabTitle: '내 탭' }), limit, relay]
    expect(all.some((request) => acceptsPrompt('ask', request, project))).toBe(false)
    expect(all.every((request) => acceptsPrompt('all', request, project))).toBe(true)
  })

  it('무엇을 수락했는지 한 줄로 적는다', () => {
    expect([command('npm test'), worker(), worker({ tabTitle: '내 탭' }), limit, relay].map(acceptedSummary)).toEqual([
      'npm test',
      '일꾼 띄우기: T1 제목',
      '탭 맡기기: T1 제목',
      '일꾼 수 늘리기: 8명',
      'T1 이어받기: Claude → Codex'
    ])
  })
})
