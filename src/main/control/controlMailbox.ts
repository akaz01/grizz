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
import type { ControlAnswerer } from './controlServer'
import { signReply, type MailboxVerifier } from './mailboxSignature'

// 폴더가 아직 없을 때 생겼는지 확인하는 간격, 그리고 놓친 알림을 대비한 확인 간격
const CHECK_INTERVAL_MS = 1000
// 가져가지 않은 응답·쓰다 만 파일은 이만큼 지나면 지운다.
const STALE_MS = 60_000
const MAX_FILES_PER_SCAN = 50
/** 읽지 못한 요청을 다시 열어 보기까지 */
const RETRY_MS = 1000
/** 한 번에 열어 보는 요청의 최대 수 (남의 요청은 그대로 두므로 처리한 수에 들지 않는다) */
const MAX_REQUESTS_SEEN = 2000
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
  /** 두고 온 요청들과, 다시 열어 볼 때 */
  later: Map<string, number>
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
      later: new Map()
    }
    entry.timer.unref()
    this.watched.set(dir, entry)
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
        const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
        // 진짜 폴더는 요청이 아니다. (폴더를 가리키는 링크는 여기서 폴더로 보이지 않는다)
        const names = entries.filter((item) => !item.isDirectory()).map((item) => item.name)
        // 쓸데없는 것이 앞에 많아도 진짜 요청이 밀리지 않게, 처리한 것만 센다
        let handled = 0
        // 남의 묵은 요청을 거절하느라 내 요청이 밀리지 않게 따로 센다
        let refused = 0
        // 두고 온 것(남의 새 요청, 지금 읽을 수 없는 것)은 때가 될 때까지 다시 열지 않는다: 뒤의 진짜 요청이 밀리거나 CPU를 계속 쓰지 않게
        const now = Date.now()
        const requests = names.filter((item) => REQUEST_FILE.test(item))
        const there = new Set(requests)
        entry.later = new Map([...entry.later].filter(([name, time]) => time > now && there.has(name)))
        for (const name of requests.filter((item) => !entry.later.has(item)).slice(0, MAX_REQUESTS_SEEN)) {
          if (handled >= MAX_FILES_PER_SCAN) break
          const outcome = await this.handleRequest(dir, REQUEST_FILE.exec(name)?.[1] ?? '', refused < MAX_FILES_PER_SCAN)
          if (outcome === 'mine') handled++
          else if (outcome === 'foreign') refused++
          else entry.later.set(name, outcome)
        }
        for (const name of names.filter((item) => LEFTOVER_FILE.test(item)).slice(0, MAX_FILES_PER_SCAN)) await this.removeIfStale(join(dir, name))
      } while (entry.needsRescan)
    } finally {
      entry.isScanning = false
    }
  }

  /** 요청 하나를 가져간다. 남의 것이라 두었거나 읽지 못했으면 다시 열어 볼 때를 돌려준다. canRefuse: 남의 묵은 요청을 지금 거절해도 되는지 */
  private async handleRequest(dir: string, id: string, canRefuse: boolean): Promise<'mine' | 'foreign' | number> {
    const requestPath = join(dir, `${id}.req`)
    let line: string | null
    let isForeign = false
    try {
      const request = await readRequest(requestPath)
      if (!request) {
        await rm(requestPath, { force: true }) // 링크면 링크만 지워진다
        return 'foreign'
      }
      line = request.line
      // 고친 시각이 미래로 적힌 것은 기다려 주지 않는다: 그대로 두면 끝없이 남는다
      const isFresh = Math.abs(Date.now() - request.modifiedAt) < FOREIGN_GRACE_MS
      isForeign = line !== null && this.verifier.isForeign(line)
      if (isForeign && isFresh) return request.modifiedAt + FOREIGN_GRACE_MS
      if (isForeign && !canRefuse) return Date.now() + RETRY_MS
      await rm(requestPath, { force: true })
    } catch {
      return Date.now() + RETRY_MS // 이미 지워졌거나, 쓰는 중이거나, 읽을 수 없다.
    }
    // 답이 늦는 요청(`mterm wait`)이 다른 요청을 막지 않게, 기다리지 않고 따로 처리한다.
    void this.reply(dir, id, line)
    return isForeign ? 'foreign' : 'mine'
  }

  private async reply(dir: string, id: string, line: string | null): Promise<void> {
    const tooLarge: ControlResponse = { ok: false, error: 'request too large' }
    const contents = line === null ? { body: toAsciiJson(tooLarge) } : await this.answerSigned(line)
    // 요청 번호로 이름을 지으면 그 이름의 링크를 미리 놓아 밖의 파일을 덮게 할 수 있다. 무작위 이름으로, 새 파일일 때만 쓴다.
    const temporary = join(dir, `${randomBytes(16).toString('hex')}.res.tmp`)
    if (!(await isRealFolder(dir)) || !(await isRealFolder(join(dir, '..')))) return
    try {
      await writeFile(temporary, `${JSON.stringify(contents)}\n`, { encoding: 'utf8', flag: 'wx' })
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
