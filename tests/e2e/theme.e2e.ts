// 실제 앱에서: 다크·화이트 테마(창·화면·터미널), 읽기 쉬운 대화창, 다른 창을 볼 때의 알림 글
import { appKey } from './host'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'multiterm-e2e-theme-'))
const [userDataDir, shopDir] = ['data', 'shop'].map((name) => join(root, name))

let app: ElectronApplication
let page: Page

async function launch(): Promise<void> {
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: {
      ...process.env,
      MULTITERM_E2E: '1',
      MULTITERM_E2E_LANGUAGE: 'ko',
      MULTITERM_RENDERER: 'dom', // 터미널 글자색을 화면에서 읽어 볼 수 있게
      MULTITERM_E2E_FAKE_AGENTS: '1',
      MULTITERM_E2E_FAKE_CLAUDE: join(__dirname, 'fixtures', 'fakeClaude.mjs'),
      MULTITERM_USER_DATA: userDataDir
    }
  })
  page = await app.firstWindow()
  await expect(page.getByLabel('터미널에 보낼 글')).toBeEnabled({ timeout: 20_000 })
}

const colorOf = (selector: string, property: 'color' | 'backgroundColor'): Promise<string> =>
  page.locator(selector).first().evaluate((element, name) => getComputedStyle(element)[name], property)
const windowBackground = (): Promise<string> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase())
const alerts = (): Promise<string[]> =>
  app.evaluate(() => (globalThis as unknown as { __multitermNotifications(): string[] }).__multitermNotifications())

/** 화면에 찍힌 그 글자의 바탕(흰색)과의 대비 */
const contrastOnWhite = (text: string): Promise<number> =>
  page.evaluate((wanted) => {
    const span = [...document.querySelectorAll<HTMLElement>('.xterm-rows span')].find((element) => element.textContent?.includes(wanted))
    if (!span) return 0
    const channels = (getComputedStyle(span).color.match(/\d+/g) ?? []).slice(0, 3).map((value) => {
      const part = Number(value) / 255
      return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
    })
    return 1.05 / (0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2] + 0.05)
  }, text)

async function say(text: string): Promise<void> {
  const input = page.getByLabel('Orchestrator에게 보낼 글')
  await expect(input).toBeEnabled({ timeout: 20_000 })
  await input.fill(text)
  await input.press('Enter')
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  for (const folder of [userDataDir, shopDir]) mkdirSync(folder, { recursive: true })
  const workspace = {
    version: 1,
    projects: [{ id: 'p1', name: 'shop', path: shopDir }],
    tabs: [{ id: 't1', projectId: 'p1', kind: 'shell', title: 'server' }],
    activeProjectId: 'p1',
    activeTabIds: { p1: 't1' }
  }
  writeFileSync(join(userDataDir, 'workspace.json'), JSON.stringify(workspace))
  await launch()
})

test.afterAll(async () => {
  await app?.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
})

test('처음에는 다크이고, 설정에서 화이트를 고르면 창·화면·터미널이 곧바로 흰색이 된다', async () => {
  expect(await windowBackground()).toBe('#121017')
  await page.keyboard.press(appKey('Control+,'))
  const settings = page.locator('.settings')
  await expect(settings.locator('legend').nth(1)).toHaveText('테마') // 언어 바로 아래
  await expect(settings.getByRole('radio', { name: '다크 모드' })).toBeChecked()
  await settings.getByRole('radio', { name: '화이트 모드' }).check()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  expect(await colorOf('body', 'backgroundColor')).toBe('rgb(255, 255, 255)')
  await expect.poll(windowBackground).toBe('#ffffff')
  await page.keyboard.press('Escape')
})

test('흰 바탕에서는 AI가 고른 옅은 글자색도 읽히게 진해진다', async () => {
  const input = page.getByLabel('터미널에 보낼 글')
  // Claude·Codex가 어두운 바탕에 맞춰 쓰는 옅은 색들 (24비트 색과 256색)
  const pale = ['38;2;215;119;87', '38;2;177;185;249', '38;2;255;255;255', '38;5;246', '97', '93']
  await input.fill(`cls; $e=[char]27; ${pale.map((code, index) => `Write-Host "$e[${code}mpale${index}$e[0m"`).join('; ')}`)
  await input.press('Enter')
  for (const index of pale.keys()) {
    await expect.poll(() => contrastOnWhite(`pale${index}`), { timeout: 15_000 }).toBeGreaterThanOrEqual(4.4)
  }
})

test('대화창은 잇달아 한 일을 한 줄로 접고, 제목·목록·코드를 꾸밈 기호 없이 보여 준다', async () => {
  await page.getByRole('button', { name: /^Orchestrator 열기/ }).click()
  await page.evaluate(() => Object.assign(document, { hasFocus: () => false })) // 다른 창을 보는 중
  await say('정리 시험')
  const answer = page.locator('.chat__bubble--ai').last()
  await expect(answer.getByRole('heading', { name: '배송비' })).toBeVisible({ timeout: 15_000 })
  await expect(answer.getByRole('listitem')).toHaveText(['1.계산 고치기', '2.시험 더하기'])
  await expect(answer.locator('b')).toHaveText('무료')
  await expect(answer.locator('code')).toHaveText('shipping.ts')
  await expect(answer.locator('pre')).toHaveText('npm test')
  await expect(answer.getByRole('cell')).toHaveText(['서울', '0원'])
  await expect(answer).not.toContainText('**')

  const did = page.locator('.chat-did')
  await expect(did).toHaveCount(1)
  await expect(did.locator('.chat-tool').first()).toBeHidden()
  await did.locator(':scope > summary').click()
  await expect(did.locator(':scope > summary')).toHaveText('한 일 3개 · 실패 1개')
  await expect(did.locator('.chat-tool')).toHaveCount(3)
})

test('다른 창을 볼 때 끝난 답과 허락 요청을 내용과 함께 한 번씩 알린다', async () => {
  await expect.poll(alerts).toEqual(['shop Orchestrator · 끝났어요 | 5만원이 넘으면 배송비가 무료예요.'])
  await say('허락 시험')
  await expect.poll(async () => (await alerts()).length).toBe(2)
  expect((await alerts())[1]).toMatch(/^shop Orchestrator · 허락이 필요해요 \| .*hello\.txt/)
  await page.evaluate(() => Object.assign(document, { hasFocus: () => true })) // 돌아와서 허락하면 더 알리지 않는다
  await page.locator('.chat-perm__allow').click()
  await expect(page.locator('.chat__bubble--ai').last()).toContainText('허락됨')
  await expect(page.locator('.chat__status')).toHaveText('기다리는 중')
  expect(await alerts()).toHaveLength(2)
})

test('앱을 다시 켜도 고른 테마로 시작한다', async () => {
  await expect.poll(() => (JSON.parse(readFileSync(join(userDataDir, 'settings.json'), 'utf8')) as { theme?: string }).theme).toBe('light')
  await app.close()
  await launch()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  expect(await windowBackground()).toBe('#ffffff')
  await page.keyboard.press(appKey('Control+,'))
  await page.getByRole('radio', { name: '다크 모드' }).check()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect.poll(windowBackground).toBe('#121017')
})
