// 실제 앱에서: 창이 좁아지거나 켜지자마자 격자에 들어가도, 셸이 아는 폭과 화면의 폭이 같은지 확인한다.
// (다르면 Claude·Codex가 넓은 창인 줄 알고 그려 글이 계단처럼 밀리고 입력칸이 제자리를 벗어난다)
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface TestHooks {
  __multitermTest: {
    readAllScreens(): string[]
    run(command: unknown): Promise<boolean>
  }
}

const root = mkdtempSync(join(tmpdir(), 'multiterm-e2e-size-'))
const [userDataDir, projectDir] = ['data', 'project'].map((name) => join(root, name))

let app: ElectronApplication
let page: Page

const screens = (): Promise<string[]> => page.evaluate(() => (window as unknown as TestHooks).__multitermTest.readAllScreens())
const screenText = async (): Promise<string> => (await screens()).join('\n')
const cells = () => page.locator('.cell')

async function runInTerminal(command: string): Promise<void> {
  const input = page.getByLabel('터미널에 보낼 글')
  await expect(input).toBeEnabled({ timeout: 20_000 })
  await input.fill(command)
  await input.press('Enter')
}

/** 최대화된 창은 크기가 바뀌지 않으므로 먼저 푼다 */
async function setWindowSize(width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => {
      const window = BrowserWindow.getAllWindows()[0]
      if (window.isMaximized()) window.unmaximize()
      window.setContentSize(w, h)
    },
    [width, height]
  )
}

/** 고른 터미널에서: 셸이 아는 폭과, 긴 줄이 실제로 꺾이는 폭 */
async function widthsOf(mark: string): Promise<{ shell: number; screen: number }> {
  await runInTerminal(`Clear-Host; "${mark}=" + [Console]::WindowWidth + ";"; '${mark.at(-1)}' * 600`)
  const read = async (): Promise<{ shell: number; screen: number }> => {
    const text = (await screens()).find((screen) => new RegExp(`${mark}=\\d+;`).test(screen)) ?? ''
    const filled = text.split('\n').filter((line) => new RegExp(`^${mark.at(-1)}{20,}$`).test(line))
    return { shell: Number(new RegExp(`${mark}=(\\d+);`).exec(text)?.[1] ?? 0), screen: Math.max(0, ...filled.map((line) => line.length)) }
  }
  await expect.poll(async () => (await read()).screen, { timeout: 15_000 }).toBeGreaterThan(0)
  return read()
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  mkdirSync(userDataDir)
  mkdirSync(projectDir)
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: { ...process.env, MULTITERM_E2E: '1', MULTITERM_E2E_FAKE_AGENTS: '1', MULTITERM_USER_DATA: userDataDir }
  })
  page = await app.firstWindow()
  await setWindowSize(1500, 860)
  await expect(page.getByRole('heading', { name: 'Grizz에 오신 걸 환영해요' })).toBeVisible()
  await page.evaluate((path) => (window as unknown as TestHooks).__multitermTest.run({ type: 'addProject', path }), projectDir)
})

test.afterAll(async () => {
  await app?.close()
  rmSync(root, { recursive: true, force: true })
})

test('창이 좁아지면 셸이 새 폭을 안다', async () => {
  await page.getByRole('button', { name: '새 터미널' }).click()
  await page.locator('.terminal-host .xterm').first().waitFor()
  await setWindowSize(900, 700)
  const { shell, screen } = await widthsOf('sizeA')
  expect(shell).toBe(screen)
})

// 일꾼은 넓은 크기(120칸)로 뒤에서 켜진 뒤, 셸을 만드는 사이에 격자의 좁은 칸으로 들어간다
test('격자를 켜 둔 채 일꾼이 들어와도 일꾼의 셸이 제 칸의 폭을 안다', async () => {
  await setWindowSize(1500, 860)
  await page.getByRole('button', { name: /^Orchestrator 열기/ }).click()
  await page.getByRole('complementary', { name: 'Orchestrator' }).getByRole('button', { name: '터미널로 보기' }).click()
  await runInTerminal(
    [
      '$run = (mterm status | ConvertFrom-Json).data.run',
      '$brief = "$($run.folder)/T1.md"',
      "Set-Content -Path $brief -Value '# T1'",
      'foreach ($id in "T1","T2","T3") { mterm task-add --id $id --title "일$id" --brief-file $brief --readonly | Out-Null }',
      '"준비-" + $run.folder.Length'
    ].join('; ')
  )
  await expect.poll(screenText, { timeout: 25_000 }).toMatch(/준비-\d+/)
  await page.keyboard.press('Control+Shift+KeyG')
  await runInTerminal('foreach ($id in "T1","T2","T3") { "켬-$id-" + (mterm worker-start --task $id | ConvertFrom-Json).ok }')
  await page.getByRole('alertdialog', { name: '일꾼 띄우기 허용' }).getByRole('button', { name: '허용' }).click({ timeout: 20_000 })
  await expect.poll(screenText, { timeout: 30_000 }).toContain('켬-T3-True')

  const wrong: string[] = []
  for (const id of ['T1', 'T2', 'T3']) {
    await cells().filter({ hasText: `일${id}` }).first().click()
    const { shell, screen } = await widthsOf(`size${id}W`)
    if (shell !== screen) wrong.push(`${id}: 셸 ${shell}칸, 화면 ${screen}칸`)
  }
  expect(wrong).toEqual([])
})
