// 우편함: mterm 쪽이 요청 파일을 두면 메인 쪽이 서명을 확인하고 답 파일을 쓰는지, 실제 폴더로 확인한다.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  linkSync,
  lstatSync,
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

// 남의 서명 같은 요청은 앱이 3초를 두었다가 1초 간격으로 다시 보고 거절한다. 느린 PC(GitHub의 검사 컴퓨터)에서도 넉넉하게, 실제 mterm이 기다리는 15초보다는 짧게.
const PATIENT_MS = 12_000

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

    const response = await sendViaMailbox(mailbox, signedLine(token, 'status'), PATIENT_MS)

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
    await sendViaMailbox(mailbox, signedLine(token, 'ping'), PATIENT_MS)
    expect(written.join('')).not.toContain(token)
  })

  it('토큰을 그대로 적은 요청, 틀린 서명, 다시 보낸 요청, 오래된 요청은 거절한다', async () => {
    const { token, mailbox } = setup()
    const plain = await sendViaMailbox(mailbox, JSON.stringify({ token, command: 'ping' }), PATIENT_MS)
    expect(plain.ok).toBe(false)
    const forged = await sendViaMailbox(mailbox, signedLine('f'.repeat(64), 'ping'), PATIENT_MS)
    expect(forged.ok).toBe(false)
    const line = signedLine(token, 'ping')
    expect((await sendViaMailbox(mailbox, line, PATIENT_MS)).ok).toBe(true)
    expect(await sendViaMailbox(mailbox, line, PATIENT_MS)).toMatchObject({ ok: false, error: expect.stringContaining('already used') })
    const old = { tabId: 't1', nonce: randomBytes(16).toString('hex'), ts: Date.now() - 10 * 60_000, body: '{"command":"ping"}' }
    const stale = await sendViaMailbox(mailbox, JSON.stringify({ ...old, mac: signEnvelope(token, old) }), PATIENT_MS)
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
    const reply = await sendViaMailbox(mailbox, line, PATIENT_MS, (text) => readSignedReply(text, token, nonce))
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
      expect(await sendViaMailbox(mine.mailbox, signedLine(token, 'status'), PATIENT_MS)).toMatchObject({ ok: true, data: { project: { name: 'other' } } })
      expect(await sendViaMailbox(mine.mailbox, signedLine(mine.token, 'status'), PATIENT_MS)).toMatchObject({ ok: true, data: { project: { name: 'shop' } } })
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

  describe('미리 놓인 링크', () => {
    const ID = 'a'.repeat(32)

    function prepared(): { elsewhere: string; mailbox: string; open: () => void } {
      const root = mkdtempSync(join(tmpdir(), 'mterm-planted-'))
      const project = join(root, 'shop')
      const mailbox = mailboxPathOf(project)
      const elsewhere = join(root, 'elsewhere')
      mkdirSync(mailbox, { recursive: true })
      mkdirSync(elsewhere)
      const mailboxes = new ControlMailboxes(async () => ({ ok: true, data: null }), new MailboxVerifier(new ControlTokens()))
      cleanups.push(() => {
        mailboxes.close()
        rmSync(root, { recursive: true, force: true })
      })
      return { elsewhere, mailbox, open: () => void mailboxes.watchProject(project) }
    }

    // Windows에서 권한 없이 만들 수 있는 파일 링크는 하드 링크다. 심볼릭 링크와 똑같이, 그 이름에 쓰면 밖의 파일이 바뀐다.
    it('답을 쓸 때 요청 번호로 미리 놓은 링크를 따라가 밖의 파일을 덮지 않는다', async () => {
      const { elsewhere, mailbox, open } = prepared()
      const victim = join(elsewhere, 'profile.txt')
      writeFileSync(victim, '소중한 설정')
      linkSync(victim, join(mailbox, `${ID}.res.tmp`))
      linkSync(victim, join(mailbox, `${ID}.res`))
      writeFileSync(join(mailbox, `${ID}.req`), 'x')
      open()
      await expect.poll(() => lstatSync(join(mailbox, `${ID}.res`)).nlink, { timeout: 5000 }).toBe(1)
      expect(readFileSync(victim, 'utf8')).toBe('소중한 설정')
      expect(readFileSync(join(mailbox, `${ID}.res`), 'utf8')).toContain('body')
    })

    it('보통 파일이 아닌 요청은 읽지 않고 링크만 치운다', async () => {
      const { elsewhere, mailbox, open } = prepared()
      writeFileSync(join(elsewhere, 'keep.txt'), '비밀')
      symlinkSync(elsewhere, join(mailbox, `${ID}.req`), 'junction')
      open()
      await expect.poll(() => readdirSync(mailbox), { timeout: 5000 }).toEqual([])
      expect(readFileSync(join(elsewhere, 'keep.txt'), 'utf8')).toBe('비밀')
    })

    it('쓸데없는 파일이 이름이 앞서게 많이 놓여 있어도 요청을 처리한다', async () => {
      const { mailbox, open } = prepared()
      for (let index = 0; index < 60; index++) writeFileSync(join(mailbox, `0${index}.txt`), '')
      writeFileSync(join(mailbox, `${ID}.req`), 'x')
      open()
      await expect.poll(() => existsSync(join(mailbox, `${ID}.res`)), { timeout: 5000 }).toBe(true)
    })

    it('남의 요청(고친 시각이 미래인 것까지)과 요청 이름의 폴더가 많아도 내 요청을 바로 처리하고, 미래의 것은 남겨 두지 않는다', async () => {
      const { project, token, mailbox } = setup()
      mkdirSync(mailbox, { recursive: true })
      const future = new Date(Date.now() + 3_600_000)
      const idOf = (prefix: string, index: number): string => prefix + index.toString(16).padStart(32 - prefix.length, '0')
      for (let index = 0; index < 120; index++) {
        const path = join(mailbox, `${idOf('0', index)}.req`)
        writeFileSync(path, signedLine(token, 'ping', { tabId: 'someone-else' }))
        if (index % 2 === 0) utimesSync(path, future, future)
        mkdirSync(join(mailbox, `${idOf('1', index)}.req`))
        writeFileSync(join(mailbox, `${idOf('2', index)}.res`), '')
      }
      expect(await sendViaMailbox(mailboxPathOf(project), signedLine(token, 'ping'), 2500)).toMatchObject({ ok: true })
      await expect.poll(() => readdirSync(mailbox).filter((name) => /^0.*\.req$/.test(name)).length, { timeout: 8000 }).toBe(0)
    }, 15_000)

    it('읽을 수 없는 요청이나 남의 새 요청이 한 번에 볼 수보다 많아도 내 요청을 처리한다', async () => {
      const { project, token, mailbox } = setup()
      mkdirSync(mailbox, { recursive: true })
      for (let index = 0; index < 2100; index++) writeFileSync(join(mailbox, `0${index.toString(16).padStart(31, '0')}.req`), index < 60 ? 'x' : signedLine(token, 'ping', { tabId: 'someone-else' }))
      // 모두에게 읽기를 막는다 (Everyone의 번호)
      execFileSync('icacls', [join(mailbox, `${'0'.repeat(30)}*.req`), '/deny', '*S-1-1-0:(RD)', '/q'], { stdio: 'ignore', windowsHide: true })
      // 바쁜 PC에서는 9초 가까이 걸린다. 실제 mterm은 15초 이상 기다린다 (밀려서 못 보면 답이 아예 오지 않는다)
      expect(await sendViaMailbox(mailboxPathOf(project), signedLine(token, 'ping'), PATIENT_MS)).toMatchObject({ ok: true })
    }, 30_000)

    it('요청을 쓰기 전에, 폴더가 밖을 가리키는 링크면 그곳에 아무것도 만들지 않는다', async () => {
      const { elsewhere, mailbox } = prepared()
      const project = join(elsewhere, '..', 'linked')
      mkdirSync(project)
      symlinkSync(elsewhere, join(project, '.multiterm'), 'junction')
      await expect(sendViaMailbox(mailboxPathOf(project), '{}', 200)).rejects.toThrow(/link/)
      expect(readdirSync(elsewhere)).toEqual([])
      rmSync(join(mailbox), { recursive: true })
      symlinkSync(elsewhere, mailbox, 'junction')
      await expect(sendViaMailbox(mailbox, '{}', 200)).rejects.toThrow(/link/)
      expect(readdirSync(elsewhere)).toEqual([])
    })

    it('너무 큰 요청은 다 읽지 않고 거절한다', async () => {
      const { mailbox, open } = prepared()
      writeFileSync(join(mailbox, `${ID}.req`), 'x'.repeat(5_000_000))
      open()
      await expect.poll(() => existsSync(join(mailbox, `${ID}.res`)), { timeout: 5000 }).toBe(true)
      expect(readFileSync(join(mailbox, `${ID}.res`), 'utf8')).toContain('too large')
    })
  })

  it('우편함이 아닌 경로에는 요청을 쓰지 않는다', async () => {
    expect(isMailboxPath(join('C:\\shop', '.multiterm', 'mailbox'))).toBe(true)
    expect(isMailboxPath('C:\\Windows\\Temp')).toBe(false)
    await expect(sendViaMailbox('C:\\Windows\\Temp', '{}', 200)).rejects.toThrow()
  })

  it('우편함 폴더가 다른 곳을 가리키는 링크(정션)면 처리하지 않는다', async () => {
    const { project, token } = setup()
    const elsewhere = mkdtempSync(join(tmpdir(), 'mterm-elsewhere-'))
    cleanups.push(() => rmSync(elsewhere, { recursive: true, force: true }))
    mkdirSync(join(project, '.multiterm'))
    symlinkSync(elsewhere, join(project, '.multiterm', 'mailbox'), 'junction')

    await expect(sendViaMailbox(join(project, '.multiterm', 'mailbox'), signedLine(token, 'ping'), 2500)).rejects.toThrow(/link/)
    // 보내는 쪽이 확인하지 않는 옛 mterm이 써도 앱은 처리하지 않는다
    const request = join(elsewhere, `${'b'.repeat(32)}.req`)
    writeFileSync(request, signedLine(token, 'ping'))
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(existsSync(request)).toBe(true)
  })
})
