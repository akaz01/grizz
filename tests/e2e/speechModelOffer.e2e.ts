// 받아쓰기 모델이 없을 때 F2를 누르면, 안내 대신 "내려받기" 말풍선이 뜨는지 확인한다.
// (실제로 내려받지는 않는다: 인터넷·574MB를 쓰지 않게 [내려받기]는 누르지 않는다)
// 진짜 마이크 대신 WAV 파일을 마이크 소리로 쓴다. 엔진 파일(vendor/whisper)이 있을 때만 돈다.
import { playWavAsMic } from './fakeMic'
import { appKey, byHost, FIRST_SHELL } from './host'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const engineExe = join(__dirname, '../../vendor/whisper', byHost('whisper-server.exe', 'whisper-server'))
const userDataDir = mkdtempSync(join(tmpdir(), 'multiterm-e2e-nomodel-data-'))
let app: ElectronApplication
let page: Page

test.describe.configure({ mode: 'serial' })
test.skip(!existsSync(engineExe), '받아쓰기 엔진이 이 PC에 없어요')

test.beforeAll(async () => {
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: {
      ...process.env,
      MULTITERM_E2E: '1',
      MULTITERM_USER_DATA: userDataDir, // 비어 있는 폴더라 모델이 없다
      MULTITERM_E2E_FAKE_MIC: join(__dirname, 'fixtures', 'speech-commit.wav')
    }
  })
  page = await app.firstWindow()
  await playWavAsMic(page)
})

test.afterAll(async () => {
  await app?.close()
  rmSync(userDataDir, { recursive: true, force: true })
})

test('모델이 없으면 F2를 누르자마자 녹음을 멈추고 내려받기를 권한다 ([나중에]로 닫는다)', async () => {
  await page.getByRole('tab').filter({ hasText: FIRST_SHELL }).click()
  await page.keyboard.down('F2')
  const offer = page.getByRole('group', { name: '받아쓰기 모델 내려받기' })
  await expect(offer).toBeVisible({ timeout: 10_000 })
  await expect(offer).toContainText('이 컴퓨터 안에서만')
  await expect(offer.getByRole('button', { name: '내려받기' })).toBeVisible()
  await expect(page.locator('.input-bar--recording')).toHaveCount(0) // 녹음은 이미 멈췄다
  await page.keyboard.up('F2')

  await offer.getByRole('button', { name: '나중에' }).click()
  await expect(offer).toHaveCount(0)
})

test('설정 창의 음성 입력에도 모델이 없다고 보이고 내려받기 단추가 있다', async () => {
  const dialog = page.getByRole('dialog', { name: '설정' })
  await page.keyboard.press(appKey('Control+Comma'))
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('받아쓰기 모델이 아직 없어요')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '내려받기' })).toBeVisible() // 누르지는 않는다 (574MB)
  await expect(dialog.getByRole('combobox', { name: '쓸 마이크' })).toHaveValue('')
  await page.keyboard.press('Escape')
})
