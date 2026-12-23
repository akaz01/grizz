// agy(Gemini) 대화 찾기 (agy의 파일은 읽기만 하고, 대화 내용은 열지 않는다)
// cache/last_conversations.json: 폴더마다 마지막 대화 번호 { "<폴더>": "<번호>" }. 첫 말을 보내면 바로 바뀐다. (실측 0.1초)
// conversations/<번호>.db: 대화 기록. 생긴 때로 언제 시작한 대화인지 안다.
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { SESSION_ID_PATTERN } from '../../shared/chat'
import { folderKey, type CodexSession } from './codexSessions'

export interface AgySessionQuery {
  /** 탭의 폴더 */
  cwd: string
  /** 이때부터 생긴 대화만 (ms) */
  bornAfter: number
}

export const agyHomeDir = (): string => join(homedir(), '.gemini', 'antigravity-cli')

/** 대화가 시작된 때 (ms). 지운 대화면 null */
async function bornAtOf(id: string, agyHome: string): Promise<number | null> {
  if (!SESSION_ID_PATTERN.test(id)) return null
  return (await stat(join(agyHome, 'conversations', `${id}.db`)).catch(() => null))?.birthtimeMs ?? null
}

/** 그 폴더의 마지막 대화가 bornAfter부터 시작한 것이면 그 대화 (agy는 폴더마다 마지막 것만 적어 둔다) */
export async function agySessionsBornSince({ cwd, bornAfter }: AgySessionQuery, agyHome: string): Promise<CodexSession[]> {
  try {
    const saved: unknown = JSON.parse(await readFile(join(agyHome, 'cache', 'last_conversations.json'), 'utf8'))
    if (typeof saved !== 'object' || saved === null) return []
    const id: unknown = Object.entries(saved).find(([folder]) => folderKey(folder) === folderKey(cwd))?.[1]
    if (typeof id !== 'string') return []
    const bornAt = await bornAtOf(id, agyHome)
    return bornAt !== null && bornAt >= bornAfter ? [{ id, bornAt }] : []
  } catch {
    return [] // agy를 쓴 적이 없거나 쓰는 중이라 반쯤 적힌 파일
  }
}

/** 그 번호의 대화를 이어 갈 수 있는지 */
export async function hasAgySession(id: string, agyHome: string): Promise<boolean> {
  return (await bornAtOf(id, agyHome)) !== null
}
