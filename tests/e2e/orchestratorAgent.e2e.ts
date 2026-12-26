// 설정의 지휘하는 AI: Codex로 바꾸면 안내 한 줄이 보이고, "+ 지휘"가 Codex 지휘자 탭(터미널)으로 열린다.
// Codex 지휘자의 셸 명령 hook 실행 파일과, 막힌 명령을 청하는 mterm exec(확인 막대 → 창 없이 실행 → 결과)도 확인한다.
// 지휘자 탭은 실제 AI 대신 빈 PowerShell로 띄운다. (MULTITERM_E2E_FAKE_AGENTS, 구독 사용량을 쓰지 않음)
import { appKey } from './host'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface TestHooks {
  __multitermTest: {
    readAllScreens(): string[]
    run(command: unknown): Promise<boolean>
  }
}

/** 맥의 같은 흐름은 macOrchestrator.e2e.ts에서 zsh로 본다 */
const IS_WINDOWS = process.platform === 'win32'
const userDataDir = mkdtempSync(join(tmpdir(), 'multiterm-e2e-orchagent-data-'))
const projectDir = mkdtempSync(join(tmpdir(), 'multiterm-e2e-orchagent-project-'))

let app: ElectronApplication
let page: Page

const screenText = (): Promise<string> =>
  page.evaluate(() => (window as unknown as TestHooks).__multitermTest.readAllScreens().join('\n'))
const tab = (title: string) => page.getByRole('tab').filter({ hasText: title })

test.beforeAll(async () => {
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: { ...process.env, MULTITERM_E2E: '1', MULTITERM_E2E_FAKE_AGENTS: '1', MULTITERM_USER_DATA: userDataDir }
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

test('앱이 켜지면 Claude 지휘자용 명령 확인 hook 설정을 만든다 (스크립트는 파일이 아니라 설정 안의 인자)', async () => {
  const settingsFile = join(userDataDir, 'orchestrator-settings.json')
  await expect.poll(() => existsSync(settingsFile), { timeout: 15_000 }).toBe(true)
  const settings = JSON.parse(readFileSync(settingsFile, 'utf8')) as { hooks: { PreToolUse: { matcher: string; hooks: { args: string[] }[] }[] } }
  expect(settings.hooks.PreToolUse[0].matcher).toBe('PowerShell|Bash|Monitor|REPL')
  expect(settings.hooks.PreToolUse[0].hooks[0].args).toContain(IS_WINDOWS ? '-EncodedCommand' : 'orchestrator')
  expect(existsSync(join(userDataDir, 'orchestrator-hook.ps1'))).toBe(false)
})

test('작업하는 AI를 자동으로 두면 접힌 한 줄이 생기고, 펼쳐서 일마다 맡는 AI를 바꾸면 저장된다', async () => {
  const dialog = page.getByRole('dialog', { name: '설정' })
  await page.keyboard.press(appKey('Control+Comma'))
  const worker = dialog.getByRole('combobox', { name: '작업하는 AI' })
  await expect(worker.locator('option')).toHaveText(['자동', 'Claude', 'Codex', 'Gemini (agy)'])
  const jobs = dialog.getByText('일마다 맡는 AI', { exact: true })
  await expect(jobs).toHaveCount(0)
  await worker.selectOption('auto')
  await expect(jobs).toBeVisible()
  const research = dialog.getByRole('combobox', { name: '자료 조사' })
  await expect(research).toBeHidden() // 평소에는 접혀 있다
  await jobs.click()
  await expect(dialog.getByText('만든 AI가 아닌 AI')).toBeVisible()
  await research.selectOption('agy')
  const saved = () => JSON.parse(readFileSync(join(userDataDir, 'settings.json'), 'utf8')) as { defaultAgent: string; autoAgents: Record<string, string> }
  await expect.poll(() => (existsSync(join(userDataDir, 'settings.json')) ? saved().autoAgents.research : ''), { timeout: 10_000 }).toBe('agy')
  expect(saved()).toMatchObject({ defaultAgent: 'auto', autoAgents: { design: 'claude', build: 'codex', visual: 'codex' } })
  // 하나로 정하면 접힌 줄은 사라진다
  await worker.selectOption('claude')
  await expect(jobs).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('지휘하는 AI를 Codex로 바꾸면 안내 한 줄이 보이고, Orchestrator가 Codex 탭으로 열린다', async () => {
  const dialog = page.getByRole('dialog', { name: '설정' })
  const hint = dialog.getByText('Codex Orchestrator는 파일 읽기 같은 몇 가지 명령만 그냥 하고, 나머지는 Grizz 막대에서 확인받아요.')
  await page.keyboard.press(appKey('Control+Comma'))
  await expect(dialog).toBeVisible()
  const choice = dialog.getByRole('combobox', { name: '지휘하는 AI (Orchestrator)' })
  // 고르기 칸은 이름과 같은 줄에 있다 (자리를 더 차지하지 않게)
  const [name, select] = [await dialog.getByText('지휘하는 AI (Orchestrator)', { exact: true }).boundingBox(), await choice.boundingBox()]
  expect(name && select && name.y >= select.y && name.y + name.height <= select.y + select.height).toBe(true)
  await expect(choice).toHaveValue('claude') // 기본은 Claude
  await expect(hint).toHaveCount(0)
  await expect(choice.locator('option')).toHaveText(['Claude', 'Codex', 'Gemini (agy)'])
  await choice.selectOption('codex')
  await expect(hint).toBeVisible()
  // 작업하는 AI는 따로: 그대로 Claude
  await expect(dialog.getByRole('combobox', { name: '작업하는 AI' })).toHaveValue('claude')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  await page.getByRole('button', { name: /^Orchestrator 열기/ }).click()
  // 탭은 왼쪽 목록을 접었을 때 나온다
  await page.getByRole('button', { name: '프로젝트 목록 접기' }).click()
  // Codex 지휘자는 채팅창이 아니라 터미널 탭으로 열린다.
  await expect(tab('Orchestrator')).toHaveAttribute('aria-selected', 'true')
  await expect(tab('Orchestrator')).toHaveClass(/tab--codex/)
  await expect(page.getByRole('complementary', { name: 'Orchestrator' })).toHaveCount(0)
  const input = page.getByLabel('터미널에 보낼 글')
  await expect(input).toBeEnabled({ timeout: 20_000 })
  if (!IS_WINDOWS) return
  await input.fill('"종류-" + ((mterm status | ConvertFrom-Json).data.tabs | Where-Object { $_.isMe }).kind')
  await input.press('Enter')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('종류-codex')
})

const runInTerminal = async (line: string): Promise<void> => {
  const input = page.getByLabel('터미널에 보낼 글')
  await expect(input).toBeEnabled({ timeout: 20_000 })
  await input.fill(line)
  await input.press('Enter')
}

test('앱이 켜지면 Codex 지휘자용 hook 실행 파일을 만들고, 그 파일은 다른 셸 명령을 막는다', async () => {
  test.skip(!IS_WINDOWS, '맥은 macOrchestrator.e2e.ts')
  const launcher = join(userDataDir, 'bin', 'grizz-codex-hook.cmd')
  await expect.poll(() => existsSync(launcher), { timeout: 15_000 }).toBe(true)
  expect(readFileSync(launcher, 'utf8')).toContain('codexHook.js')
  // 탭과 같이: hook이 믿을 프로젝트 폴더는 환경 변수로, 입력의 cwd는 명령이 돌 폴더
  const root = realpathSync.native(projectDir)
  const judge = (command: string, cwd: string = root): string =>
    spawnSync(join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'cmd.exe'), ['/d', '/s', '/c', `"${launcher}"`], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd }),
      windowsVerbatimArguments: true,
      encoding: 'utf8',
      env: { ...process.env, GRIZZ_CODEX_ROOT: root, NoDefaultCurrentDirectoryInExePath: '1', RIPGREP_CONFIG_PATH: '' }
    }).stdout
  expect(judge('Remove-Item x')).toContain('"permissionDecision":"deny"')
  expect(judge('Remove-Item x')).toContain('mterm exec')
  expect(judge('mterm status')).toBe('') // 통과는 아무것도 내지 않는다 (Codex 0.172가 allow를 지원하지 않음)
  expect(judge('Get-Content README.md')).toBe('') // 통과는 아무것도 내지 않는다 (Codex 0.172가 allow를 지원하지 않음)
  expect(judge('Get-Content README.md', join(root, '..'))).toContain('"permissionDecision":"deny"')
  expect(judge("rg '--pre' evil.bat x README.md")).toContain('"permissionDecision":"deny"')
})

test('Codex 지휘자: mterm exec를 [실행]하면 창 없이 실행하고 결과가 응답에 온다', async () => {
  test.skip(!IS_WINDOWS, 'PowerShell 명령을 쓴다')
  await runInTerminal(
    [
      '$run = (mterm status | ConvertFrom-Json).data.run',
      '$c1 = "$($run.folder)/c1.cmd.txt"; $w1 = "$($run.folder)/c1.why.txt"',
      "Set-Content -Path $c1 -Value 'Write-Output 실행-OK' -Encoding utf8",
      "Set-Content -Path $w1 -Value '결과 확인' -Encoding utf8",
      '$o = mterm exec --cmd-file $c1 --why-file $w1 --timeout 60 | ConvertFrom-Json',
      '"결과-" + $o.ok + "-" + $o.data.exitCode + "-" + $o.data.output.Trim() + "-" + $o.data.untrusted'
    ].join('; ')
  )
  const ask = page.getByRole('alertdialog', { name: '명령 실행 확인' })
  await expect(ask).toContainText('이 명령을 실행하고 결과를 Orchestrator에게 줄까요?')
  await expect(ask).toContainText('Write-Output 실행-OK')
  await expect(ask).toContainText('창 없이 최대 60초')
  await expect(ask).toContainText('보안 상자 없이 내 권한으로 실행돼요')
  await expect(ask.locator('.askcard__why')).toContainText('결과 확인')
  await ask.getByRole('button', { name: '실행' }).click()
  await expect(ask).toHaveCount(0)
  await expect.poll(screenText, { timeout: 30_000 }).toContain('결과-True-0-실행-OK-True')
})

test('Codex 지휘자: mterm exec를 [거절]하면 실행하지 않는다', async () => {
  test.skip(!IS_WINDOWS, 'PowerShell 명령을 쓴다')
  await runInTerminal(
    [
      '$c2 = "$($run.folder)/c2.cmd.txt"',
      "Set-Content -Path $c2 -Value 'Set-Content -Path declined-marker.txt -Value x' -Encoding utf8",
      '$o2 = mterm exec --cmd-file $c2 | ConvertFrom-Json',
      '"거절-" + $o2.ok + "-" + (Test-Path declined-marker.txt)'
    ].join('; ')
  )
  const ask = page.getByRole('alertdialog', { name: '명령 실행 확인' })
  await expect(ask).toContainText('declined-marker.txt')
  await ask.getByRole('button', { name: '거절' }).click()
  await expect.poll(screenText, { timeout: 30_000 }).toContain('거절-False-False')
  expect(existsSync(join(projectDir, 'declined-marker.txt'))).toBe(false)
})
