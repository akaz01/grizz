// mterm 쪽 우편함: 통로(pipe)가 막혔을 때 프로젝트 폴더 안 `.multiterm/mailbox` 에 요청 파일을 두고 답을 기다린다.
import { randomBytes } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { MAILBOX_DIR, MAILBOX_PARENT, type ControlResponse } from '../shared/control'

const POLL_MS = 50

const RENAME_RETRIES = 10
const RENAME_RETRY_MS = 50

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Windows에서는 누가 파일을 잠깐 열고 있으면(백신 검사, 상대가 읽는 중) 이름 바꾸기가 실패한다.
 * 그런 잠깐의 실패만 짧게 몇 번 다시 해 본다.
 */
export async function renameSoon(
  from: string,
  to: string,
  renameFile: (from: string, to: string) => Promise<void> = rename
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await renameFile(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      const isBusy = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
      if (!isBusy || attempt >= RENAME_RETRIES) throw error
      await wait(RENAME_RETRY_MS)
    }
  }
}

/** 우편함 경로가 정말 `<프로젝트>\.multiterm\mailbox` 모양인지 (엉뚱한 곳에 토큰을 쓰지 않게) */
export function isMailboxPath(dir: string): boolean {
  return basename(dir) === MAILBOX_DIR && basename(dirname(dir)) === MAILBOX_PARENT
}

/** 우편함이나 그 위 폴더가 다른 곳을 가리키는 링크면 거절한다. 아직 없으면 괜찮다 */
async function refuseLinks(dir: string): Promise<void> {
  for (const folder of [dirname(dir), dir]) {
    const info = await lstat(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (info?.isSymbolicLink()) throw new Error(`the mailbox folder is a link to another place: ${folder}`)
  }
}

/** 우편함 폴더를 만들고, 그 안의 파일이 git에 섞이지 않게 `.multiterm/.gitignore` 를 둔다. */
async function prepare(dir: string): Promise<void> {
  // 받은 저장소에 든 링크일 수 있다: 만들기 전에 보고, 만드는 사이에 바뀌지 않았는지 뒤에도 본다
  await refuseLinks(dir)
  await mkdir(dir, { recursive: true })
  await refuseLinks(dir)
  await writeFile(join(dirname(dir), '.gitignore'), '*\n', { flag: 'wx' }).catch(() => {})
}

/** 응답 파일 내용을 읽는 방법. 믿을 수 없는 응답(서명이 틀림 등)이면 null을 돌려준다. */
export type ReplyReader = (fileText: string) => ControlResponse | null

const readUnsigned: ReplyReader = (fileText) => {
  try {
    const parsed = JSON.parse(fileText) as { body?: unknown }
    return typeof parsed.body === 'string' ? (JSON.parse(parsed.body) as ControlResponse) : null
  } catch {
    return null
  }
}

export async function sendViaMailbox(
  dir: string,
  line: string,
  timeoutMs: number,
  readReply: ReplyReader = readUnsigned
): Promise<ControlResponse> {
  if (!isMailboxPath(dir)) throw new Error('MULTITERM_MAILBOX is not a Grizz mailbox path')
  await prepare(dir)
  const id = randomBytes(16).toString('hex')
  const request = join(dir, `${id}.req`)
  const response = join(dir, `${id}.res`)
  const claimed = `${response}.taken`
  // 다 쓴 뒤에 이름을 바꿔야 멀티텀이 반쯤 쓴 파일을 읽지 않는다.
  await writeFile(`${request}.tmp`, `${line}\n`, { encoding: 'utf8', flag: 'wx' })
  await renameSoon(`${request}.tmp`, request)

  const deadline = Date.now() + timeoutMs
  let hasClaimed = false
  while (Date.now() < deadline) {
    await wait(POLL_MS)
    // 먼저 내 이름으로 옮겨 가져간 뒤 읽는다. 읽고 나서 지우는 사이에 들어온 진짜 응답을
    // 함께 지워 버리지 않게, 읽은 파일과 지우는 파일이 늘 같아야 한다.
    if (!hasClaimed) {
      if (!(await rename(response, claimed).then(() => true, () => false))) continue
      hasClaimed = true
    }
    const read = await readFile(claimed, 'utf8').then(
      (text) => ({ text }),
      (error: NodeJS.ErrnoException) => ({ code: error.code })
    )
    if (!('text' in read)) {
      // 잠깐 못 읽었으면(백신이 잡고 있는 등) 지우지 않고 다음에 다시 읽는다. 하나뿐인 진짜 응답일 수 있다.
      // 누가 지워서 아예 없어졌으면 새 응답을 다시 기다린다.
      if (read.code === 'ENOENT') hasClaimed = false
      continue
    }
    hasClaimed = false
    const text = read.text
    await rm(claimed, { force: true }).catch(() => {})
    // 서명이 맞지 않는 응답은 누군가 먼저 써 둔 가짜일 수 있다. 버리고 진짜 응답을 계속 기다린다.
    const reply = readReply(text.trim())
    if (reply) return reply
  }
  await rm(request, { force: true }).catch(() => {})
  await rm(claimed, { force: true }).catch(() => {})
  throw new Error('Grizz did not answer through the mailbox (is Grizz running?)')
}
