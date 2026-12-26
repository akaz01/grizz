import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { findClaudeExecutable, loadTranscript, pickClaudeSession, transcriptLineEvents } from '../../src/main/chat/claudeFiles'

const SESSION = '9a3f8d14-651e-404f-8451-11b403fa898f'
const cleanups: (() => void)[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mterm-claude-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

describe('findClaudeExecutable', () => {
  it('PATH의 claude.exe를 먼저 찾는다', () => {
    const bin = tempDir()
    writeFileSync(join(bin, 'claude.exe'), '')
    expect(findClaudeExecutable(bin, tempDir(), 'win32')).toBe(join(bin, 'claude.exe'))
  })

  it('npm 설치(claude.cmd)면 그 옆 node_modules의 실제 실행 파일을 찾는다', () => {
    const npm = tempDir()
    writeFileSync(join(npm, 'claude.cmd'), '')
    const exeDir = join(npm, 'node_modules', '@anthropic-ai', 'claude-code', 'bin')
    mkdirSync(exeDir, { recursive: true })
    writeFileSync(join(exeDir, 'claude.exe'), '')
    expect(findClaudeExecutable(['C:\\nowhere', npm].join(delimiter), tempDir(), 'win32')).toBe(join(exeDir, 'claude.exe'))
  })

  it('공식 설치 위치(~/.local/bin)도 보고, 없으면 null', () => {
    const home = tempDir()
    expect(findClaudeExecutable('', home, 'win32')).toBeNull()
    mkdirSync(join(home, '.local', 'bin'), { recursive: true })
    writeFileSync(join(home, '.local', 'bin', 'claude.exe'), '')
    expect(findClaudeExecutable('', home, 'win32')).toBe(join(home, '.local', 'bin', 'claude.exe'))
  })
})

describe('지난 대화 기록 읽기', () => {
  it('사용자 글·답·도구를 꺼내고, Claude 내부 글·하위 작업은 뺀다', () => {
    const line = (value: unknown): string => JSON.stringify(value)
    expect(transcriptLineEvents(line({ type: 'user', message: { role: 'user', content: '로그인 만들어 줘' } }))).toEqual([
      { type: 'user', text: '로그인 만들어 줘' }
    ])
    // 앱이 깨운 글은 사용자의 말로 보이지 않는다
    expect(transcriptLineEvents(line({ type: 'user', message: { content: [{ type: 'text', text: '[News from Grizz]\nT1 task_done' }] } }))).toEqual([{ type: 'wake' }])
    // 앱 이름이 Panelope였을 때의 대화도 마찬가지다
    expect(transcriptLineEvents(line({ type: 'user', message: { content: '[News from Panelope]\nT1 task_done' } }))).toEqual([{ type: 'wake' }])
    expect(transcriptLineEvents(line({ type: 'user', message: { content: '<local-command-stdout>x</local-command-stdout>' } }))).toEqual([])
    expect(transcriptLineEvents(line({ type: 'user', isMeta: true, message: { content: 'meta' } }))).toEqual([])
    expect(transcriptLineEvents(line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'sub' }] } }))).toEqual([])
    expect(transcriptLineEvents(line({ type: 'assistant', message: { content: [{ type: 'text', text: '네' }] } }))).toEqual([
      { type: 'text', text: '네' }
    ])
    expect(transcriptLineEvents('broken')).toEqual([])
  })

  it('~/.claude/projects 아래에서 대화 번호의 기록을 찾아 읽는다', () => {
    const home = tempDir()
    const folder = join(home, '.claude', 'projects', 'C--shop')
    mkdirSync(folder, { recursive: true })
    writeFileSync(
      join(folder, `${SESSION}.jsonl`),
      [
        JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: '질문' }] } }),
        JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '답' }] } })
      ].join('\n')
    )
    expect(loadTranscript(SESSION, home)).toEqual([
      { type: 'user', text: '질문' },
      { type: 'text', text: '답' }
    ])
    expect(loadTranscript('../../etc', home)).toEqual([])
    expect(loadTranscript('00000000-0000-0000-0000-000000000000', home)).toEqual([])
  })
})

describe('탭이 쓸 대화 고르기', () => {
  const NEW_ID = '11111111-2222-4333-8444-555555555555'
  const homeWith = (content: string | null): string => {
    const home = tempDir()
    const folder = join(home, '.claude', 'projects', 'C--shop')
    mkdirSync(folder, { recursive: true })
    if (content !== null) writeFileSync(join(folder, `${SESSION}.jsonl`), content)
    return home
  }

  it('나눈 말이 있는 대화면 이어 간다', () => {
    const home = homeWith(JSON.stringify({ type: 'user', message: { content: '로그인 만들어 줘' } }))
    expect(pickClaudeSession(SESSION, NEW_ID, home)).toEqual({ id: SESSION, isTalked: true })
  })

  it('아주 긴 기록의 끝에 큰 그림 한 줄만 있어도 이어 간다', () => {
    const image = JSON.stringify({ type: 'user', message: { content: [{ type: 'image', data: 'A'.repeat(5 * 1024 * 1024) }] } })
    expect(pickClaudeSession(SESSION, NEW_ID, homeWith(image))).toEqual({ id: SESSION, isTalked: true })
  })

  it('기록 파일이 없으면 새 번호로 시작한다 (기록이 다른 곳에 있어도 "이미 쓴 번호" 오류로 막히지 않게)', () => {
    expect(pickClaudeSession(SESSION, NEW_ID, homeWith(null))).toEqual({ id: NEW_ID, isTalked: false })
  })

  it('파일은 있는데 나눈 말이 없으면 새 번호로 시작한다 (그 번호는 이어 가지도 다시 쓰지도 못한다)', () => {
    const home = homeWith(JSON.stringify({ type: 'user', isMeta: true, message: { content: 'meta' } }))
    expect(pickClaudeSession(SESSION, NEW_ID, home)).toEqual({ id: NEW_ID, isTalked: false })
  })

  it('기억한 번호가 없으면 새 번호로 시작한다', () => {
    expect(pickClaudeSession(undefined, NEW_ID, homeWith(null))).toEqual({ id: NEW_ID, isTalked: false })
  })
})
