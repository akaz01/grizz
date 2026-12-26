// 실제 앱에서 언어 바꾸기를 확인한다: 설정에서 고르면 켜 둔 창이 곧바로 바뀌고, 다시 켜도 남는다.
import { appKey } from './host'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'multiterm-e2e-language-'))
const [userDataDir, shopDir] = ['data', 'shop'].map((name) => join(root, name))

let app: ElectronApplication
let page: Page

/** 터미널 속 글과 두 언어를 함께 적는 언어 단추만 빼고, 화면에 보이거나 읽히는 한글을 모은다. */
const koreanOnScreen = (): Promise<string[]> =>
  page.evaluate(() => {
    const hangul = /[가-힣]/
    const found: string[] = []
    for (const element of document.querySelectorAll('body *')) {
      if (element.closest('.xterm') || (element.closest('.settings__group') && element.closest('.settings__group')?.textContent?.includes('Language'))) continue
      const own = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent ?? '')
      const read = ['title', 'aria-label', 'placeholder'].map((name) => element.getAttribute(name) ?? '')
      found.push(...[...own, ...read].filter((text) => hangul.test(text)))
    }
    return found
  })

async function launch(env: Record<string, string> = {}): Promise<void> {
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: { ...process.env, MULTITERM_E2E: '1', MULTITERM_USER_DATA: userDataDir, MULTITERM_E2E_FAKE_CLAUDE: join(__dirname, 'fixtures', 'fakeClaude.mjs'), ...env }
  })
  page = await app.firstWindow()
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  for (const folder of [userDataDir, shopDir]) mkdirSync(folder, { recursive: true })
  const workspace = {
    version: 1,
    projects: [{ id: 'p1', name: 'shop', path: shopDir }],
    tabs: [
      { id: 't1', projectId: 'p1', kind: 'shell', title: 'server' },
      { id: 't2', projectId: 'p1', kind: 'shell', title: 'tests' }
    ],
    activeProjectId: 'p1',
    activeTabIds: { p1: 't1' }
  }
  writeFileSync(join(userDataDir, 'workspace.json'), JSON.stringify(workspace))
  await launch()
  await expect(page.getByLabel('터미널에 보낼 글')).toBeEnabled({ timeout: 20_000 })
})

test.afterAll(async () => {
  await app?.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
})

test('설정 맨 위에서 English를 누르면 창이 곧바로 영어가 되고, 쓰던 글은 남는다', async () => {
  await page.getByLabel('터미널에 보낼 글').fill('npm run dev')
  await page.keyboard.press(appKey('Control+,'))
  const settings = page.locator('.settings')
  await expect(settings.locator('legend').first()).toHaveText('언어 · Language')
  await expect(settings.getByRole('radio', { name: '한국어' })).toBeChecked()
  await settings.getByRole('radio', { name: 'English' }).check()
  await expect(settings.locator('.help__title')).toHaveText('Settings')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  expect(await koreanOnScreen()).toEqual([])
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('Text to send to the terminal')).toHaveValue('npm run dev')
})

test('도움말·격자·접은 목록에도 한글이 남지 않는다', async () => {
  await page.keyboard.press('F1')
  await expect(page.getByRole('dialog', { name: 'Shortcut help' })).toBeVisible()
  expect(await koreanOnScreen()).toEqual([])
  await page.keyboard.press('Escape')
  await page.keyboard.press(appKey('Control+Shift+G'))
  await expect(page.locator('.cell').first()).toBeVisible()
  expect(await koreanOnScreen()).toEqual([])
  await page.keyboard.press(appKey('Control+Shift+G'))
  await page.keyboard.press(appKey('Control+Shift+B')) // 목록을 접어 위쪽 탭이 나온 모습
  await expect(page.getByRole('tab').first()).toBeVisible()
  expect(await koreanOnScreen()).toEqual([])
  await page.keyboard.press(appKey('Control+Shift+B'))
})

test('영어 글이 목록과 입력칸을 넘치게 하지 않는다', async () => {
  const overflow = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.sidebar button, .input-bar, .tabbar')].filter((element) => element.scrollWidth > element.clientWidth + 1).map((element) => element.className)
  )
  expect(overflow).toEqual([])
  expect((await page.locator('.input-bar').boundingBox())?.height).toBeLessThanOrEqual(45)
})

test('새로 여는 터미널 이름과 메인이 알려 주는 글도 영어다', async () => {
  await page.keyboard.press(appKey('Control+Shift+Digit1'))
  await expect(page.locator('.session__name').filter({ hasText: 'Terminal 1' })).toBeVisible()
  const bad = await page.evaluate(() =>
    (window as unknown as { multiterm: { settings: { update: (patch: unknown) => Promise<{ error?: string }> } } }).multiterm.settings.update({ language: 'fr' })
  )
  expect(bad).toMatchObject({ ok: false, error: 'The setting isn’t valid.' })
})

test('다시 켜도 영어로 시작하고, 한국어로 되돌릴 수 있다', async () => {
  await app.close()
  expect(JSON.parse(readFileSync(join(userDataDir, 'settings.json'), 'utf8')).language).toBe('en')
  await launch()
  await expect(page.getByLabel('Text to send to the terminal')).toBeEnabled({ timeout: 20_000 })
  expect(await koreanOnScreen()).toEqual([])
  await page.keyboard.press(appKey('Control+,'))
  await page.getByRole('radio', { name: '한국어' }).check()
  await expect(page.locator('.settings .help__title')).toHaveText('설정')
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('터미널에 보낼 글')).toBeEnabled()
  await expect(page.locator('.session__name').filter({ hasText: '터미널 1' })).toBeVisible() // 앱이 붙인 이름도 따라온다
})

test('Orchestrator 패널: 허락 카드와 모델 고르기도 언어를 바꾸면 곧바로 따라온다', async () => {
  await page.getByRole('button', { name: /^Orchestrator 열기/ }).click()
  const field = page.locator('.composer__field')
  await expect(field).toBeEnabled({ timeout: 20_000 })
  await field.fill('허락 시험')
  await field.press('Enter')
  await expect(page.getByText('허락이 필요해요')).toBeVisible({ timeout: 20_000 })
  await page.keyboard.press(appKey('Control+,'))
  await page.getByRole('radio', { name: 'English' }).check()
  await page.keyboard.press('Escape')
  await expect(page.getByText('Needs your OK')).toBeVisible()
  await page.locator('.modelpick__change').click()
  await expect(page.getByRole('menu', { name: 'Choose a model' })).toBeVisible()
  expect((await koreanOnScreen()).filter((text) => text !== '허락 시험')).toEqual([]) // 내가 쓴 말은 그대로
})

test('저장된 언어가 없으면 컴퓨터의 언어를 따른다', async () => {
  await app.close()
  rmSync(join(userDataDir, 'settings.json'))
  await launch({ MULTITERM_E2E_LANGUAGE: 'en' })
  await expect(page.getByLabel('Text to send to the terminal')).toBeEnabled({ timeout: 20_000 })
})

test('프로젝트 목록이 망가졌다는 안내도 고른 언어로 나온다', async () => {
  await app.close()
  writeFileSync(join(userDataDir, 'workspace.json'), '{')
  writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, language: 'en' }))
  await launch() // 컴퓨터의 언어는 한국어, 고른 언어는 영어
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  const warning = await app.evaluate(() => (globalThis as unknown as { __multitermLoadWarning?: string }).__multitermLoadWarning)
  expect(warning).toContain('damaged')
})
