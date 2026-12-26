import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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

  test('설치하지 않고 켠 앱(dmg, 맥이 옮긴 임시 자리)은 바꿀 수 없으니 확인하지 않는다', () => {
    const moved = `${dir.replaceAll('\\', '/')}/AppTranslocation/x` // 맥의 경로 모양 (이 시험은 Windows에서도 돈다)
    mkdirSync(moved, { recursive: true })
    writeFileSync(join(moved, 'app-update.yml'), 'provider: github')
    expect(canSelfUpdate(true, moved)).toBe(false)
    expect(canSelfUpdate(true, '/Volumes/Grizz/Grizz.app/Contents/Resources')).toBe(false)
  })

  test('Windows 설치판은 늘 확인한다', () => {
    expect(canSelfUpdate(false, join(dir, 'none'))).toBe(true)
  })
})
