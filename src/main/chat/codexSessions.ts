// Codex 대화 기록 찾기 (Codex의 파일은 읽기만 한다)
// 기록: <Codex 폴더>/sessions/<년>/<월>/<일>/rollout-<켠 때>-<번호>.jsonl (안 쓰면 .zst로 압축됨).
// 말을 처음 보낼 때 생기고, 폴더와 이름의 때는 이 컴퓨터 시간이다.
import { open, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { SESSION_ID_PATTERN } from '../../shared/chat'
import { readTail, statOf } from '../context/fileTail'
import { ROLE_KICKOFF } from '../workspace/workspaceModel'
import { hostPath, nameForm } from '../hostPath'

const DAY_MS = 24 * 60 * 60 * 1000
/** 이보다 오래 켜 둔 탭은 최근 날짜 폴더만 본다. */
const MAX_DAYS = 14
/** 첫 줄에 기본 지시문이 들어 있어 수십 KB이고, 첫 말은 그 바로 뒤에 온다. */
const HEAD_BYTES = 1024 * 1024
/** 허락 설정을 찾을 때 끝에서부터 읽는 가장 먼 거리 */
const FAR_TAIL_BYTES = 8 * 1024 * 1024
const ROLLOUT_NAME = /^rollout-[\dT-]{19}-([0-9a-f-]{36})\.jsonl(\.zst)?$/i

export interface CodexSessionQuery {
  /** 탭의 폴더 */
  cwd: string
  /** 이때부터 생긴 기록만 (ms) */
  bornAfter: number
  /** 탭을 켠 때 (ms). 날짜 폴더는 대화를 켠 날로 정해지므로 이날부터 찾는다 */
  startedAfter: number
}

export interface CodexSession {
  id: string
  /** 기록 파일이 생긴 때 (ms) */
  bornAt: number
}

/** 그날 켠 대화의 기록이 모이는 폴더 */
export function dayFolderOf(codexHome: string, time: number): string {
  const date = new Date(time)
  const two = (value: number): string => String(value).padStart(2, '0')
  return join(codexHome, 'sessions', String(date.getFullYear()), two(date.getMonth() + 1), two(date.getDate()))
}

/** 파일 앞부분 (큰 기록을 다 읽지 않게). 못 읽으면 빈 글 */
async function readHead(file: string): Promise<string> {
  try {
    const handle = await open(file, 'r')
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0)
      return buffer.toString('utf8', 0, bytesRead)
    } finally {
      await handle.close()
    }
  } catch {
    return ''
  }
}

export const folderKey = (path: string): string => nameForm(hostPath.resolve(path)).toLowerCase()

/** 사람이 터미널에서 그 폴더에 연 대화인지 (AI가 만든 하위 대화·`codex exec`·데스크톱 앱·지휘자·일꾼은 뺀다) */
function isOwnConversation(head: string, id: string, cwd: string): boolean {
  if (Object.values(ROLE_KICKOFF).some((kickoff) => head.includes(kickoff))) return false
  try {
    const { payload } = JSON.parse(head.split('\n', 1)[0]) as { payload?: Record<string, unknown> }
    return (
      payload?.id === id &&
      payload.originator === 'codex-tui' &&
      payload.thread_source === 'user' &&
      typeof payload.cwd === 'string' &&
      folderKey(payload.cwd) === folderKey(cwd)
    )
  } catch {
    return false
  }
}

/** 그 폴더에서 사람이 연 대화 중 bornAfter부터 기록이 생긴 것 (생긴 순서대로) */
export async function codexSessionsBornSince({ cwd, bornAfter, startedAfter }: CodexSessionQuery, codexHome: string): Promise<CodexSession[]> {
  const now = Date.now()
  const days = Math.min(MAX_DAYS, Math.ceil((now - startedAfter) / DAY_MS) + 1)
  const folders = Array.from({ length: days }, (_, index) => dayFolderOf(codexHome, now - index * DAY_MS))
  const found: CodexSession[] = []
  for (const folder of folders) {
    const names = await readdir(folder).catch(() => [])
    for (const name of names) {
      const match = ROLLOUT_NAME.exec(name)
      if (!match || match[2]) continue // 지금 쓰는 기록은 압축돼 있지 않다.
      const file = join(folder, name)
      const bornAt = (await stat(file).catch(() => null))?.birthtimeMs ?? 0
      const id = match[1].toLowerCase()
      if (bornAt >= bornAfter && SESSION_ID_PATTERN.test(id) && isOwnConversation(await readHead(file), id, cwd)) found.push({ id, bornAt })
    }
  }
  return found.sort((left, right) => left.bornAt - right.bornAt)
}

/** 그 번호의 기록이 있을 폴더: 번호(UUIDv7) 앞부분이 만든 때라 그날과 앞뒤 하루. (시간대가 바뀌었을 수 있다) */
function sessionFoldersOf(id: string, codexHome: string): string[] {
  if (!SESSION_ID_PATTERN.test(id)) return []
  const createdAt = parseInt(id.replace('-', '').slice(0, 12), 16)
  return [-DAY_MS, 0, DAY_MS].map((shift) => dayFolderOf(codexHome, createdAt + shift))
}

/** 그 번호의 기록 파일. (지우거나 보관함으로 옮긴 대화면 null) */
export async function findCodexSession(id: string, codexHome: string): Promise<string | null> {
  const files = await Promise.all(
    sessionFoldersOf(id, codexHome).map(async (folder) => (await readdir(folder).catch(() => [])).map((name) => ({ name, file: join(folder, name) })))
  )
  return files.flat().find(({ name }) => ROLLOUT_NAME.exec(name)?.[1].toLowerCase() === id.toLowerCase())?.file ?? null
}

/** Codex가 고치거나 실행하기 전에 사람에게 묻는지. free는 묻지 않는 설정 (예: codex --yolo) */
export type CodexFreedom = 'asks' | 'free' | 'unknown'

/** 기록 끝부분에 적힌 마지막 설정을 본다. 설정이 없으면 unknown */
export function codexFreedomIn(tail: string): CodexFreedom {
  for (const line of tail.split('\n').reverse()) {
    if (!line.includes('"turn_context"')) continue
    try {
      const { type, payload } = JSON.parse(line) as { type?: unknown; payload?: { approval_policy?: unknown; sandbox_policy?: { type?: unknown } } }
      if (type !== 'turn_context' || !payload?.approval_policy) continue
      return payload.approval_policy === 'never' || payload.sandbox_policy?.type === 'danger-full-access' ? 'free' : 'asks'
    } catch {
      // 앞이 잘린 줄이거나 대화 속의 같은 낱말: 그 앞의 설정을 찾는다.
    }
  }
  return 'unknown'
}

/** 그 대화의 Codex가 묻는 설정인지. 끝부분에 없으면 (긴 출력 뒤) 더 앞까지 한 번 더 읽는다. */
export async function codexFreedom(sessionId: string, codexHome: string): Promise<CodexFreedom> {
  const file = await findCodexSession(sessionId, codexHome)
  const found = file ? await statOf(file) : null
  if (!found) return 'unknown'
  const near = codexFreedomIn(await readTail(found))
  return near === 'unknown' ? codexFreedomIn(await readTail(found, FAR_TAIL_BYTES)) : near
}

/** 그 번호의 대화를 이어 갈 수 있는지 */
export async function hasCodexSession(id: string, codexHome: string): Promise<boolean> {
  return (await findCodexSession(id, codexHome)) !== null
}
