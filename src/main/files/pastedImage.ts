// 입력칸에 붙여넣은 그림(화면 캡처 등)을 프로젝트 안 `.multiterm/pastes/` 에 저장한다.
// AI에게는 글로 "@경로"만 보내므로, AI가 읽을 수 있는 파일이 있어야 한다.
import { randomBytes } from 'node:crypto'
import { lstat, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MAILBOX_PARENT } from '../../shared/control'
import type { Result } from '../../shared/ipc'
import { t } from '../../shared/i18n'

const PASTES_DIR = 'pastes'
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024

/** 파일 앞부분으로 알아보는 그림 종류 (Claude·Codex가 읽을 수 있는 것만) */
const IMAGE_KINDS: readonly { extension: string; matches: (bytes: Buffer) => boolean }[] = [
  { extension: 'png', matches: (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { extension: 'jpg', matches: (bytes) => bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) },
  { extension: 'gif', matches: (bytes) => /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6)) },
  { extension: 'webp', matches: (bytes) => bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP' }
]

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

/** 폴더가 진짜 폴더인지 (없으면 만든다). 링크·정션이면 프로젝트 밖일 수 있어 거절한다. */
async function ensureRealFolder(path: string): Promise<boolean> {
  await mkdir(path, { mode: 0o700 }).catch(() => undefined) // 이미 있으면 그대로 쓴다. (못 만들었으면 아래에서 걸린다)
  const info = await lstat(path).catch(() => null)
  return info !== null && info.isDirectory() && !info.isSymbolicLink()
}

function timestampOf(now: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0')
  const date = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`
  return `${date}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
}

/** 그림을 저장하고 프로젝트 기준 경로(/ 구분)를 돌려준다. 이름과 확장자는 여기서 정한다. */
export async function savePastedImage(projectPath: string, data: unknown, now = new Date()): Promise<Result<string>> {
  if (!(data instanceof Uint8Array) || data.length === 0) return fail(t('붙여넣은 그림을 읽지 못했어요.'))
  if (data.length > MAX_IMAGE_BYTES) return fail(t('그림이 너무 커요. (최대 {0}MB)', MAX_IMAGE_BYTES / 1024 / 1024))
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  const kind = IMAGE_KINDS.find((candidate) => candidate.matches(bytes))
  if (!kind) return fail(t('PNG·JPG·GIF·WebP 그림만 붙여넣을 수 있어요.'))

  const parent = join(projectPath, MAILBOX_PARENT)
  const folder = join(parent, PASTES_DIR)
  if (!(await ensureRealFolder(parent)) || !(await ensureRealFolder(folder))) return fail(t('그림을 저장할 폴더를 만들지 못했어요.'))
  // `.multiterm` 전체가 git에 섞이지 않게 한다. (이미 있으면 그대로)
  await writeFile(join(parent, '.gitignore'), '*\n', { flag: 'wx' }).catch(() => undefined)

  const name = `image-${timestampOf(now)}-${randomBytes(2).toString('hex')}.${kind.extension}`
  try {
    await writeFile(join(folder, name), bytes, { flag: 'wx' })
  } catch {
    return fail(t('그림을 저장하지 못했어요. 디스크 공간과 폴더 권한을 확인해 주세요.'))
  }
  return { ok: true, data: `${MAILBOX_PARENT}/${PASTES_DIR}/${name}` }
}
