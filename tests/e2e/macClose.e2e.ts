// 맥의 ⌘W: 맨 앞에 보이는 것부터 닫는다 (설정 창·파일 보기 → 터미널)
import { _electron as electron, expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test.skip(process.platform !== 'darwin', '맥에서만')

test('⌘W는 설정 창과 파일 보기를 먼저 닫고, 뒤의 터미널은 그대로 둔다', async () => {
  const root = mkdtempSync(join(tmpdir(), 'multiterm-e2e-close-'))
  const shop = join(root, 'shop')
  mkdirSync(shop)
  writeFileSync(join(shop, 'memo.txt'), '메모')
  const app = await electron.launch({ args: ['.'], env: { ...process.env, MULTITERM_E2E: '1', MULTITERM_RENDERER: 'dom', MULTITERM_USER_DATA: join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: 'Grizz에 오신 걸 환영해요' })).toBeVisible()
    await page.evaluate((path) => (window as unknown as { __multitermTest: { run(command: object): Promise<boolean> } }).__multitermTest.run({ type: 'addProject', path }), shop)
    await page.getByRole('button', { name: '새 터미널' }).click()
    const terminals = page.locator('.session__name').filter({ hasText: '터미널 1' })
    await expect(terminals).toHaveCount(1)

    await page.keyboard.press('Meta+Comma')
    const settings = page.getByRole('dialog', { name: '설정' })
    await expect(settings).toBeVisible()
    await page.keyboard.press('Meta+KeyW')
    await expect(settings).toBeHidden()
    await expect(terminals).toHaveCount(1)

    await page.keyboard.press('Meta+Shift+KeyE')
    await page.getByText('memo.txt').first().click()
    const view = page.locator('.fileview')
    await expect(view).toBeVisible()
    await page.keyboard.press('Meta+KeyW')
    await expect(view).toBeHidden()

    await page.keyboard.press('Meta+Shift+KeyE')
    await expect(terminals).toHaveCount(1)
    await page.keyboard.press('Meta+KeyW')
    await expect(terminals).toHaveCount(0)
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})
