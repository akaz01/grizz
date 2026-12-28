// 실제 앱에서: 지휘석의 Workers 목록이 대화를 밀어내지 않게 접히는지 (제목으로 모두 접기, 끝난 일은 한 줄로, 새로 열어도 그대로)
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface TestHooks {
  __multitermTest: { readAllScreens(): string[]; run(command: unknown): Promise<boolean> }
}

const root = mkdtempSync(join(tmpdir(), 'multiterm-e2e-runlist-'))
const [userDataDir, projectDir] = ['data', 'project'].map((name) => join(root, name))
/** 그림을 남길 폴더 (손으로 볼 때만) */
const SHOTS = process.env.GRIZZ_SHOTS

let app: ElectronApplication
let page: Page

const screenText = (): Promise<string> => page.evaluate(() => (window as unknown as TestHooks).__multitermTest.readAllScreens().join('\n'))
const panel = () => page.getByRole('complementary', { name: 'Orchestrator' })
const list = () => page.getByRole('region', { name: 'Workers 진행 상황' })
const head = () => list().getByRole('button', { name: /^Workers/ })
const fold = () => list().getByRole('button', { name: /^끝난 일/ })
const shot = async (name: string): Promise<void> => {
  if (SHOTS) await panel().screenshot({ path: join(SHOTS, `${name}.png`) })
}

async function launch(): Promise<void> {
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: {
      ...process.env,
      MULTITERM_E2E: '1',
      MULTITERM_E2E_LANGUAGE: 'ko',
      MULTITERM_E2E_FAKE_AGENTS: '1',
      MULTITERM_E2E_FAKE_CLAUDE: join(__dirname, 'fixtures', 'fakeClaude.mjs'),
      MULTITERM_USER_DATA: userDataDir
    }
  })
  page = await app.firstWindow()
}

async function runInTerminal(command: string): Promise<void> {
  const input = page.getByLabel('터미널에 보낼 글')
  await expect(input).toBeEnabled({ timeout: 20_000 })
  await input.fill(command)
  await input.press('Enter')
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  mkdirSync(userDataDir)
  mkdirSync(projectDir)
  await launch()
  await expect(page.getByRole('heading', { name: 'Grizz에 오신 걸 환영해요' })).toBeVisible()
  await page.evaluate((path) => (window as unknown as TestHooks).__multitermTest.run({ type: 'addProject', path }), projectDir)
})

test.afterAll(async () => {
  await app?.close()
  rmSync(root, { recursive: true, force: true })
})

test('끝난 일은 한 줄로 모이고, 누르면 펴진다', async () => {
  test.setTimeout(120_000)
  await page.getByRole('button', { name: /^Orchestrator 열기/ }).click()
  await panel().getByRole('button', { name: '터미널로 보기' }).click()
  await runInTerminal(
    [
      '$run = (mterm status | ConvertFrom-Json).data.run',
      '$brief = "$($run.folder)/T1.md"',
      "Set-Content -Path $brief -Value '# T1'",
      'foreach ($id in "T1","T2","T3") { mterm task-add --id $id --title "일$id" --brief-file $brief --readonly | Out-Null; "켬-$id-" + (mterm worker-start --task $id | ConvertFrom-Json).ok }'
    ].join('; ')
  )
  await page.getByRole('alertdialog', { name: '일꾼 띄우기 허용' }).getByRole('button', { name: '허용' }).click({ timeout: 20_000 })
  await expect.poll(screenText, { timeout: 40_000 }).toContain('켬-T3-True')
  await page.getByRole('button', { name: '채팅으로 보기' }).click()
  const task = (id: string) => list().getByRole('button', { name: new RegExp(`^일${id}`) })
  await expect(list().getByRole('listitem')).toHaveCount(3)

  /** 일꾼 화면으로 가서 끝났다고 알린다 */
  const finish = async (id: string): Promise<void> => {
    await task(id).click()
    await runInTerminal('mterm done --summary ok --report ok')
  }
  await finish('T1')
  await expect(task('T1')).toContainText('끝남', { timeout: 20_000 }) // 하나뿐이면 모으지 않는다
  await expect(fold()).toHaveCount(0)
  await finish('T2')
  await expect(fold()).toHaveText('끝난 일 2개', { timeout: 20_000 })
  await expect(task('T1')).toHaveCount(0)
  await expect(task('T3')).toBeVisible() // 하고 있는 일은 그대로 보인다
  await shot('runlist-folded')

  await fold().click()
  await expect(fold()).toHaveAttribute('aria-expanded', 'true')
  await expect(task('T1')).toBeVisible()
  await expect(task('T2')).toBeVisible()
  await shot('runlist-done-open')
  await fold().click()
  await expect(task('T1')).toHaveCount(0)
})

test('제목을 누르면 목록이 모두 접혀 대화가 넓어지고, 화면을 새로 열어도 접힌 채다', async () => {
  const chat = panel().locator('.chat__list')
  const before = (await chat.boundingBox())!.height
  await head().click()
  await expect(head()).toHaveAttribute('aria-expanded', 'false')
  await expect(list().getByRole('listitem')).toHaveCount(0)
  await expect(head()).toContainText('1/3 진행 중')
  expect((await chat.boundingBox())!.height).toBeGreaterThan(before + 50)
  await shot('runlist-closed')

  await page.reload()
  await expect(head()).toHaveAttribute('aria-expanded', 'false', { timeout: 20_000 })
  await head().click()
  await expect(fold()).toHaveText('끝난 일 2개')
})
