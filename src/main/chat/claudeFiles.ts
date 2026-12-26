// 설치된 Claude Code 실행 파일 찾기, 지난 대화 기록 읽기 (Claude의 파일은 읽기만 한다)
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { findProgram, isRunnable } from '../git/gitPath'
import { HOST_PLATFORM, type HostPlatform } from '../../shared/platform'
import type { ChatEvent } from '../../shared/chat'
import { GRIZZ_NEWS_HEADER, LEGACY_NEWS_HEADER } from '../../shared/control'
import { assistantEvents, cleanText, SESSION_ID_PATTERN, toolResultEvents } from './chatProtocol'

// npm으로 설치하면 claude.cmd가 이 위치의 claude.exe를 실행한다.
const NPM_EXE = join('node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')
const MAX_TRANSCRIPT_BYTES = 4 * 1024 * 1024
const MAX_TRANSCRIPT_EVENTS = 400

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * claude.exe(맥은 claude)의 전체 경로. 셸(cmd)을 거치지 않고 바로 실행하기 위해 .cmd 대신 실제 실행 파일을 찾는다.
 * 매번 새로 찾는다. (앱을 켠 뒤에 설치해도 알아채게)
 */
export function findClaudeExecutable(pathValue = process.env.PATH ?? '', home = homedir(), platform: HostPlatform = HOST_PLATFORM): string | null {
  if (platform !== 'win32') {
    const official = join(home, '.local', 'bin', 'claude')
    return findProgram('claude', pathValue) ?? (isRunnable(official) ? official : null)
  }
  const dirs = pathValue.split(delimiter).filter(Boolean)
  for (const dir of dirs) {
    const exe = join(dir, 'claude.exe')
    if (isFile(exe)) return exe
    // npm 설치: PATH에는 claude.cmd만 있고 실제 파일은 그 옆 node_modules 안에 있다.
    if (isFile(join(dir, 'claude.cmd')) && isFile(join(dir, NPM_EXE))) return join(dir, NPM_EXE)
  }
  // 공식 설치 프로그램의 기본 위치
  const native = join(home, '.local', 'bin', 'claude.exe')
  return isFile(native) ? native : null
}

/** 대화 번호의 기록 파일 (~/.claude/projects/<폴더 이름>/<번호>.jsonl) */
export function findTranscript(sessionId: string, home = homedir()): string | null {
  if (!SESSION_ID_PATTERN.test(sessionId)) return null
  const root = join(home, '.claude', 'projects')
  let folders: string[]
  try {
    folders = readdirSync(root)
  } catch {
    return null
  }
  for (const folder of folders) {
    const file = join(root, folder, `${sessionId}.jsonl`)
    if (existsSync(file)) return file
  }
  return null
}

/** 파일 끝부분만 읽는다. (아주 긴 대화도 앱이 멈추지 않게) */
function readTail(file: string): string {
  const size = statSync(file).size
  if (size <= MAX_TRANSCRIPT_BYTES) return readFileSync(file, 'utf8')
  const buffer = Buffer.alloc(MAX_TRANSCRIPT_BYTES)
  const handle = openSync(file, 'r')
  try {
    readSync(handle, buffer, 0, MAX_TRANSCRIPT_BYTES, size - MAX_TRANSCRIPT_BYTES)
  } finally {
    closeSync(handle)
  }
  const text = buffer.toString('utf8')
  return text.slice(text.indexOf('\n') + 1) // 잘린 첫 줄은 버린다.
}

function isTextPart(part: unknown): part is { type: 'text'; text: string } {
  return typeof part === 'object' && part !== null && (part as { type?: unknown }).type === 'text' && typeof (part as { text?: unknown }).text === 'string'
}

const messageText = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.filter(isTextPart).map((part) => part.text).join('\n') : ''

function userTextEvents(message: unknown): ChatEvent[] {
  if (typeof message !== 'object' || message === null) return []
  const content = (message as { content?: unknown }).content
  // "<local-command…>" 처럼 Claude가 넣은 글은 사용자의 말이 아니다.
  const isNews = [GRIZZ_NEWS_HEADER, LEGACY_NEWS_HEADER].some((header) => messageText(content).startsWith(header))
  if (isNews) return [{ type: 'wake' }]
  const isOwnWords = (text: string): boolean => text.trim().length > 0 && !text.trim().startsWith('<')
  if (typeof content === 'string') return isOwnWords(content) ? [{ type: 'user', text: cleanText(content, 100_000) }] : []
  if (!Array.isArray(content)) return []
  const text = content
    .filter(isTextPart)
    .map((part) => part.text)
    .filter(isOwnWords)
    .join('\n')
  return text ? [{ type: 'user', text: cleanText(text, 100_000) }] : []
}

/** 기록 한 줄을 채팅 사건으로 (하위 작업·Claude 내부 글은 뺀다) */
export function transcriptLineEvents(line: string): ChatEvent[] {
  let entry: unknown
  try {
    entry = JSON.parse(line)
  } catch {
    return []
  }
  if (typeof entry !== 'object' || entry === null) return []
  const fields = entry as Record<string, unknown>
  if (fields.isSidechain === true || fields.isMeta === true) return []
  if (fields.type === 'assistant') return assistantEvents(fields.message)
  if (fields.type === 'user') return [...userTextEvents(fields.message), ...toolResultEvents(fields.message)]
  return []
}

/** 지난 대화를 채팅 사건으로 읽는다. 못 읽으면 빈 목록. */
export function loadTranscript(sessionId: string, home = homedir()): ChatEvent[] {
  const file = findTranscript(sessionId, home)
  if (!file) return []
  try {
    const events = readTail(file).split(/\r?\n/).filter(Boolean).flatMap(transcriptLineEvents)
    return events.slice(-MAX_TRANSCRIPT_EVENTS)
  } catch {
    return []
  }
}

/** 탭이 쓸 Claude 대화: 번호와, 그 번호로 이미 나눈 말이 있는지 */
export interface ClaudeSession {
  id: string
  isTalked: boolean
}

/** 나눈 말이 있는 기록인지. 읽지 못했으면 있다고 본다. (잠깐 못 읽었다고 하던 대화를 버리지 않게) */
function hasTalk(file: string): boolean {
  try {
    // 아주 긴 기록은 끝부분만 읽으므로(큰 그림 한 줄뿐일 수 있다) 크기만으로 있다고 본다.
    if (statSync(file).size > MAX_TRANSCRIPT_BYTES) return true
    return readFileSync(file, 'utf8').split(/\r?\n/).some((line) => transcriptLineEvents(line).length > 0)
  } catch {
    return true
  }
}

/**
 * 보통 Claude 탭이 켜질 때 쓸 대화를 고른다. 나눈 말이 있으면 이어 가고, 없으면 새 번호로 시작한다.
 * (한 번 쓴 번호로는 새로 시작할 수 없어서, 이어 갈 말이 없으면 늘 새 번호를 쓴다)
 */
export function pickClaudeSession(savedId: string | undefined, newId: string, home = homedir()): ClaudeSession {
  const file = savedId ? findTranscript(savedId, home) : null
  return savedId && file && hasTalk(file) ? { id: savedId, isTalked: true } : { id: newId, isTalked: false }
}

/** 그 번호의 프로그램이 켜져 있는지 (신호 0은 끄지 않고 있는지만 본다) */
export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code === 'EPERM' // 있지만 건드릴 수 없는 프로그램
  }
}

export interface LiveClaude {
  pid: number
  sessionId: string
  /** 켠 폴더 (적혀 있지 않으면 null) */
  cwd: string | null
}

/**
 * 사람이 쓰고 있는 Claude들 (최근에 적은 것이 뒤에 온다. 다른 프로그램이 부른 것은 뺀다)
 * ~/.claude/sessions/<프로그램 번호>.json 에 있고 /clear 하면 대화 번호가 바뀐다. 갑자기 꺼진 Claude의 파일은 남을 수 있어 뺀다.
 */
export async function liveClaudes(home = homedir(), isAlive: (pid: number) => boolean = isRunning): Promise<readonly LiveClaude[]> {
  const folder = join(home, '.claude', 'sessions')
  const names = (await readdir(folder).catch(() => [])).filter((name) => /^\d+\.json$/.test(name) && isAlive(Number.parseInt(name, 10)))
  const entries = await Promise.all(
    names.map(async (name) => {
      try {
        const file = join(folder, name)
        const { sessionId, cwd, kind } = JSON.parse(await readFile(file, 'utf8')) as { sessionId?: unknown; cwd?: unknown; kind?: unknown }
        if (typeof kind === 'string' && kind !== 'interactive') return null
        if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) return null
        return { pid: Number.parseInt(name, 10), sessionId, cwd: typeof cwd === 'string' ? cwd : null, writtenAt: (await stat(file)).mtimeMs }
      } catch {
        return null // 쓰는 중이거나 막 꺼졌다.
      }
    })
  )
  const found = entries.filter((entry) => entry !== null).sort((left, right) => left.writtenAt - right.writtenAt)
  return found.map(({ pid, sessionId, cwd }) => ({ pid, sessionId, cwd }))
}

/** 켜져 있는 Claude들이 지금 하는 대화: 프로그램 번호 → 대화 번호 */
export async function liveClaudeSessions(home = homedir(), isAlive: (pid: number) => boolean = isRunning): Promise<ReadonlyMap<number, string>> {
  return new Map((await liveClaudes(home, isAlive)).map(({ pid, sessionId }) => [pid, sessionId]))
}
