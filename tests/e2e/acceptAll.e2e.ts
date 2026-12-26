// 실제 앱에서 "모두 자동 수락": 처음 한 번 안내, 켜져 있다는 작은 표시, 앱을 다시 켰을 때 이전 방식으로 돌아가는지
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'multiterm-e2e-accept-'))
const [userDataDir, shopDir] = ['data', 'shop'].map((name) => join(root, name))
/** 그림을 남길 폴더 (손으로 볼 때만) */
const SHOTS = process.env.GRIZZ_SHOTS

let app: ElectronApplication
let page: Page

const shot = async (name: string): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}
const run = (command: object): Promise<boolean> =>
  page.evaluate((given) => (window as unknown as { __multitermTest: { run(command: object): Promise<boolean> } }).__multitermTest.run(given), command)
const chip = () => page.getByRole('button', { name: /^허락:/ })
const dialog = () => page.getByRole('dialog', { name: '모두 자동 수락을 켤까요?' })
const opener = () => page.getByRole('button', { name: /^Orchestrator (패널 )?열기/ })
const panel = () => page.getByRole('complementary', { name: 'Orchestrator' })

async function launch(): Promise<void> {
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, MULTITERM_E2E: '1', MULTITERM_RENDERER: 'dom', MULTITERM_E2E_FAKE_CLAUDE: join(__dirname, 'fixtures', 'fakeClaude.mjs'), MULTITERM_USER_DATA: userDataDir }
  })
  page = await app.firstWindow()
}

async function openPanel(): Promise<void> {
  await expect(chip().or(opener()).first()).toBeVisible({ timeout: 20_000 })
  if (!(await chip().isVisible())) await opener().click()
  await expect(chip()).toBeVisible({ timeout: 20_000 })
}

async function choose(name: RegExp): Promise<void> {
  await chip().click()
  await page.getByRole('menuitemradio', { name }).click()
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  mkdirSync(shopDir, { recursive: true })
  mkdirSync(userDataDir)
  await launch()
  await expect(page.getByRole('heading', { name: 'Grizz에 오신 걸 환영해요' })).toBeVisible()
  await run({ type: 'addProject', path: shopDir })
  await page.getByRole('button', { name: '새 터미널' }).click()
})

test.afterAll(async () => {
  await app?.close()
  rmSync(root, { recursive: true, force: true })
})

test('처음 켤 때만 안내하고, 취소하면 켜지지 않는다', async () => {
  await openPanel()
  await choose(/^자동 수락/)
  await expect(chip()).toHaveAccessibleName('허락: 자동 수락')
  await choose(/^모두 자동 수락/)
  await expect(dialog()).toContainText('이전 방식(자동 수락)으로 돌아가요')
  await shot('all-dialog')
  await page.keyboard.press('Escape')
  await expect(dialog()).toHaveCount(0)
  await expect(chip()).toHaveAccessibleName('허락: 자동 수락')
  await expect(chip()).toBeFocused()

  // 좁은 창에서도 단추까지 다 보인다
  await choose(/^모두 자동 수락/)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(820, 600))
  await expect.poll(() => page.evaluate(() => window.outerWidth)).toBeLessThan(840)
  const box = await dialog().boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 850))
  await dialog().getByRole('button', { name: '켜기' }).click()
  await expect(chip()).toHaveAccessibleName('허락: 모두 자동 수락')
})

test('켜져 있는 동안 대화창을 닫아도 작은 표시가 보이고, 두 번째부터는 안내 없이 켜진다', async () => {
  await page.keyboard.press('Control+Shift+KeyO')
  await expect(panel()).toHaveCount(0)
  const mark = page.getByRole('img', { name: '모두 자동 수락이 켜져 있어요' })
  await expect(mark).toBeVisible()
  await shot('all-mark')
  await openPanel()
  await choose(/^자동 수락/)
  await choose(/^모두 자동 수락/)
  await expect(chip()).toHaveAccessibleName('허락: 모두 자동 수락')
  await expect(dialog()).toHaveCount(0)
  await chip().click()
  await expect(page.getByRole('checkbox', { name: '앱을 다시 켜도 유지' })).not.toBeChecked()
  await shot('all-menu')
  await page.keyboard.press('Escape')
})

test('모두 자동 수락에서도 프로젝트 밖의 일은 묻고, 안의 일은 묻지 않는다', async () => {
  const input = page.getByLabel('Orchestrator에게 보낼 글')
  const say = async (command: string): Promise<void> => {
    await expect(input).toBeEnabled()
    await input.fill(`명령 시험: ${command}`)
    await input.press('Enter')
  }
  const cards = page.locator('.chat-perm:not(.chat-perm--done)')
  const accepted = page.locator('.chat-tool__accepted')
  await say('git push')
  await expect(accepted).toHaveCount(1, { timeout: 20_000 })
  await expect(cards).toHaveCount(0)
  await say('cat ../../secret.txt')
  await expect(cards).toHaveCount(1, { timeout: 20_000 })
  await expect(cards).toContainText('cat ../../secret.txt')
  await shot('all-outside')
  await cards.getByRole('button', { name: '거절' }).click()
  await expect(cards).toHaveCount(0)
  await expect(accepted).toHaveCount(1)
})

test('유지를 고르지 않으면 다시 켤 때 이전 방식으로, 고르면 그대로', async () => {
  await app.close()
  await launch()
  await openPanel()
  await expect(chip()).toHaveAccessibleName('허락: 자동 수락')
  await choose(/^모두 자동 수락/)
  await chip().click()
  await page.getByRole('checkbox', { name: '앱을 다시 켜도 유지' }).check()
  await expect(page.getByRole('checkbox', { name: '앱을 다시 켜도 유지' })).toBeChecked()
  await app.close()
  await launch()
  await openPanel()
  await expect(chip()).toHaveAccessibleName('허락: 모두 자동 수락')
  await chip().click()
  await expect(page.getByRole('checkbox', { name: '앱을 다시 켜도 유지' })).toBeChecked()
})
