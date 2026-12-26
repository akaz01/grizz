// AI 이어달리기를 실제 앱에서: 일꾼 화면에 한도 문구가 뜬 채 멈추면 한 번 묻고, 허락하면 다른 AI의 탭이 이어받는다.
// 지휘자·일꾼 탭은 실제 AI 대신 빈 PowerShell로 띄운다. (MULTITERM_E2E_FAKE_AGENTS, 구독 사용량을 쓰지 않음)
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { byHost, IS_WINDOWS } from './host'

interface TestHooks {
  __multitermTest: { readAllScreens(): string[]; run(command: unknown): Promise<boolean> }
}

const userDataDir = mkdtempSync(join(tmpdir(), 'multiterm-e2e-relay-data-'))
const projectDir = mkdtempSync(join(tmpdir(), 'multiterm-e2e-relay-project-'))

let app: ElectronApplication
let page: Page

const screenText = (): Promise<string> => page.evaluate(() => (window as unknown as TestHooks).__multitermTest.readAllScreens().join('\n'))
const alerts = (): Promise<string[]> =>
  app.evaluate(() => (globalThis as unknown as { __multitermNotifications(): string[] }).__multitermNotifications())
const tab = (title: string) => page.getByRole('tab').filter({ hasText: title })

async function runInTerminal(command: string): Promise<void> {
  const input = page.getByLabel('터미널에 보낼 글')
  await expect(input).toBeEnabled({ timeout: 20_000 })
  await input.fill(command)
  await input.press('Enter')
}

test.beforeAll(async () => {
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: { ...process.env, MULTITERM_E2E: '1', MULTITERM_E2E_LANGUAGE: 'ko', MULTITERM_E2E_FAKE_AGENTS: '1', MULTITERM_USER_DATA: userDataDir }
  })
  page = await app.firstWindow()
  await expect(page.getByRole('heading', { name: 'Grizz에 오신 걸 환영해요' })).toBeVisible()
  await page.evaluate((path) => (window as unknown as TestHooks).__multitermTest.run({ type: 'addProject', path }), projectDir)
})

test.afterAll(async () => {
  await app?.close()
  rmSync(userDataDir, { recursive: true, force: true })
  rmSync(projectDir, { recursive: true, force: true })
})

test('한도에 걸린 일꾼을 다른 AI가 이어받고, 한 줄로 알린다', async () => {
  test.setTimeout(120_000)
  await page.evaluate(() => Object.assign(document, { hasFocus: () => false })) // 다른 창을 보는 중 (알림이 뜨는 때)
  await page.getByRole('button', { name: /^Orchestrator 열기/ }).click()
  await page.getByRole('button', { name: '프로젝트 목록 접기' }).click()
  await page.getByRole('complementary', { name: 'Orchestrator' }).getByRole('button', { name: '터미널로 보기' }).click()
  const folder = join(projectDir, '.multiterm', 'runs')
  if (IS_WINDOWS) {
    await runInTerminal(
      [
        '$run = (mterm status | ConvertFrom-Json).data.run',
        'Set-Content -Path "$($run.folder)/T1.md" -Value "# T1"',
        'mterm task-add --id T1 --title 배송비고치기 --agent codex --brief-file "$($run.folder)/T1.md" --files src | Out-Null',
        '"시작-" + (mterm worker-start --task T1 | ConvertFrom-Json).ok'
      ].join('; ')
    )
  } else {
    await expect.poll(() => existsSync(folder) && readdirSync(folder).filter((name) => name.startsWith('r-')).length).toBe(1)
    const run = `.multiterm/runs/${readdirSync(folder).find((name) => name.startsWith('r-'))}`
    writeFileSync(join(projectDir, run, 'T1.md'), '# T1')
    await runInTerminal(`mterm task-add --id T1 --title 배송비고치기 --agent codex --brief-file ${run}/T1.md --files src > /dev/null; mterm worker-start --task T1 | grep -q '"ok":true' && echo "시작-True"`)
  }
  await page.getByRole('alertdialog', { name: '일꾼 띄우기 허용' }).getByRole('button', { name: '허용' }).click({ timeout: 20_000 })
  await expect.poll(screenText, { timeout: 20_000 }).toContain('시작-True')

  // 일꾼 탭에 Codex의 한도 글을 띄우고 그대로 둔다
  await page.getByRole('button', { name: /^Workers \d+\/\d+/ }).click()
  await page.getByRole('dialog', { name: 'Workers 목록' }).getByRole('listitem').filter({ hasText: 'T1' }).getByRole('button', { name: '보기' }).click()
  await runInTerminal(byHost('cls; Write-Host "You$([char]0x2019)ve hit your usage limit. Try again at 3:45 PM."', 'clear; echo "You\u2019ve hit your usage limit. Try again at 3:45 PM."'))
  const ask = page.getByRole('alertdialog', { name: '이어받기 확인' })
  await expect(ask).toContainText('Claude가 이어받을까요?', { timeout: 45_000 })
  await expect(ask).toContainText('T1 배송비고치기')
  await expect(ask).toContainText('Codex가 사용량 한도에 걸렸어요')
  await expect(ask.getByRole('button', { name: '기다리기' })).toBeVisible()
  await ask.getByRole('button', { name: '이어서 하기' }).click()

  // 보고 있던 자리에 새 AI의 탭이 그대로 열리고, 새 일꾼은 앞 AI가 하던 일이라는 것을 받는다
  const told = page.getByRole('status').filter({ hasText: 'Claude가 이어받았어요 (Codex 사용량 한도)' })
  await expect(told).toBeVisible({ timeout: 15_000 })
  await expect(tab('T1 배송비고치기')).toHaveAttribute('aria-selected', 'true')
  await runInTerminal(byHost('"이어받음-" + (mterm brief | ConvertFrom-Json).data.continued.from', `mterm brief | grep -o '"from":."[a-z]*"' | sed 's/.*"\\([a-z]*\\)"/이어받음-\\1/'`))
  await expect.poll(screenText, { timeout: 20_000 }).toContain('이어받음-codex')
  await told.getByRole('button', { name: '안내 닫기' }).click()
  await expect(told).toHaveCount(0)
})

test('결정이 필요할 때마다, 그리고 맡긴 일이 모두 끝나면 한 번 알린다', async () => {
  await runInTerminal(
    byHost(
      '$b = (mterm brief | ConvertFrom-Json).data; Set-Content -Path $b.resultFile -Value ok; "보고-" + (mterm done --summary 고침 --result-file $b.resultFile | ConvertFrom-Json).ok',
      `mterm done --summary 고침 --report ok | grep -q '"ok":true' && echo "보고-True"`
    )
  )
  await expect.poll(screenText, { timeout: 20_000 }).toContain('보고-True')
  const project = basename(projectDir)
  await expect
    .poll(alerts, { timeout: 15_000 })
    .toEqual([
      `${project} · 결정이 필요해요 | Codex에게 이 일을 맡길까요?  배송비고치기`,
      `${project} · 결정이 필요해요 | Codex가 사용량 한도에 걸렸어요. Claude가 이어서 할까요?`,
      `${project} · 맡긴 일 1개가 모두 끝났어요 | 배송비고치기`
    ])
})
