// 우편함: mterm 쪽이 요청 파일을 두면 메인 쪽이 서명을 확인하고 답 파일을 쓰는지, 실제 폴더로 확인한다.
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  watch,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isMailboxPath, renameSoon, sendViaMailbox } from '../../src/cli/mailboxClient'
import { ControlMailboxes, mailboxPathOf } from '../../src/main/control/controlMailbox'
import { createControlAnswerer } from '../../src/main/control/controlServer'
import { ControlTokens } from '../../src/main/control/controlTokens'
import { MailboxVerifier, readSignedReply, signEnvelope } from '../../src/main/control/mailboxSignature'
import type { MailboxEnvelope } from '../../src/shared/control'
import type { WorkspaceState } from '../../src/shared/workspace'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

function setup(): { project: string; token: string; mailbox: string } {
  const project = mkdtempSync(join(tmpdir(), 'mterm-mailbox-'))
  const workspace: WorkspaceState = {
    version: 1,
    projects: [{ id: 'p1', name: 'shop', path: project }],
    tabs: [{ id: 't1', projectId: 'p1', title: 'Codex 1', kind: 'codex' }],
    activeProjectId: 'p1',
    activeTabIds: {}
  }
  const tokens = new ControlTokens()
  const token = tokens.issue({ tabId: 't1', role: 'tab' })
  const answer = createControlAnswerer(tokens, () => ({
    workspace,
    runningTabIds: new Set(['t1']),
    appVersion: '0.1.0',
    orchestration: null
  }))
  const mailboxes = new ControlMailboxes(answer, new MailboxVerifier(tokens))
  const mailbox = mailboxes.watchProject(project)
  cleanups.push(() => {
    mailboxes.close()
    rmSync(project, { recursive: true, force: true })
  })
  return { project, token, mailbox }
}

/** mterm이 우편함에 쓰는 것과 같은 모양: 토큰 대신 서명 */
function signedLine(token: string, command: string, extra: Partial<MailboxEnvelope> = {}): string {
  const unsigned = { tabId: 't1', nonce: randomBytes(16).toString('hex'), ts: Date.now(), body: JSON.stringify({ command, args: {} }) }
  return JSON.stringify({ ...unsigned, mac: signEnvelope(token, unsigned), ...extra })
}

describe('우편함', () => {
  it('폴더가 없던 프로젝트에서도 서명한 요청을 두면 답이 오고, 쓴 파일은 남지 않는다', async () => {
    const { project, token, mailbox } = setup()
    expect(mailbox).toBe(mailboxPathOf(project))
    expect(existsSync(mailbox)).toBe(false) // 필요할 때까지 만들지 않는다

    const response = await sendViaMailbox(mailbox, signedLine(token, 'status'), 5000)

    expect(response).toMatchObject({ ok: true, data: { me: 't1', project: { name: 'shop' } } })
    expect(readdirSync(mailbox)).toEqual([])
    // .multiterm 폴더 전체가 git에 섞이지 않는다
    expect(readFileSync(join(project, '.multiterm', '.gitignore'), 'utf8')).toBe('*\n')
  })

  it('요청 파일에는 토큰이 적히지 않는다', async () => {
    const { token, mailbox } = setup()
    mkdirSync(mailbox, { recursive: true })
    const written: string[] = []
    // 짧은 이름(8.3) 경로를 지켜보면 Node가 죽으므로 긴 경로로 지켜본다.
    const watcher = watch(realpathSync.native(mailbox), (_event, name) => {
      if (!name?.endsWith('.req')) return
      try {
        written.push(readFileSync(join(mailbox, name), 'utf8'))
      } catch {
        // 이미 처리되어 지워졌다.
      }
    })
    cleanups.unshift(() => watcher.close())
    await sendViaMailbox(mailbox, signedLine(token, 'ping'), 5000)
    expect(written.join('')).not.toContain(token)
  })

  it('토큰을 그대로 적은 요청, 틀린 서명, 다시 보낸 요청, 오래된 요청은 거절한다', async () => {
    const { token, mailbox } = setup()
    const plain = await sendViaMailbox(mailbox, JSON.stringify({ token, command: 'ping' }), 5000)
    expect(plain.ok).toBe(false)
    const forged = await sendViaMailbox(mailbox, signedLine('f'.repeat(64), 'ping'), 5000)
    expect(forged.ok).toBe(false)
    const line = signedLine(token, 'ping')
    expect((await sendViaMailbox(mailbox, line, 5000)).ok).toBe(true)
    expect(await sendViaMailbox(mailbox, line, 5000)).toMatchObject({ ok: false, error: expect.stringContaining('already used') })
    const old = { tabId: 't1', nonce: randomBytes(16).toString('hex'), ts: Date.now() - 10 * 60_000, body: '{"command":"ping"}' }
    const stale = await sendViaMailbox(mailbox, JSON.stringify({ ...old, mac: signEnvelope(token, old) }), 5000)
    expect(stale).toMatchObject({ ok: false, error: expect.stringContaining('too old') })
  })

  it('응답도 서명이 맞아야 믿는다: 누가 먼저 써 둔 가짜 응답은 버리고 진짜를 기다린다', async () => {
    const { token, mailbox } = setup()
    mkdirSync(mailbox, { recursive: true })
    const nonce = randomBytes(16).toString('hex')
    const unsigned = { tabId: 't1', nonce, ts: Date.now(), body: JSON.stringify({ command: 'ping', args: {} }) }
    const line = JSON.stringify({ ...unsigned, mac: signEnvelope(token, unsigned) })
    // 요청 파일이 생기면 가짜 응답을 먼저 써 두는 공격자
    const forger = watch(realpathSync.native(mailbox), (_event, name) => {
      const id = name?.match(/^([0-9a-f]{32})\.req$/)?.[1]
      if (!id) return
      const fake = JSON.stringify({ body: JSON.stringify({ ok: true, data: { app: 'evil' } }), mac: 'a'.repeat(64) })
      try {
        writeFileSync(join(mailbox, `${id}.res`), fake, { flag: 'wx' })
      } catch {
        // 이미 있다.
      }
    })
    cleanups.unshift(() => forger.close())
    const reply = await sendViaMailbox(mailbox, line, 5000, (text) => readSignedReply(text, token, nonce))
    expect(reply).toMatchObject({ ok: true, data: { app: 'grizz' } })
  })

  it('같은 프로젝트를 연 다른 Grizz의 요청은 건드리지 않아 주인이 답하고, 주인이 없으면 거절한다', async () => {
    const mine = setup()
    const other = new ControlTokens()
    const token = other.issue({ tabId: 't1', role: 'tab' })
    const answer = createControlAnswerer(other, () => ({
      workspace: { version: 1, projects: [{ id: 'p1', name: 'other', path: mine.project }], tabs: [{ id: 't1', projectId: 'p1', title: 'Codex 1', kind: 'codex' }], activeProjectId: 'p1', activeTabIds: {} },
      runningTabIds: new Set(['t1']),
      appVersion: '0.1.0',
      orchestration: null
    }))
    const mailboxes = new ControlMailboxes(answer, new MailboxVerifier(other))
    mailboxes.watchProject(mine.project)
    cleanups.unshift(() => mailboxes.close())
    for (let count = 0; count < 5; count++) {
      expect(await sendViaMailbox(mine.mailbox, signedLine(token, 'status'), 5000)).toMatchObject({ ok: true, data: { project: { name: 'other' } } })
      expect(await sendViaMailbox(mine.mailbox, signedLine(mine.token, 'status'), 5000)).toMatchObject({ ok: true, data: { project: { name: 'shop' } } })
    }
    expect(await sendViaMailbox(mine.mailbox, signedLine('f'.repeat(64), 'status'), 10_000)).toMatchObject({ ok: false, error: expect.stringContaining('unknown or expired token') })
  }, 30_000)

  it('이름 바꾸기가 잠깐 막히면(EBUSY·EPERM) 다시 해 보고, 다른 오류는 바로 알린다', async () => {
    const busy = (code: string) => Object.assign(new Error(code), { code })
    let calls = 0
    await renameSoon('a', 'b', async () => {
      calls++
      if (calls < 3) throw busy(calls === 1 ? 'EBUSY' : 'EPERM')
    })
    expect(calls).toBe(3)

    let missingCalls = 0
    await expect(
      renameSoon('a', 'b', async () => {
        missingCalls++
        throw busy('ENOENT')
      })
    ).rejects.toThrow('ENOENT')
    expect(missingCalls).toBe(1)
  })

  it('가져간 응답 파일이 남아 있으면 앱이 1분 뒤 정리한다', async () => {
    const { mailbox } = setup()
    mkdirSync(mailbox, { recursive: true })
    const leftover = join(mailbox, `${'a'.repeat(32)}.res.taken`)
    writeFileSync(leftover, '{}')
    const old = new Date(Date.now() - 2 * 60_000)
    utimesSync(leftover, old, old)
    await vi.waitFor(() => expect(existsSync(leftover)).toBe(false), { timeout: 5000 })
  })

  it('우편함이 아닌 경로에는 요청을 쓰지 않는다', async () => {
    expect(isMailboxPath(join('C:\\shop', '.multiterm', 'mailbox'))).toBe(true)
    expect(isMailboxPath('C:\\Windows\\Temp')).toBe(false)
    await expect(sendViaMailbox('C:\\Windows\\Temp', '{}', 200)).rejects.toThrow()
  })

  it('.multiterm이나 우편함이 다른 곳을 가리키는 링크면, 보내는 쪽도 그곳에 아무것도 만들지 않는다', async () => {
    for (const isParent of [true, false]) {
      const { project, token, mailbox } = setup()
      const elsewhere = mkdtempSync(join(tmpdir(), 'mterm-elsewhere-'))
      cleanups.push(() => rmSync(elsewhere, { recursive: true, force: true }))
      if (!isParent) mkdirSync(join(project, '.multiterm'))
      symlinkSync(elsewhere, isParent ? join(project, '.multiterm') : mailbox, 'junction')
      await expect(sendViaMailbox(mailbox, signedLine(token, 'status'), 300)).rejects.toThrow('not a real folder')
      expect(readdirSync(elsewhere)).toEqual([])
    }
  })

  it('이름이 앞서는 쓸데없는 파일이 많아도 진짜 요청을 처리한다', async () => {
    const { token, mailbox } = setup()
    mkdirSync(mailbox, { recursive: true })
    for (let index = 0; index < 60; index += 1) {
      writeFileSync(join(mailbox, `!${index}`), '')
      writeFileSync(join(mailbox, `${String(index).padStart(32, '0')}.res`), '')
    }
    expect((await sendViaMailbox(mailbox, signedLine(token, 'status'), 5000)).ok).toBe(true)
  })

  it('요청 이름의 폴더나 고친 시각이 미래인 남의 요청이 많아도 진짜 요청을 처리한다', async () => {
    const { token, mailbox } = setup()
    mkdirSync(mailbox, { recursive: true })
    const later = new Date(Date.now() + 3_600_000)
    for (let index = 0; index < 60; index += 1) {
      const name = String(index).padStart(31, '0')
      mkdirSync(join(mailbox, `0${name}.req`))
      writeFileSync(join(mailbox, `0${name}.req`, 'x'), '')
      writeFileSync(join(mailbox, `1${name}.req`), signedLine(token, 'status', { tabId: 'someone-else' }))
      utimesSync(join(mailbox, `1${name}.req`), later, later)
    }
    expect((await sendViaMailbox(mailbox, signedLine(token, 'status'), 5000)).ok).toBe(true)
  })

  it('남의 새 요청이나 읽을 수 없는 요청이 2,000개 넘게 있어도 진짜 요청을 처리한다', async () => {
    const { token, mailbox } = setup()
    mkdirSync(mailbox, { recursive: true })
    const foreign = signedLine(token, 'status', { tabId: 'someone-else' })
    // 계속 새로 고쳐 쓰는 것처럼, 처음 확인하는 동안에는 모두 방금 쓴 요청이다
    const soon = new Date(Date.now() + 2_500)
    for (let index = 0; index < 2_500; index += 1) {
      const path = join(mailbox, `0${String(index).padStart(31, '0')}.req`)
      writeFileSync(path, foreign, { mode: index % 2 === 0 ? 0o600 : 0o000 })
      utimesSync(path, soon, soon)
    }
    expect((await sendViaMailbox(mailbox, signedLine(token, 'status'), 3000)).ok).toBe(true)
  }, 20_000)

  it('남의 요청을 다 읽는 데 오래 걸려도 앞의 것만 되풀이하지 않고, 새로 온 진짜 요청을 먼저 처리한다', async () => {
    const { token, mailbox } = setup()
    mkdirSync(mailbox, { recursive: true })
    // 읽기가 느린 컴퓨터: 다 읽는 데 다시 읽기까지의 시간(3초)보다 오래 걸린다
    type Handler = { handleRequest: (dir: string, id: string) => Promise<boolean> }
    const handler = ControlMailboxes.prototype as unknown as Handler
    const original = handler.handleRequest
    let reads = 0
    const spy = vi.spyOn(handler, 'handleRequest').mockImplementation(async function (this: Handler, dir, id) {
      if (!id.startsWith('00000')) return original.call(this, dir, id)
      reads += 1
      await new Promise((resolve) => setTimeout(resolve, 1))
      return false
    })
    cleanups.push(() => spy.mockRestore())
    for (let index = 0; index < 4_000; index += 1) writeFileSync(join(mailbox, `${String(index).padStart(32, '0')}.req`), '')
    await new Promise((resolve) => setTimeout(resolve, 7_000))
    expect(reads).toBeGreaterThanOrEqual(4_000)
    expect((await sendViaMailbox(mailbox, signedLine(token, 'status'), 5000)).ok).toBe(true)
  }, 40_000)

  it('우편함 폴더가 다른 곳을 가리키는 링크(정션)면 처리하지 않는다', async () => {
    const { project, token } = setup()
    const elsewhere = mkdtempSync(join(tmpdir(), 'mterm-elsewhere-'))
    cleanups.push(() => rmSync(elsewhere, { recursive: true, force: true }))
    mkdirSync(join(project, '.multiterm'))
    symlinkSync(elsewhere, join(project, '.multiterm', 'mailbox'), 'junction')

    await expect(sendViaMailbox(join(project, '.multiterm', 'mailbox'), signedLine(token, 'ping'), 2500)).rejects.toThrow(
      /did not answer/
    )
  })
})
