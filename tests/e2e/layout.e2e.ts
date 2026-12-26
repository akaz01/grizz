// 실제 앱에서 목록형 배치를 확인한다: 왼쪽 목록 하나로 터미널을 다루고, 접으면 위쪽 탭이 대신한다.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FIRST_SHELL, appKey } from './host'

const root = mkdtempSync(join(tmpdir(), 'multiterm-e2e-layout-'))
const [userDataDir, shopDir, blogDir] = ['data', 'shop', 'blog'].map((name) => join(root, name))
const TITLEBAR_HEIGHT = 40

let app: ElectronApplication
let page: Page

const list = () => page.getByRole('complementary', { name: '프로젝트 목록' })
/** 터미널 한 줄, 그리고 그 줄에서 누르면 터미널로 가는 부분 */
const row = (name: string) => list().locator('.session').filter({ hasText: name })
const opener = (name: string) => row(name).locator('.session__open')
/** 보이는 이름만 (화면 읽기용으로 숨긴 "꺼짐"은 뺀다) */
const rowNames = (): Promise<string[]> =>
  list()
    .locator('.project .session__name')
    .evaluateAll((names) => names.map((name) => name.firstChild?.textContent ?? ''))
const topBar = () => page.getByRole('navigation', { name: '터미널 탭' })
const field = () => page.getByLabel('터미널에 보낼 글')

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  for (const folder of [userDataDir, shopDir, blogDir]) mkdirSync(folder, { recursive: true })
  const shell = (id: string, projectId: string, title: string) => ({ id, projectId, kind: 'shell', title })
  const workspace = {
    version: 1,
    projects: [
      { id: 'p1', name: '쇼핑몰', path: shopDir },
      { id: 'p2', name: '블로그', path: blogDir }
    ],
    tabs: [shell('t1', 'p1', '배송비'), shell('t2', 'p1', '결제'), shell('t3', 'p2', '새 글')],
    activeProjectId: 'p1',
    activeTabIds: { p1: 't1' }
  }
  writeFileSync(join(userDataDir, 'workspace.json'), JSON.stringify(workspace))
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: { ...process.env, MULTITERM_E2E: '1', MULTITERM_USER_DATA: userDataDir }
  })
  page = await app.firstWindow()
  await expect(field()).toBeEnabled({ timeout: 20_000 })
})

test.afterAll(async () => {
  await app?.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
})

test('모든 프로젝트의 터미널이 목록에 한 번씩만 보이고, 위쪽에는 탭 대신 지금 이름만 있다', async () => {
  expect(await rowNames()).toEqual(['배송비', '결제', '새 글'])
  await expect(page.getByRole('tab')).toHaveCount(0)
  await expect(topBar().locator('.tabbar__title')).toHaveText('배송비')
  await expect(field()).toHaveAttribute('placeholder', '배송비에 보내기')
  // 다른 프로젝트의 터미널도 한 번에 간다
  await opener('새 글').click()
  await expect(topBar().locator('.tabbar__title')).toHaveText('새 글')
  await expect(opener('새 글')).toHaveAttribute('aria-current', 'true')
  await opener('배송비').click()
})

test('입력칸은 한 줄이고, 보내기 단추는 쓴 글이 있을 때만 눌린다', async () => {
  const send = page.getByRole('button', { name: '터미널에 보내기' })
  await expect(send).toBeDisabled()
  await field().fill('echo "보냄-$(20+3)"')
  await send.click()
  await expect(field()).toHaveValue('')
  await field().fill('한 줄\n두 줄\n세 줄')
  await expect(page.getByRole('button', { name: '터미널에 3줄 보내기' })).toBeVisible()
  expect((await page.locator('.input-bar').boundingBox())?.height).toBeLessThanOrEqual(45)
  await field().fill('')
})

test('PowerShell을 보다가 다른 터미널로 가도, 누르지 않은 터미널은 켜지지 않는다', async () => {
  await expect(row('결제')).toHaveClass(/session--off/)
  await page.getByRole('button', { name: '새 터미널' }).click()
  await expect(topBar().locator('.tabbar__title')).toHaveText('터미널 1')
  await list().getByRole('button', { name: FIRST_SHELL, exact: true }).last().click()
  // PowerShell을 보는 동안 보던 터미널을 닫으면, 아직 안 켠 '결제'가 그 자리를 잇는다
  await row('터미널 1').hover()
  await list().getByRole('button', { name: '터미널 1 닫기' }).click()
  await expect.poll(rowNames).toEqual(['배송비', '결제', '새 글'])
  await opener('배송비').click()
  await expect(topBar().locator('.tabbar__title')).toHaveText('배송비')
  await expect(row('결제')).toHaveClass(/session--off/)
})

test('+ 는 메뉴 없이 바로 터미널을 열고, 목록에서 이름을 바꾸고 닫을 수 있다', async () => {
  await page.getByRole('button', { name: '새 터미널' }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect.poll(rowNames).toEqual(['배송비', '결제', '터미널 1', '새 글'])
  await opener('터미널 1').dblclick()
  const rename = page.getByLabel('탭 이름')
  await rename.fill('환불')
  await rename.press('Enter')
  await expect(topBar().locator('.tabbar__title')).toHaveText('환불')
  await row('환불').hover()
  await list().getByRole('button', { name: '환불 닫기' }).click()
  await expect.poll(rowNames).toEqual(['배송비', '결제', '새 글'])
})

test('줄을 끌어 순서를 바꾼다', async () => {
  await row('결제').dragTo(row('배송비'))
  await expect.poll(rowNames).toEqual(['결제', '배송비', '새 글'])
})

test('프로젝트를 접으면 그 터미널들만 숨는다', async () => {
  await list().getByText('쇼핑몰', { exact: true }).hover()
  await list().getByRole('button', { name: '쇼핑몰 접기' }).click()
  expect(await rowNames()).toEqual(['새 글'])
  await list().getByRole('button', { name: '쇼핑몰 펼치기' }).click()
  await expect.poll(rowNames).toHaveLength(3)
})

test('늘 있는 PowerShell은 목록 아래에 있고, 보고 있을 때만 다시 열 수 있다', async () => {
  const reopen = page.getByRole('button', { name: `${FIRST_SHELL} 다시 열기` })
  await expect(reopen).toHaveCount(0)
  await list().getByRole('button', { name: FIRST_SHELL, exact: true }).last().click()
  await expect(topBar().locator('.tabbar__title')).toHaveText(FIRST_SHELL)
  await expect(reopen).toHaveCount(1)
  await page.keyboard.press(appKey('Control+Backquote'))
  await expect(reopen).toHaveCount(0)
})

test('PowerShell을 보거나 설정 창이 덮고 있으면 Ctrl+Shift+W가 뒤에 숨은 터미널을 닫지 않는다', async () => {
  const before = await rowNames()
  await list().getByRole('button', { name: FIRST_SHELL, exact: true }).last().click()
  await page.keyboard.press(appKey('Control+Shift+KeyW'))
  await page.keyboard.press(appKey('Control+Backquote'))
  await page.keyboard.press(appKey('Control+Comma'))
  await expect(page.getByRole('dialog', { name: '설정' })).toBeVisible()
  await page.keyboard.press(appKey('Control+Shift+KeyW'))
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '설정' })).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(await rowNames()).toEqual(before)
})

test('목록에서 ↑↓로 초점을 옮기고 Enter로 간다', async () => {
  await opener('새 글').focus()
  await page.keyboard.press('ArrowUp')
  await expect(opener('배송비')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(topBar().locator('.tabbar__title')).toHaveText('결제')
})

test('컴퓨터 상태는 왼쪽 아래 곰돌이가 알려 주고, 정확한 숫자는 마우스를 올리면 나온다', async () => {
  const bear = page.getByRole('img', { name: /^컴퓨터 / })
  await expect(bear).toBeInViewport({ ratio: 1 })
  await expect(list().locator('.pc')).toContainText(/CPU \d+% · 메모리 \d+%/)
  await expect(list().locator('.pc')).toHaveAttribute('title', /^CPU \d+% · 메모리 .*GB \(\d+%\)/)
})

test('목록을 접으면 위쪽에 탭이 나오고, 펴면 다시 목록만 남는다', async () => {
  await page.getByRole('button', { name: '프로젝트 목록 접기' }).click()
  await expect(page.getByRole('tab')).toHaveText([new RegExp(FIRST_SHELL), /결제/, /배송비/])
  await expect(page.getByRole('img', { name: /^컴퓨터 / })).toBeInViewport({ ratio: 1 })
  expect((await topBar().boundingBox())?.height).toBe(TITLEBAR_HEIGHT)
  await page.getByRole('button', { name: '프로젝트 목록 펴기' }).click()
  await expect(page.getByRole('tab')).toHaveCount(0)
})
