// 음성 받아쓰기(F2)를 진짜 받아쓰기 엔진으로 끝까지 확인한다.
// 진짜 마이크 대신 fixtures/speech-commit.wav("깃허브에 지금까지 바꾼 내용을 커밋하고 푸시해 줘", 합성 음성)를 마이크 소리로 흘려보낸다.
// 엔진(vendor/whisper)과 모델이 이 PC에 있을 때만 돈다. (없으면 건너뛴다)
import { playWavAsMic } from './fakeMic'
import { appKey, byHost, FIRST_SHELL, IS_WINDOWS } from './host'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { SPEECH_MODEL_FILE } from '../../src/shared/speech'

const engineExe = join(__dirname, '../../vendor/whisper', byHost('whisper-server.exe', 'whisper-server'))
const appData = IS_WINDOWS ? (process.env.APPDATA ?? '') : join(homedir(), 'Library', 'Application Support')
const model =
  process.env.MULTITERM_E2E_SPEECH_MODEL ??
  ['Grizz', 'Panelope', '멀티텀'].map((name) => join(appData, name, 'speech', SPEECH_MODEL_FILE)).find((path) => existsSync(path))
const hasSpeech = existsSync(engineExe) && model !== undefined && existsSync(model)

const userDataDir = mkdtempSync(join(tmpdir(), 'multiterm-e2e-speech-data-'))
const projectDir = mkdtempSync(join(tmpdir(), 'multiterm-e2e-speech-project-'))
let app: ElectronApplication
let page: Page

test.describe.configure({ mode: 'serial' })
test.skip(!hasSpeech, '받아쓰기 엔진이나 모델이 이 PC에 없어요')

test.beforeAll(async () => {
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: {
      ...process.env,
      MULTITERM_E2E: '1',
      MULTITERM_USER_DATA: userDataDir,
      // Orchestrator는 실제 Claude 대신 가짜 Claude로 (구독 사용량을 쓰지 않음)
      MULTITERM_E2E_FAKE_AGENTS: '1',
      MULTITERM_E2E_FAKE_CLAUDE: join(__dirname, 'fixtures', 'fakeClaude.mjs'),
      MULTITERM_E2E_FAKE_MIC: join(__dirname, 'fixtures', 'speech-commit.wav'),
      MULTITERM_E2E_SPEECH_MODEL: model ?? ''
    }
  })
  page = await app.firstWindow()
  await playWavAsMic(page)
})

test.afterAll(async () => {
  await app?.close()
  rmSync(userDataDir, { recursive: true, force: true })
  rmSync(projectDir, { recursive: true, force: true })
})

const terminalField = () => page.getByLabel('터미널에 보낼 글')
const orchestratorField = () => page.getByLabel('Orchestrator에게 보낼 글')
const powershellView = () => page.getByRole('region', { name: FIRST_SHELL })

/** F2를 누른 채 4.4초짜리 녹음을 다 듣고(during: 누르고 있는 동안 할 일) 손을 뗀다. */
async function talk(during: () => Promise<void> = async () => {}): Promise<void> {
  await page.keyboard.down('F2')
  await during()
  await page.waitForTimeout(5_500)
  await page.keyboard.up('F2')
}

test('F2를 누른 채 말하면 받아써서 아래 입력칸에 넣는다 (보내지는 않는다)', async () => {
  await page.getByRole('tab').filter({ hasText: FIRST_SHELL }).click()
  const field = page.getByLabel('터미널에 보낼 글')
  await expect(field).toBeEnabled({ timeout: 20_000 })

  await page.keyboard.down('F2')
  await expect(page.locator('.input-bar--recording')).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '듣고 있어요' })).toBeVisible()
  await page.waitForTimeout(5_500) // 4.4초짜리 녹음을 다 듣는다
  await page.keyboard.up('F2')

  await expect(field).toHaveValue(/커밋/, { timeout: 30_000 })
  await expect(field).toHaveValue(/푸시|push/i)
  await expect(page.locator('.input-bar--recording')).toHaveCount(0)
  // 보내지 않았으니 글이 입력칸에 그대로 남아 있고, 고칠 수 있게 초점이 입력칸에 있다.
  await expect(field).toBeFocused()
})

const screenText = (): Promise<string> =>
  page.evaluate(() =>
    (window as unknown as { __multitermTest: { readAllScreens(): string[] } }).__multitermTest.readAllScreens().join('\n')
  )

test('F2는 터미널에 들어가지 않는다 (PowerShell 화면에 아무 글자도 생기지 않음)', async () => {
  await page.locator('.xterm').first().click()
  const before = await screenText()
  await page.keyboard.down('F2')
  await page.waitForTimeout(600)
  await page.keyboard.up('F2')
  await expect(page.locator('.input-bar--transcribing, .input-bar--recording')).toHaveCount(0, { timeout: 30_000 })
  expect(await screenText()).toBe(before)
})

test('F2를 누른 순간의 터미널로 간다 (말하는 사이 다른 화면으로 옮겨도 돌아와서 넣는다)', async () => {
  await page.getByRole('tab').filter({ hasText: FIRST_SHELL }).click()
  await terminalField().fill('')
  await talk(async () => {
    await expect(page.getByRole('status').filter({ hasText: `→ ${FIRST_SHELL}` })).toBeVisible()
    await page.keyboard.press(appKey('Control+Backquote')) // PowerShell 화면을 떠난다
    await expect(powershellView()).toHaveCount(0)
  })
  await expect(terminalField()).toHaveValue(/커밋/, { timeout: 30_000 })
  await expect(powershellView()).toBeVisible() // 말할 때 고른 PowerShell로 돌아왔다
})

test('Orchestrator 입력칸에 커서를 두고 말하면 Orchestrator 입력칸에 들어간다', async () => {
  await page.evaluate(
    (path) => (window as unknown as { __multitermTest: { run(command: unknown): Promise<boolean> } }).__multitermTest.run({ type: 'addProject', path }),
    projectDir
  )
  await page.getByRole('button', { name: /^Orchestrator 열기/ }).click()
  // 탭은 왼쪽 목록을 접었을 때 나온다
  await page.getByRole('button', { name: '프로젝트 목록 접기' }).click()
  await expect(orchestratorField()).toBeEnabled({ timeout: 20_000 })
  const terminalBefore = await terminalField().inputValue()

  await orchestratorField().click()
  await talk(async () => {
    await expect(page.locator('.composer__card--recording')).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: '→ Orchestrator' })).toBeVisible()
  })
  await expect(orchestratorField()).toHaveValue(/커밋/, { timeout: 30_000 })
  await expect(terminalField()).toHaveValue(terminalBefore) // 아래 터미널 입력칸에는 들어가지 않는다
})

test('말하는 도중 지휘 탭을 터미널 보기로 바꾸면, 받아쓴 글은 사라지지 않고 그 터미널의 입력창으로 간다', async () => {
  await orchestratorField().fill('')
  const terminalBefore = await terminalField().inputValue()
  await orchestratorField().click()
  await talk(async () => {
    await expect(page.locator('.composer__card--recording')).toBeVisible()
    await page.getByRole('button', { name: '터미널로 보기' }).click()
    await expect(orchestratorField()).toHaveCount(0)
  })
  await expect.poll(() => terminalField().inputValue(), { timeout: 30_000 }).not.toBe(terminalBefore)
  await expect(terminalField()).toHaveValue(/커밋/)
  await expect(page.getByRole('status').filter({ hasText: '입력칸이 없어요' })).toHaveCount(0)
})

/** 설정 창(Ctrl+,)을 열어 고르고 닫는다 */
async function inSettings(change: (dialog: ReturnType<Page['getByRole']>) => Promise<void>): Promise<void> {
  const dialog = page.getByRole('dialog', { name: '설정' })
  await page.keyboard.press(appKey('Control+Comma'))
  await expect(dialog).toBeVisible()
  await change(dialog)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
}

test('설정에서 누르고 말하는 키를 F8로 바꾸면 F8로 받아쓰고, F2는 더 이상 녹음하지 않는다', async () => {
  await inSettings(async (dialog) => {
    await expect(dialog.getByText('받아쓰기 모델이 설치되어 있어요')).toBeVisible()
    await dialog.getByRole('radio', { name: 'F8' }).check()
  })
  await page.getByRole('tab').filter({ hasText: FIRST_SHELL }).click()
  await terminalField().fill('')

  await page.keyboard.down('F2')
  await page.waitForTimeout(400)
  await expect(page.locator('.input-bar--recording')).toHaveCount(0)
  await page.keyboard.up('F2')

  await page.keyboard.down('F8')
  await expect(page.getByRole('status').filter({ hasText: 'F8에서 손을 떼세요' })).toBeVisible()
  await page.waitForTimeout(5_500)
  await page.keyboard.up('F8')
  await expect(terminalField()).toHaveValue(/커밋/, { timeout: 30_000 })
})

test('"받아쓴 뒤 바로 보내기"를 켜면 입력칸에 남기지 않고 터미널로 바로 보낸다', async () => {
  await inSettings(async (dialog) => {
    await dialog.getByRole('radio', { name: 'F2' }).check()
    await dialog.getByRole('checkbox', { name: '받아쓴 뒤 바로 보내기' }).check()
  })
  await terminalField().fill('')
  await talk()
  // 보냈으니 입력칸은 비고, PowerShell 화면에 받아쓴 글이 명령으로 들어간다.
  await expect.poll(screenText, { timeout: 30_000 }).toMatch(/커밋/)
  await expect(terminalField()).toHaveValue('')

  // 보고 있는 터미널이 허락을 묻고 있으면 보내지 않고 입력칸에 남긴다 (Enter가 "예"를 누르지 않게)
  await terminalField().fill(byHost('cls; Write-Host "Do you want to proceed?"', 'clear; echo "Do you want to proceed?"'))
  await terminalField().press('Enter')
  await expect.poll(async () => (await screenText()).includes('커밋'), { timeout: 10_000 }).toBe(false)
  await talk()
  await expect(terminalField()).toHaveValue(/커밋/, { timeout: 30_000 })
  await expect(page.getByRole('status').filter({ hasText: '허락을 기다리는 중' })).toBeVisible()
  await terminalField().fill('')

  await inSettings(async (dialog) => {
    await dialog.getByRole('checkbox', { name: '받아쓴 뒤 바로 보내기' }).uncheck()
  })
})
