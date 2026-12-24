// 통로(pipe)에 접속하지 못하는 곳(Codex의 Windows 보안 상자 등)을 위한 우편함.
// `mterm`이 프로젝트 폴더 안 `.multiterm/mailbox/<번호>.req` 에 요청을 쓰면,
// 메인이 읽고 지운 뒤 `<번호>.res` 에 응답을 쓴다. 토큰 검사·속도 제한은 통로와 같다.
import { realpathSync, watch, type FSWatcher } from 'node:fs'
import { lstat, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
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
      needsRescan: false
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
        const names = await readdir(dir).catch(() => [] as string[])
        for (const name of names.slice(0, MAX_FILES_PER_SCAN)) {
          const id = REQUEST_FILE.exec(name)?.[1]
          if (id) await this.handleRequest(dir, id)
          else if (LEFTOVER_FILE.test(name)) await this.removeIfStale(join(dir, name))
        }
      } while (entry.needsRescan)
    } finally {
      entry.isScanning = false
    }
  }

  private async handleRequest(dir: string, id: string): Promise<void> {
    const requestPath = join(dir, `${id}.req`)
    let line: string | null
    try {
      const info = await stat(requestPath)
      line = info.size > MAX_CONTROL_REQUEST_BYTES ? null : (await readFile(requestPath, 'utf8')).trim()
      if (line !== null && Date.now() - info.mtimeMs < FOREIGN_GRACE_MS && this.verifier.isForeign(line)) return
      await rm(requestPath, { force: true })
    } catch {
      return // 이미 처리했거나 지워졌다.
    }
    // 답이 늦는 요청(`mterm wait`)이 다른 요청을 막지 않게, 기다리지 않고 따로 처리한다.
    void this.reply(dir, id, line)
  }

  private async reply(dir: string, id: string, line: string | null): Promise<void> {
    const tooLarge: ControlResponse = { ok: false, error: 'request too large' }
    const contents = line === null ? { body: toAsciiJson(tooLarge) } : await this.answerSigned(line)
    const temporary = join(dir, `${id}.res.tmp`)
    try {
      await writeFile(temporary, `${JSON.stringify(contents)}\n`, 'utf8')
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
      const info = await stat(path)
      if (Date.now() - info.mtimeMs > STALE_MS) await rm(path, { force: true })
    } catch {
      // 이미 없어졌다.
    }
  }
}
