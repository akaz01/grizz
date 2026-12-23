import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileInside } from '../../src/main/orchestration/workerFiles'

describe('격리 일꾼 폴더의 파일 읽기', () => {
  let root: string
  let work: string
  let mailbox: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'mterm-files-'))
    work = join(root, 'work')
    mailbox = join(work, '.multiterm')
    await mkdir(mailbox, { recursive: true })
    await writeFile(join(root, 'secret.txt'), '밖의 파일', 'utf8')
    await writeFile(join(mailbox, 'ask.md'), '질문이에요', 'utf8')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('.multiterm 안의 보통 파일은 읽는다', async () => {
    expect(await readFileInside(work, mailbox, '.multiterm/ask.md', 1024)).toEqual({ ok: true, data: '질문이에요' })
  })

  it('../ 나 절대 경로로 밖을 가리키면 거절한다', async () => {
    expect((await readFileInside(work, mailbox, '../secret.txt', 1024)).ok).toBe(false)
    expect((await readFileInside(work, mailbox, join(root, 'secret.txt'), 1024)).ok).toBe(false)
  })

  it('안에 만든 링크(junction)가 밖을 가리키면 따라가지 않는다', async () => {
    await symlink(root, join(mailbox, 'link'), 'junction')
    expect(await readFileInside(work, mailbox, '.multiterm/link/secret.txt', 1024)).toMatchObject({ ok: false })
  })

  it('폴더나 너무 큰 파일은 읽기 전에 거절한다', async () => {
    await mkdir(join(mailbox, 'dir'))
    expect((await readFileInside(work, mailbox, '.multiterm/dir', 1024)).ok).toBe(false)
    await writeFile(join(mailbox, 'big.md'), 'x'.repeat(2048), 'utf8')
    expect(await readFileInside(work, mailbox, '.multiterm/big.md', 1024)).toMatchObject({ ok: false, error: expect.stringContaining('too large') })
  })
})
