import { IS_MAC } from '../../src/shared/platform'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { codexSessionsBornSince, hasCodexSession } from '../../src/main/chat/codexSessions'

// 번호(UUIDv7) 앞부분이 만든 때: 2026-12-22 09:46:37 (한국 시간)
const ID = '01a29b36-ec46-7af1-867c-792a2362908f'
const CWD = IS_MAC ? '/work/shop' : 'C:\\work\\shop'

let codexHome: string
beforeEach(() => {
  codexHome = mkdtempSync(join(tmpdir(), 'mterm-codex-'))
})
afterEach(() => rmSync(codexHome, { recursive: true, force: true }))

function rollout(day: Date, text: string, extension = '.jsonl'): void {
  const two = (value: number): string => String(value).padStart(2, '0')
  const parts = [String(day.getFullYear()), two(day.getMonth() + 1), two(day.getDate())]
  const folder = join(codexHome, 'sessions', ...parts)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `rollout-${parts.join('-')}T09-46-37-${ID}${extension}`), text)
}

const meta = (cwd = CWD): string => `${JSON.stringify({ type: 'session_meta', payload: { id: ID, cwd, originator: 'codex-tui', thread_source: 'user' } })}\n`

describe('막 생긴 Codex 대화 찾기', () => {
  const find = (bornAfter: number, startedAfter = Date.now()): Promise<string[]> =>
    codexSessionsBornSince({ cwd: CWD, bornAfter, startedAfter }, codexHome).then((found) => found.map(({ id }) => id))

  it('그 폴더에서 막 생긴 대화를 찾는다 (대소문자·빗금 모양은 달라도 같은 폴더)', async () => {
    rollout(new Date(), meta(IS_MAC ? '/work/SHOP/' : 'c:/work/SHOP'))
    expect(await find(Date.now() - 5000)).toEqual([ID])
    expect(await find(Date.now() + 5000)).toEqual([])
  })

  it('어제 켜 둔 탭에서 오늘 처음 말해도 찾는다 (기록은 켠 날 폴더에 생긴다)', async () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000)
    rollout(yesterday, meta())
    expect(await find(Date.now() - 5000, yesterday.getTime())).toEqual([ID])
  })

  it('기록 폴더가 없거나 파일이 깨졌으면 빈 목록', async () => {
    expect(await find(0)).toEqual([])
    rollout(new Date(), 'broken')
    expect(await find(0)).toEqual([])
  })
})

describe('이어 갈 기록이 있는지', () => {
  it('보관하려고 압축한 기록도 있다고 본다', async () => {
    expect(await hasCodexSession(ID, codexHome)).toBe(false)
    rollout(new Date(2026, 11, 22), '', '.jsonl.zst')
    expect(await hasCodexSession(ID, codexHome)).toBe(true)
    expect(await hasCodexSession('01a29b36-ec46-7af1-867c-000000000000', codexHome)).toBe(false)
    expect(await hasCodexSession('../evil', codexHome)).toBe(false)
  })

  it('시간대가 바뀌어 날짜가 하루 어긋나도 찾는다', async () => {
    rollout(new Date(2026, 11, 21), '')
    expect(await hasCodexSession(ID, codexHome)).toBe(true)
  })
})
