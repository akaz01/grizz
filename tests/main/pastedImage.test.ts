import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_IMAGE_BYTES, savePastedImage } from '../../src/main/files/pastedImage'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const NOW = new Date(2026, 11, 22, 9, 5, 7)
const cleanups: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mterm-paste-'))
  cleanups.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('붙여넣은 그림 저장', () => {
  it('.multiterm/pastes 에 저장하고 프로젝트 기준 경로를 돌려준다 (git에는 섞이지 않게)', async () => {
    const project = tempDir()
    const saved = await savePastedImage(project, PNG, NOW)
    if (!saved.ok) throw new Error(saved.error)
    expect(saved.data).toMatch(/^\.multiterm\/pastes\/image-20261222-090507-[0-9a-f]{4}\.png$/)
    expect(new Uint8Array(readFileSync(join(project, saved.data)))).toEqual(PNG)
    expect(readFileSync(join(project, '.multiterm', '.gitignore'), 'utf8')).toBe('*\n')
  })

  it('확장자는 화면이 알려 준 이름이 아니라 실제 내용으로 정한다', async () => {
    const jpeg = await savePastedImage(tempDir(), new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]), NOW)
    expect(jpeg.ok && jpeg.data.endsWith('.jpg')).toBe(true)
  })

  it('그림이 아니거나, 비었거나, 너무 크면 저장하지 않는다', async () => {
    const project = tempDir()
    const tooBig = new Uint8Array(MAX_IMAGE_BYTES + 1)
    tooBig.set(PNG)
    for (const input of [new Uint8Array([0x4d, 0x5a, 0x90, 0]), new Uint8Array(), tooBig, 'text', null]) {
      expect((await savePastedImage(project, input, NOW)).ok).toBe(false)
    }
    expect(existsSync(join(project, '.multiterm'))).toBe(false)
  })

  it('.multiterm 이나 pastes 가 다른 곳을 가리키는 링크면 따라가지 않는다', async () => {
    const outside = tempDir()
    const linkedParent = tempDir()
    symlinkSync(outside, join(linkedParent, '.multiterm'), 'junction')
    expect((await savePastedImage(linkedParent, PNG, NOW)).ok).toBe(false)

    const linkedFolder = tempDir()
    mkdirSync(join(linkedFolder, '.multiterm'))
    symlinkSync(outside, join(linkedFolder, '.multiterm', 'pastes'), 'junction')
    expect((await savePastedImage(linkedFolder, PNG, NOW)).ok).toBe(false)
    expect(existsSync(join(outside, 'pastes'))).toBe(false)
  })
})
