import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { canSelfUpdate } from '../../src/main/update/macUpdate'

const dir = mkdtempSync(join(tmpdir(), 'grizz-mac-update-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('스스로 업데이트할 수 있는지', () => {
  test('서명하지 않은 맥 앱에는 받을 곳이 없어 확인하지 않고, 서명한 앱은 확인한다', () => {
    expect(canSelfUpdate(true, dir)).toBe(false)
    writeFileSync(join(dir, 'app-update.yml'), 'provider: github')
    expect(canSelfUpdate(true, dir)).toBe(true)
  })

  test('Windows 설치판은 늘 확인한다', () => {
    expect(canSelfUpdate(false, join(dir, 'none'))).toBe(true)
  })
})
