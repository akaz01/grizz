// 통로(pipe)에 접속하지 못하는 곳(Codex의 Windows 보안 상자 등)을 위한 우편함.
// `mterm`이 프로젝트 폴더 안 `.multiterm/mailbox/<번호>.req` 에 요청을 쓰면,
// 메인이 읽고 지운 뒤 `<번호>.res` 에 응답을 쓴다. 토큰 검사·속도 제한은 통로와 같다.
import { randomBytes } from 'node:crypto'
import { constants, realpathSync, watch, type FSWatcher } from 'node:fs'
import { lstat, open, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { renameSoon } from '../../cli/mailboxClient'
import {
  MAILBOX_DIR,
  MAILBOX_PARENT,
  MAX_CONTROL_REQUEST_BYTES,
  toAsciiJson,
  type ControlResponse
} from '../../shared/control'
import { keepPrivate } from './privateFolder'
import type { ControlAnswerer } from './controlServer'
import { signReply, type MailboxVerifier } from './mailboxSignature'

// 폴더가 아직 없을 때 생겼는지 확인하는 간격, 그리고 놓친 알림을 대비한 확인 간격
const CHECK_INTERVAL_MS = 1000
// 가져가지 않은 응답·쓰다 만 파일은 이만큼 지나면 지운다.
const STALE_MS = 60_000
const MAX_FILES_PER_SCAN = 50
/** 한 번에 읽어 보는 요청 수: 아직 기다릴 남의 요청은 처리한 수에 넣지 않는다 */
const MAX_READS_PER_SCAN = 5000
// 설치판과 Store판이 같은 프로젝트를 함께 열었을 때: 모르는 탭의 요청은 주인이 가져가게 이만큼 두었다가, 그대로면 거절한다.
const FOREIGN_GRACE_MS = 3000
const REQUEST_FILE = /^([0-9a-f]{32})\.req$/
// 우편함 안에서 지워도 되는 파일은 이 모양뿐이다. (다른 파일은 절대 건드리지 않는다)
// (res.taken: mterm이 가져가 읽던 응답. 읽다가 멈췄으면 남는다)
const LEFTOVER_FILE = /^[0-9a-f]{32}\.(req\.tmp|res|res\.tmp|res\.taken)$/

export function mailboxPathOf(projectPath: string): string {
  return join(projectPath, MAILBOX_PARENT, MAILBOX_DIR)
}

interface WatchedMailbox {
  watcher: FSWatcher | null
  timer: ReturnType<typeof setInterval>
  isScanning: boolean
  needsRescan: boolean
  /** 남의 요청이거나 읽지 못한 요청과 읽은 시각: 잠시 뒤에, 처음 보는 요청을 모두 읽은 다음에 다시 읽는다 */
  waiting: ReadonlyMap<string, number>
}

/** 링크(심볼릭 링크·정션)로 다른 곳을 가리키는 폴더면 쓰지 않는다. (엉뚱한 곳의 파일을 지우지 않게) */
async function isRealFolder(path: string): Promise<boolean> {
  try {
    const info = await lstat(path)
    return info.isDirectory() && !info.isSymbolicLink()
  } catch {
    return false
  }
}

/** 링크를 따라가지 않고, 통로(FIFO)에서 멈추지 않게 연다. (Windows에는 없는 값이라 lstat으로만 거른다) */
const OPEN_PLAIN = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)

/**
 * 요청 파일을 읽는다. 우편함은 프로젝트 안이라 무엇이든 놓일 수 있다: 받은 저장소에 든 링크, 끝없는 장치 파일 등.
 * 보통 파일이 아니면 null, 너무 크면 line이 null. 크기 정보를 믿지 않고 한도까지만 읽는다.
 */
async function readRequest(path: string): Promise<{ line: string | null; modifiedAt: number } | null> {
  if (!(await lstat(path)).isFile()) return null
  const handle = await open(path, OPEN_PLAIN)
  try {
    const info = await handle.stat()
    if (!info.isFile()) return null
    const buffer = Buffer.alloc(Math.min(info.size, MAX_CONTROL_REQUEST_BYTES) + 1)
    let total = 0
    while (total < buffer.length) {
      const { bytesRead } = await handle.read(buffer, total, buffer.length - total, total)
      if (bytesRead === 0) break
      total += bytesRead
    }
    const isTooLarge = total > MAX_CONTROL_REQUEST_BYTES
    return { line: isTooLarge ? null : buffer.toString('utf8', 0, total).trim(), modifiedAt: info.mtimeMs }
  } finally {
    await handle.close()
  }
}

export class ControlMailboxes {
  private readonly watched = new Map<string, WatchedMailbox>()

  constructor(
    private readonly answer: ControlAnswerer,
    /** 우편함 요청의 서명 확인 (파일에는 토큰이 없다) */
    private readonly verifier: MailboxVerifier
  ) {}

  /** 이 프로젝트의 우편함을 지켜보기 시작하고 우편함 경로를 돌려준다. (폴더는 mterm이 필요할 때 만든다) */
  watchProject(projectPath: string): string {
    const dir = mailboxPathOf(projectPath)
    if (!this.watched.has(dir)) this.start(dir)
    return dir
  }

  close(): void {
    for (const entry of this.watched.values()) {
      clearInterval(entry.timer)
      entry.watcher?.close()
    }
    this.watched.clear()
  }

  private start(dir: string): void {
    const entry: WatchedMailbox = {
      watcher: null,
      timer: setInterval(() => this.tick(dir, entry), CHECK_INTERVAL_MS),
      isScanning: false,
      needsRescan: false,
      waiting: new Map()
    }
    entry.timer.unref()
    this.watched.set(dir, entry)
    void keepPrivate(join(dir, '..'))
    this.tick(dir, entry)
  }

  /** 폴더가 생겼으면 알림을 걸고, 혹시 놓친 요청이 없는지 훑는다. */
  private tick(dir: string, entry: WatchedMailbox): void {
    if (!entry.watcher) {
      try {
        // 짧은 이름(8.3, 예: LEESUH~1)이 섞인 경로를 지켜보면 Node(libuv)가 파일 변화 때 프로세스째 죽는다.
        // 그래서 실제 긴 경로로 바꿔서 지켜본다.
        const watcher = watch(realpathSync.native(dir), () => void this.scan(dir, entry))
        watcher.on('error', () => {
          watcher.close()
          entry.watcher = null
        })
        entry.watcher = watcher
      } catch {
        return // 아직 폴더가 없다. 다음에 다시 본다.
      }
    }
    void this.scan(dir, entry)
  }

  private async scan(dir: string, entry: WatchedMailbox): Promise<void> {
    if (entry.isScanning) {
      entry.needsRescan = true
      return
    }
    entry.isScanning = true
    try {
      do {
        entry.needsRescan = false
        if (!(await isRealFolder(dir)) || !(await isRealFolder(join(dir, '..')))) return
        // 개수를 자르기 전에 폴더와 다른 이름을 거른다: 이름이 앞서는 쓸데없는 것이 진짜 요청을 가리지 않게
        const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
        const names = entries.filter((entry) => !entry.isDirectory()).map(({ name }) => name)
        const ids = names.flatMap((name) => REQUEST_FILE.exec(name)?.[1] ?? [])
        const now = Date.now()
        const waiting = new Map<string, number>()
        for (const id of ids) {
          const readAt = entry.waiting.get(id)
          if (readAt !== undefined) waiting.set(id, readAt)
        }
        const fresh = ids.filter((id) => !waiting.has(id))
        const unread = [...fresh, ...ids.filter((id) => now - (waiting.get(id) ?? now) >= FOREIGN_GRACE_MS)]
        let handled = 0
        for (const [index, id] of unread.slice(0, MAX_READS_PER_SCAN).entries()) {
          // 다시 읽는 동안 새 요청이 오면 그것부터 본다
          if (index >= fresh.length && entry.needsRescan) break
          if (await this.handleRequest(dir, id)) handled += 1
          else waiting.set(id, Date.now())
          if (handled >= MAX_FILES_PER_SCAN) break
        }
        entry.waiting = waiting
        // 읽지 못하고 남은 것은 다음 확인 때 읽는다. 바로 이어서 돌면 CPU를 계속 쓴다
        if (handled >= MAX_FILES_PER_SCAN) entry.needsRescan = true
        for (const name of names.filter((name) => LEFTOVER_FILE.test(name)).slice(0, MAX_FILES_PER_SCAN)) await this.removeIfStale(join(dir, name))
      } while (entry.needsRescan && this.watched.get(dir) === entry)
    } finally {
      entry.isScanning = false
    }
  }

  /** 가져왔으면 참, 주인이 가져가게 두었거나 이미 없으면 거짓 */
  private async handleRequest(dir: string, id: string): Promise<boolean> {
    const requestPath = join(dir, `${id}.req`)
    let line: string | null
    try {
      const request = await readRequest(requestPath)
      if (!request) {
        await rm(requestPath, { force: true }) // 링크면 링크만 지워진다
        return true
      }
      line = request.line
      if (line !== null && Math.abs(Date.now() - request.modifiedAt) < FOREIGN_GRACE_MS && this.verifier.isForeign(line)) return false
      await rm(requestPath, { force: true })
    } catch {
      return false // 이미 처리했거나 지워졌다.
    }
    // 답이 늦는 요청(`mterm wait`)이 다른 요청을 막지 않게, 기다리지 않고 따로 처리한다.
    void this.reply(dir, id, line)
    return true
  }

  private async reply(dir: string, id: string, line: string | null): Promise<void> {
    const tooLarge: ControlResponse = { ok: false, error: 'request too large' }
    const contents = line === null ? { body: toAsciiJson(tooLarge) } : await this.answerSigned(line)
    // 요청 번호로 이름을 지으면 그 이름의 링크를 미리 놓아 밖의 파일을 덮게 할 수 있다. 무작위 이름으로, 새 파일일 때만 쓴다.
    const temporary = join(dir, `${randomBytes(16).toString('hex')}.res.tmp`)
    if (!(await isRealFolder(dir)) || !(await isRealFolder(join(dir, '..')))) return
    try {
      await writeFile(temporary, `${JSON.stringify(contents)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
      // 받는 쪽이 같은 이름의 파일을 읽는 중이거나 백신이 검사 중이면 잠깐 실패하므로 몇 번 다시 해 본다.
      await renameSoon(temporary, join(dir, `${id}.res`))
    } catch {
      await rm(temporary, { force: true }).catch(() => {})
    }
  }

  /** 서명을 확인한 요청이면 응답에도 서명한다. (mterm은 서명이 맞는 응답만 믿는다) */
  private async answerSigned(line: string): Promise<{ body: string; mac?: string }> {
    const verified = this.verifier.verify(line)
    if (!verified.ok) return { body: toAsciiJson(verified) }
    const body = toAsciiJson(await this.answer(verified.data.line))
    return { body, mac: signReply(verified.data.token, verified.data.nonce, body) }
  }

  private async removeIfStale(path: string): Promise<void> {
    try {
      const info = await lstat(path)
      if (Date.now() - info.mtimeMs > STALE_MS) await rm(path, { force: true })
    } catch {
      // 이미 없어졌다.
    }
  }
}
