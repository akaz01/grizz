// agy(Gemini) 지휘자·일꾼을 띄우기 전에 프로젝트 폴더를 확인한다. (파일이 있는지만 보고 내용은 읽지 않는다)
// - agy는 믿은 폴더의 .agents(이름 네 가지) 안에 든 hook·MCP·플러그인을 불러와 명령을 묻지 않고 돌릴 수 있다. 폴더를 믿은 뒤에 (git pull 등으로)
//   들어온 것일 수도 있으므로, 있으면 띄우지 않는다. (Codex 지휘자의 .codex와 같은 기준. 사용자 홈의 것은 사용자가 직접 둔 것이라 막지 않는다)
// - 지휘자가 묻지 않고 쓰는 .multiterm/runs가 다른 폴더로 가는 링크면, 그 폴더에 묻지 않고 쓰게 되므로 띄우지 않는다.
import { lstat, readdir, realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { Result } from '../../shared/ipc'
import { t, type TextKey } from '../../shared/i18n'

/** agy가 프로젝트 설정 폴더로 읽는 이름들 */
export const AGY_CONFIG_FOLDERS = ['.agents', '.agent', '_agents', '_agent'] as const
const RISKY_ENTRIES = ['hooks.json', 'mcp_config.json', 'plugins', 'plugins.json'] as const
const RISKY_PATHS = AGY_CONFIG_FOLDERS.flatMap((folder) => RISKY_ENTRIES.map((name) => join(folder, name)))

const FOLDER_CONFIG: TextKey =
  '이 프로젝트(또는 그 위 폴더)에 묻지 않고 명령을 실행할 수 있는 agy 설정이 있어서 Gemini(agy)를 안전하게 띄울 수 없어요({0}). 설정에서 다른 AI로 바꾸거나, 그 파일을 확인하고 옮긴 뒤 다시 열어 주세요.'
const NOT_CHECKED: TextKey = '프로젝트 폴더를 확인하지 못해 Gemini(agy)를 띄우지 않았어요. 잠시 뒤 다시 열어 주세요.'
const LINKED_RUNS: TextKey = '지휘 폴더(.multiterm)가 다른 곳으로 연결된 링크라서 Gemini(agy)를 안전하게 띄울 수 없어요. 그 폴더를 직접 확인해 주세요.'

/** 없으면 null. 읽지 못하면(권한 등) 던진다: 없는 것으로 여기면 안 된다 */
async function look(path: string): Promise<{ isLink: boolean } | null> {
  try {
    return { isLink: (await lstat(path)).isSymbolicLink() }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw error
  }
}

/** 지휘 폴더나 그 안의 지휘별 폴더가 다른 곳으로 가는 링크인지 */
async function hasLinkedRuns(folder: string): Promise<boolean> {
  const mailbox = join(folder, '.multiterm')
  const runs = join(mailbox, 'runs')
  if ((await look(mailbox))?.isLink) return true
  const found = await look(runs)
  return found !== null && (found.isLink || (await readdir(runs, { withFileTypes: true })).some((entry) => entry.isSymbolicLink()))
}
const sameFolder = (a: string, b: string): boolean => resolve(a).toLowerCase() === resolve(b).toLowerCase()

/** start와 그 위 폴더들(드라이브 끝까지, 홈은 뺀다)에서 처음 찾은 위험한 agy 설정 */
async function firstConfig(start: string, homes: readonly string[]): Promise<string | null> {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    const candidates = homes.some((home) => sameFolder(home, dir)) ? [] : RISKY_PATHS.map((path) => join(dir, path))
    for (const path of candidates) if (await look(path)) return path
    if (dirname(dir) === dir) return null
  }
}

/** 그 폴더에서 agy 지휘자·일꾼을 띄워도 되는지. 원래 경로와 실제 경로(링크를 따라간 것)를 모두 본다. */
export async function checkAgyProject(folder: string, home: string): Promise<Result<null>> {
  try {
    return await check(folder, home)
  } catch {
    return { ok: false, error: t(NOT_CHECKED) }
  }
}

async function check(folder: string, home: string): Promise<Result<null>> {
  const [real, realHome] = await Promise.all([folder, home].map((path) => realpath(path).catch(() => path)))
  const homes = [home, realHome]
  const found = (await firstConfig(folder, homes)) ?? (await firstConfig(real, homes))
  if (found) return { ok: false, error: t(FOLDER_CONFIG, found) }
  if (await hasLinkedRuns(folder)) return { ok: false, error: t(LINKED_RUNS) }
  return { ok: true, data: null }
}
