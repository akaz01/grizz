// 실제 앱에서: 새 버전을 받아 두었을 때만 왼쪽 아래에 한 줄이 나오고, 눌러야 다시 켜진다. (진짜로 받거나 설치하지 않는다)
import { appKey } from './host'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'multiterm-e2e-update-'))
const [userDataDir, shopDir] = ['data', 'shop'].map((name) => join(root, name))

let app: ElectronApplication
let page: Page

const updateRow = () => page.getByRole('button', { name: /새 버전으로 다시 켜기|터미널을 끄고 다시 켜기/ })
const settings = () => page.getByRole('dialog', { name: '설정' })

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  for (const folder of [userDataDir, shopDir]) mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(userDataDir, 'workspace.json'),
    JSON.stringify({
      version: 1,
      projects: [{ id: 'p1', name: 'shop', path: shopDir }],
      tabs: [{ id: 't1', projectId: 'p1', kind: 'shell', title: 'server' }],
      activeProjectId: 'p1',
      activeTabIds: { p1: 't1' }
    })
  )
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: { ...process.env, MULTITERM_E2E: '1', MULTITERM_E2E_LANGUAGE: 'ko', MULTITERM_USER_DATA: userDataDir, MULTITERM_E2E_UPDATE: '9.9.9' }
  })
  page = await app.firstWindow()
  await expect(page.getByLabel('터미널에 보낼 글')).toBeEnabled({ timeout: 20_000 })
})

test.afterAll(async () => {
  await app?.close().catch(() => {})
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
})

test('평소에는 보이지 않고, 새 버전을 받아 두면 왼쪽 아래 한 줄과 설정 창에 나온다', async () => {
  await expect(updateRow()).toHaveCount(0)
  await page.keyboard.press(appKey('Control+Comma'))
  await settings().getByRole('button', { name: '업데이트 확인' }).click()
  await expect(settings().getByText('새 버전 9.9.9 준비됐어요')).toBeVisible()
  await expect(settings().getByRole('button', { name: '다시 켜서 바꾸기' })).toBeVisible()
  if (process.env.UPDATE_SHOTS) await settings().screenshot({ path: join(process.env.UPDATE_SHOTS, 'real-settings.png') })
  await page.keyboard.press('Escape')
  await expect(updateRow()).toContainText('9.9.9')
  // 받아쓰기·터미널 자리를 빼앗지 않는다: 왼쪽 목록 안의 한 줄
  expect((await updateRow().boundingBox())!.height).toBeLessThanOrEqual(34)
  if (process.env.UPDATE_SHOTS) await page.screenshot({ path: join(process.env.UPDATE_SHOTS, 'real-row.png') })
  await page.getByRole('button', { name: '프로젝트 목록 접기' }).click()
  await expect(updateRow()).toBeVisible()
  if (process.env.UPDATE_SHOTS) await page.screenshot({ path: join(process.env.UPDATE_SHOTS, 'real-rail.png') })
  await page.getByRole('button', { name: '프로젝트 목록 펴기' }).click()
})

test('켜 둔 터미널이 있으면 한 번 더 눌러야 다시 켜진다. 빠르게 두 번 누른 것은 한 번으로 본다', async () => {
  const input = page.getByLabel('터미널에 보낼 글')
  await updateRow().dblclick()
  await expect(updateRow()).toHaveText(/터미널을 끄고 다시 켜기/)
  // 다른 곳을 누르면 없던 일이 된다
  await input.click()
  await expect(updateRow()).toHaveText(/새 버전으로 다시 켜기/)
  await updateRow().click()
  await page.waitForTimeout(400)
  const closed = app.waitForEvent('close')
  await updateRow().click()
  await closed
})
