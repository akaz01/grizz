// 실제 앱에서 지휘 흐름을 확인한다: + 지휘 → 작업 추가 → 일꾼 탭이 뒤에서 열림 → 일꾼 보고 → 지휘자가 받음
// 지휘자·일꾼 탭은 실제 AI 대신 빈 PowerShell로 띄운다. (MULTITERM_E2E_FAKE_AGENTS, 구독 사용량을 쓰지 않음)
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

interface TestHooks {
  __multitermTest: {
    readAllScreens(): string[]
    run(command: unknown): Promise<boolean>
  }
}

const userDataDir = mkdtempSync(join(tmpdir(), 'multiterm-e2e-orch-data-'))
const projectDir = mkdtempSync(join(tmpdir(), 'multiterm-e2e-orch-project-'))

let app: ElectronApplication
let page: Page

const screenText = (): Promise<string> =>
  page.evaluate(() => (window as unknown as TestHooks).__multitermTest.readAllScreens().join('\n'))

const countShells = (): Promise<number> =>
  app.evaluate(() => (globalThis as unknown as { __multitermPtyCount(): number }).__multitermPtyCount())

const tab = (title: string) => page.getByRole('tab').filter({ hasText: title })

/** 새 터미널 단추: 메뉴 없이 바로 열린다 */
const openTerminal = (): Promise<void> => page.getByRole('button', { name: '새 터미널' }).click()
/** 위쪽 줄의 Orchestrator 단추 */
const openOrchestrator = (): Promise<void> => page.getByRole('button', { name: /^Orchestrator 열기/ }).click()

const workerChip = () => page.getByRole('button', { name: /^Workers \d+\/\d+/ })

/** 일꾼 탭은 탭 막대에 늘어놓지 않으므로 일꾼 칩의 목록에서 [보기]로 간다. */
async function openWorker(taskId: string): Promise<void> {
  await workerChip().click()
  await page.getByRole('dialog', { name: 'Workers 목록' }).getByRole('listitem').filter({ hasText: taskId }).getByRole('button', { name: '보기' }).click()
}

async function runInTerminal(command: string): Promise<void> {
  const input = page.getByLabel('터미널에 보낼 글')
  await expect(input).toBeEnabled({ timeout: 20_000 })
  await input.fill(command)
  await input.press('Enter')
}

test.describe.configure({ mode: 'serial' })
test.skip(process.platform !== 'win32', 'PowerShell 명령을 쓴다. 맥은 macOrchestrator.e2e.ts')

test.beforeAll(async () => {
  // 격리(5단계) 시험을 위해 커밋이 하나 있는 git 프로젝트로 만든다.
  const git = (...args: string[]): void => void execFileSync('git', args, { cwd: projectDir })
  git('init', '-q')
  git('config', 'user.name', 'tester')
  git('config', 'user.email', 'tester@example.com')
  git('config', 'core.autocrlf', 'false')
  writeFileSync(join(projectDir, 'app.txt'), 'hello\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'first')
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: { ...process.env, MULTITERM_E2E: '1', MULTITERM_E2E_FAKE_AGENTS: '1', MULTITERM_USER_DATA: userDataDir }
  })
  page = await app.firstWindow()
  await expect(page.getByRole('heading', { name: 'Grizz에 오신 걸 환영해요' })).toBeVisible()
  await page.evaluate(
    (path) => (window as unknown as TestHooks).__multitermTest.run({ type: 'addProject', path }),
    projectDir
  )
})

test.afterAll(async () => {
  await app?.close()
  rmSync(userDataDir, { recursive: true, force: true })
  rmSync(projectDir, { recursive: true, force: true })
})

test('Orchestrator 단추를 누르면 지휘자 탭이 열린다', async () => {
  await openOrchestrator()
  // 탭은 왼쪽 목록을 접었을 때 나온다
  await page.getByRole('button', { name: '프로젝트 목록 접기' }).click()
  // 지휘자는 오른쪽 지휘석(채팅)으로 열린다. 이 시험은 터미널 보기(빈 PowerShell)로 바꿔 mterm을 직접 친다.
  await page.getByRole('complementary', { name: 'Orchestrator' }).getByRole('button', { name: '터미널로 보기' }).click()
  await expect(tab('Orchestrator')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: '채팅으로 보기' })).toBeVisible()
  await runInTerminal('"역할-" + (mterm ping | ConvertFrom-Json).data.role')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('역할-orchestrator')
})

test('지휘자가 작업을 넣고 일꾼을 띄우면, 일꾼 탭이 보던 화면을 빼앗지 않고 뒤에서 켜진다', async () => {
  await runInTerminal(
    [
      '$run = (mterm status | ConvertFrom-Json).data.run',
      '$brief = "$($run.folder)/T1.md"',
      "Set-Content -Path $brief -Value '# T1 로그인 화면'",
      'mterm task-add --id T1 --title 로그인화면 --brief-file $brief --files src/login --kind research | Out-Null',
      '"시작-" + (mterm worker-start --task T1 | ConvertFrom-Json).ok'
    ].join('; ')
  )
  // 지휘마다 처음 일꾼을 띄울 때는 사용자가 허용해야 한다
  const ask = page.getByRole('alertdialog', { name: '일꾼 띄우기 허용' })
  // mterm을 세 번 부른 뒤라, 컴퓨터가 바쁘면 5초를 넘긴다
  await expect(ask).toContainText('T1 로그인화면', { timeout: 15_000 })
  // 일꾼 모델 배정이 같은 줄 안에 보인다 (--kind research → Claude Haiku, 지휘 계획 5단계)
  await expect(ask).toContainText('T1 로그인화면 · Claude Haiku')
  await ask.getByRole('button', { name: '허용' }).click()
  await expect(ask).toHaveCount(0)
  await expect.poll(screenText, { timeout: 15_000 }).toContain('시작-True')
  await expect(workerChip()).toHaveText(/Workers 1\/1/) // 일꾼 탭은 탭 막대 대신 일꾼 칩에 묶인다
  await expect(tab('T1 로그인화면')).toHaveCount(0)
  await expect(tab('Orchestrator')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(countShells, { timeout: 15_000 }).toBe(2) // 지휘자 + 뒤에서 켜진 일꾼
})

test('일꾼은 일꾼을 띄울 수 없고, 끝나면 보고한다', async () => {
  await openWorker('T1')
  await expect(tab('T1 로그인화면')).toHaveAttribute('aria-selected', 'true')
  await runInTerminal('"일꾼이띄우기-" + (mterm worker-start --task T1 | ConvertFrom-Json).ok')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('일꾼이띄우기-False')
  await runInTerminal(
    [
      '$b = (mterm brief | ConvertFrom-Json).data',
      "Set-Content -Path $b.resultFile -Value '로그인 화면 완성'",
      '"보고-" + (mterm done --summary 로그인완성 --result-file $b.resultFile | ConvertFrom-Json).ok'
    ].join('; ')
  )
  await expect.poll(screenText, { timeout: 15_000 }).toContain('보고-True')
})

test('지휘자는 wait으로 일꾼의 완료 보고를 받는다', async () => {
  await tab('Orchestrator').click()
  await runInTerminal('$e = (mterm wait --timeout 5 | ConvertFrom-Json).data; "받음-" + $e.events[0].type + "-" + $e.events[0].taskId')
  await expect.poll(screenText, { timeout: 20_000 }).toContain('받음-task_done-T1')
})

test('지휘자는 일꾼 화면을 볼 수 있고, 일꾼이 셸 프롬프트(에이전트 없음)면 글을 보내지 않는다', async () => {
  await runInTerminal('mterm task-add --id T2 --title 검토 --brief-file "$($run.folder)/T1.md" --readonly | Out-Null; "둘째-" + (mterm worker-start --task T2 | ConvertFrom-Json).ok')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('둘째-True') // 두 번째는 다시 묻지 않는다
  await expect.poll(countShells, { timeout: 15_000 }).toBe(3)
  await runInTerminal('"화면줄-" + ((mterm peek --task T2 --lines 5 | ConvertFrom-Json).data.lines -join "|").Contains("PS ")')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('화면줄-True')
  await runInTerminal(
    // 일꾼이 아직 켜지는 중(바쁨)이면 1초마다 다시 시도한다.
    'Set-Content -Path "$($run.folder)/msg.md" -Value "hello"; do { Start-Sleep 1; $r = mterm send --task T2 --file "$($run.folder)/msg.md" | ConvertFrom-Json } while ($r.error -like "*busy*"); "보내기-" + $r.error'
  )
  await expect.poll(screenText, { timeout: 15_000 }).toContain('보내기-the worker is at a plain shell prompt')
})

test('일꾼 칩: 탭 막대에 일꾼 상황이 보이고, 목록에서 [보기]로 일꾼 탭에 간다', async () => {
  const chip = workerChip()
  await expect(chip).toHaveText(/Workers 1\/2/) // T1 완료, T2 작업 중
  await chip.click()
  const panel = page.getByRole('dialog', { name: 'Workers 목록' })
  await expect(panel).toContainText('완료')
  await expect(panel).toContainText('로그인완성')
  // 진행 칩 목록: 작업마다 모델 배정 (T1 research → Claude Haiku, T2 기본 build → Claude Sonnet)
  await expect(panel.getByRole('listitem').filter({ hasText: 'T1' })).toContainText('Claude Haiku')
  await expect(panel.getByRole('listitem').filter({ hasText: 'T2' })).toContainText('Claude Sonnet')
  await panel.getByRole('listitem').filter({ hasText: 'T2' }).getByRole('button', { name: '보기' }).click()
  await expect(tab('T2 검토')).toHaveAttribute('aria-selected', 'true')
})

test('모델 칩은 지휘 탭을 볼 때만 입력창 옆에 보인다', async () => {
  await expect(page.getByRole('button', { name: /^모델/ })).toHaveCount(0)
  await tab('Orchestrator').click()
  const modelChip = page.getByRole('button', { name: /^모델/ })
  await expect(modelChip).toBeVisible()
  await modelChip.click()
  await expect(page.getByRole('menu', { name: '모델 고르기' })).toContainText('Opus')
  await page.keyboard.press('Escape')
  await page.mouse.click(5, 300) // 바깥을 눌러 닫는다
  await expect(page.getByRole('menu', { name: '모델 고르기' })).toHaveCount(0)
})

test('[모두 멈춤]을 누르면 일하는 일꾼 탭이 닫히고 지휘자에게 알려진다', async () => {
  await workerChip().click()
  await page.getByRole('dialog', { name: 'Workers 목록' }).getByRole('button', { name: '모두 멈춤' }).click()
  await expect(tab('T2 검토')).toHaveCount(0)
  await expect(workerChip()).toHaveText(/Workers 0\/2/)
  await runInTerminal('"멈춤알림-" + (((mterm wait --timeout 5 | ConvertFrom-Json).data.events | ForEach-Object type) -join ",").Contains("stopped_by_user")')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('멈춤알림-True')
})

test('격리 작업: 일꾼은 프로젝트 밖 별도 git 폴더에서 일하고, 끝나면 "합치기 전", merge하면 원래 폴더에 들어온다', async () => {
  await tab('Orchestrator').click()
  await runInTerminal(
    'mterm task-add --id T3 --title 격리 --brief-file "$($run.folder)/T1.md" --isolate | Out-Null; "격리시작-" + (mterm worker-start --task T3 | ConvertFrom-Json).ok'
  )
  await expect.poll(screenText, { timeout: 20_000 }).toContain('격리시작-True')
  await openWorker('T3')
  await runInTerminal(
    [
      '"격리폴더-" + ((Get-Location).Path -like "*worktrees*")',
      "Set-Content -Path app.txt -Value 'from T3' -NoNewline",
      '$b = (mterm brief | ConvertFrom-Json).data',
      "Set-Content -Path $b.resultFile -Value 'T3 보고'",
      '"격리보고-" + (mterm done --summary T3끝 --result-file $b.resultFile | ConvertFrom-Json).ok'
    ].join('; ')
  )
  await expect.poll(screenText, { timeout: 20_000 }).toContain('격리보고-True')
  await expect(screenText()).resolves.toContain('격리폴더-True')
  expect(readFileSync(join(projectDir, 'app.txt'), 'utf8')).toBe('hello\n') // 합치기 전에는 원래 폴더 그대로

  await workerChip().click()
  await expect(page.getByRole('dialog', { name: 'Workers 목록' })).toContainText('합치기 전')
  await page.keyboard.press('Escape')

  await tab('Orchestrator').click()
  await runInTerminal('$m = mterm merge --task T3 | ConvertFrom-Json; "합침-" + $m.ok + "-" + $m.data.note')
  await expect.poll(screenText, { timeout: 20_000 }).toContain('합침-True')
  expect(readFileSync(join(projectDir, 'app.txt'), 'utf8')).toBe('from T3')
  await expect(tab('T3 격리')).toHaveCount(0) // 합치면 그 일꾼 탭은 닫히고 작업 폴더도 지워진다
  await expect(screenText()).resolves.not.toContain('still in use')
})

test('큰 변경은 다른 AI의 검토를 통과해야 합쳐진다', async () => {
  await tab('Orchestrator').click()
  await runInTerminal(
    'mterm task-add --id T4 --title 큰변경 --brief-file "$($run.folder)/T1.md" --isolate | Out-Null; "큰시작-" + (mterm worker-start --task T4 | ConvertFrom-Json).ok'
  )
  await expect.poll(screenText, { timeout: 20_000 }).toContain('큰시작-True')
  await openWorker('T4')
  await runInTerminal('Set-Content -Path big.txt -Value (1..100); "큰보고-" + (mterm done --summary T4끝 | ConvertFrom-Json).ok')
  await expect.poll(screenText, { timeout: 20_000 }).toContain('큰보고-True')

  await tab('Orchestrator').click()
  await runInTerminal(
    [
      '$m = mterm merge --task T4 | ConvertFrom-Json; "검토전-" + $m.ok + "-" + $m.error.Contains("--review-of T4")',
      '$r = mterm task-add --id R4 --title 검토 --brief-file "$($run.folder)/T1.md" --review-of T4 | ConvertFrom-Json',
      '"검토시작-" + $r.data.task.agent + "-" + (mterm worker-start --task R4 | ConvertFrom-Json).ok'
    ].join('; ')
  )
  await expect.poll(screenText, { timeout: 25_000 }).toContain('검토시작-codex-True') // T4를 만든 AI(claude)가 아닌 AI
  expect(await screenText()).toContain('검토전-False-True')
  await openWorker('R4')
  await runInTerminal(
    '$b = (mterm brief | ConvertFrom-Json).data; "변경내용-" + (Get-Content -Raw $b.review.diffFile).Contains("+100"); "판정-" + (mterm done --verdict pass --summary 좋음 | ConvertFrom-Json).ok'
  )
  await expect.poll(screenText, { timeout: 20_000 }).toContain('판정-True')
  expect(await screenText()).toContain('변경내용-True')

  await tab('Orchestrator').click()
  await runInTerminal('"검토후-" + (mterm merge --task T4 | ConvertFrom-Json).ok; mterm worker-close --task R4 | Out-Null')
  await expect.poll(screenText, { timeout: 20_000 }).toContain('검토후-True')
  expect(readFileSync(join(projectDir, 'big.txt'), 'utf8')).toContain('100')
})

test('끝난 일꾼 탭은 worker-close로 닫힌다. 그 탭에 글을 치던 중이면 이어 친 글이 옆 터미널로 가지 않는다', async () => {
  await tab('Orchestrator').click()
  await runInTerminal(
    'Start-Sleep 5; $c = mterm worker-close --task T1 | ConvertFrom-Json; "닫음-" + $c.ok + "-" + $c.data.closedTabs + "-" + ((mterm status | ConvertFrom-Json).data.tabs.title -join ",").Contains("T1 ")'
  )
  await openWorker('T1')
  const input = page.getByLabel('터미널에 보낼 글')
  await input.focus()
  await page.keyboard.type('exit')
  await expect(input).toHaveValue('exit')
  await expect(tab('T1 ')).toHaveCount(0, { timeout: 15_000 })
  // 앱이 탭을 바꿨으니 초점은 어느 글칸·터미널에도 없다
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('BODY')
  await page.keyboard.type('exit')
  await page.keyboard.press('Enter')
  await expect(input).toHaveValue('')
  await tab('Orchestrator').click()
  await expect.poll(screenText, { timeout: 15_000 }).toContain('닫음-True-1-False')
})

test('보조 터미널: Orchestrator가 청한 명령은 [실행]을 눌러야 돌고, 매듭 표시 탭으로 생겨 읽고 닫을 수 있다 (지휘 계획 3단계)', async () => {
  await tab('Orchestrator').click()
  await runInTerminal(
    [
      '$run = (mterm status | ConvertFrom-Json).data.run',
      '$cmd = "$($run.folder)/dev.cmd.txt"; $why = "$($run.folder)/dev.why.txt"',
      // 보조 터미널 안에는 mterm 토큰을 주지 않는다: [] 사이가 비어 있어야 한다
      "Set-Content -Path $cmd -Value 'Write-Output \"HELPER-OK-[$env:MULTITERM_TOKEN]\"; Start-Sleep 30'",
      "Set-Content -Path $why -Value '화면 확인용 개발 서버' -Encoding utf8",
      '$o = mterm term-open --name dev --cmd-file $cmd --why-file $why | ConvertFrom-Json; "열기-" + $o.ok + "-" + $o.data.term'
    ].join('; ')
  )
  const ask = page.getByRole('alertdialog', { name: '명령 실행 확인' })
  await expect(ask).toContainText('Write-Output "HELPER-OK-[$env:MULTITERM_TOKEN]"; Start-Sleep 30')
  await expect(ask).toContainText('PowerShell에서 실행')
  await expect(ask.locator('.askcard__why')).toContainText('Orchestrator가 적은 이유: “화면 확인용 개발 서버”')
  await expect(ask).toContainText(basename(projectDir))
  const before = await countShells()
  await page.waitForTimeout(500)
  expect(await countShells()).toBe(before) // [실행] 전에는 아무것도 돌지 않는다
  await expect(tab('X1 dev')).toHaveCount(0)

  await ask.getByRole('button', { name: '실행' }).click()
  await expect(ask).toHaveCount(0)
  await expect.poll(screenText, { timeout: 15_000 }).toContain('열기-True-X1')
  await expect(tab('X1 dev')).toHaveCount(1)
  await expect(tab('X1 dev').getByRole('img', { name: 'Orchestrator가 연 터미널' })).toBeVisible()
  await expect(tab('Orchestrator')).toHaveAttribute('aria-selected', 'true') // 보던 화면을 빼앗지 않는다
  await expect.poll(countShells, { timeout: 15_000 }).toBe(before + 1)

  await runInTerminal(
    '$ok = $false; for ($i = 0; $i -lt 15 -and -not $ok; $i++) { Start-Sleep 1; $ok = ((mterm term-read --term X1 | ConvertFrom-Json).data.lines -join "|").Contains("HELPER-OK-[]") }; "읽기-" + $ok + "-" + (mterm term-list | ConvertFrom-Json).data.terms[0].state'
  )
  await expect.poll(screenText, { timeout: 25_000 }).toContain('읽기-True-running')

  await runInTerminal('"닫기-" + (mterm term-close --term X1 | ConvertFrom-Json).ok')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('닫기-True')
  await expect(tab('X1 dev')).toHaveCount(0)
  await expect.poll(countShells, { timeout: 15_000 }).toBe(before)
})

test('보조 터미널: 명령이 끝난 탭의 [다시 시작]은 확인 없이 다시 돌지 않는다', async () => {
  await runInTerminal(
    [
      '$once = "$($run.folder)/once.cmd.txt"',
      "Set-Content -Path $once -Value 'Write-Output HELPER-DONE'",
      '$o = mterm term-open --name once --cmd-file $once | ConvertFrom-Json; "한번-" + $o.ok + "-" + $o.data.term'
    ].join('; ')
  )
  const ask = page.getByRole('alertdialog', { name: '명령 실행 확인' })
  await expect(ask).toContainText('Write-Output HELPER-DONE')
  await ask.getByRole('button', { name: '실행' }).click()
  await expect.poll(screenText, { timeout: 15_000 }).toContain('한번-True-X2')
  await runInTerminal('do { Start-Sleep 1; $s = (mterm term-list | ConvertFrom-Json).data.terms[0].state } while ($s -ne "exited"); "끝남-" + $s')
  await expect.poll(screenText, { timeout: 20_000 }).toContain('끝남-exited')
  const before = await countShells()

  await tab('X2 once').click()
  const stopped = page.getByRole('status').filter({ hasText: '터미널이 끝났어요' })
  await stopped.getByRole('button', { name: '다시 시작' }).click()
  await expect(page.getByText('그대로 다시 켤 수 없어요')).toBeVisible()
  expect(await countShells()).toBe(before)

  await tab('Orchestrator').click()
  await runInTerminal('"정리-" + (mterm term-close --term X2 | ConvertFrom-Json).ok')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('정리-True')
  await expect(tab('X2 once')).toHaveCount(0)
})

test('보조 터미널: 명령이 끝나면 wait에 term_exited가 오고, term-restart를 [실행]하면 같은 탭에서 다시 돈다 (지휘 계획 4a단계)', async () => {
  await runInTerminal(
    [
      '$seq = (mterm status | ConvertFrom-Json).data.run.lastEventSeq',
      '$quick = "$($run.folder)/quick.cmd.txt"',
      "Set-Content -Path $quick -Value 'Write-Output QUICK-RUN; exit 3'",
      '$o = mterm term-open --name quick --cmd-file $quick | ConvertFrom-Json; "빠른-" + $o.ok + "-" + $o.data.term'
    ].join('; ')
  )
  const ask = page.getByRole('alertdialog', { name: '명령 실행 확인' })
  await expect(ask).toContainText('Write-Output QUICK-RUN; exit 3')
  await ask.getByRole('button', { name: '실행' }).click()
  await expect.poll(screenText, { timeout: 15_000 }).toContain('빠른-True-X3')
  await runInTerminal(
    '$e = $null; for ($i = 0; $i -lt 10 -and -not $e; $i++) { $w = (mterm wait --since $seq --timeout 3 | ConvertFrom-Json).data; $e = $w.events | Where-Object { $_.type -eq "term_exited" } | Select-Object -First 1 }; "끝남사건-" + $e.term + "-" + $e.exitCode + "-" + $e.reason'
  )
  await expect.poll(screenText, { timeout: 40_000 }).toContain('끝남사건-X3-3-exited')
  const before = await countShells()

  await runInTerminal(
    [
      '$seq2 = (mterm status | ConvertFrom-Json).data.run.lastEventSeq',
      '$again = "$($run.folder)/again.cmd.txt"',
      "Set-Content -Path $again -Value 'Write-Output QUICK-AGAIN; Start-Sleep 30'",
      '$r = mterm term-restart --term X3 --cmd-file $again | ConvertFrom-Json; "다시-" + $r.ok + "-" + $r.data.term'
    ].join('; ')
  )
  await expect(ask).toContainText('다시 실행')
  await expect(ask).toContainText('X3 quick')
  await expect(ask).toContainText('Write-Output QUICK-AGAIN; Start-Sleep 30')
  await page.waitForTimeout(500)
  expect(await countShells()).toBe(before) // [실행] 전에는 아무것도 돌지 않는다
  await ask.getByRole('button', { name: '실행' }).click()
  await expect.poll(screenText, { timeout: 15_000 }).toContain('다시-True-X3')
  await expect(tab('X3 quick')).toHaveCount(1) // 같은 탭을 다시 쓴다
  await expect.poll(countShells, { timeout: 15_000 }).toBe(before + 1)
  await runInTerminal(
    '$ok = $false; for ($i = 0; $i -lt 15 -and -not $ok; $i++) { Start-Sleep 1; $ok = ((mterm term-read --term X3 | ConvertFrom-Json).data.lines -join "|").Contains("QUICK-AGAIN") }; "다시읽기-" + $ok + "-" + ((mterm term-list | ConvertFrom-Json).data.terms | Where-Object term -eq "X3").state'
  )
  await expect.poll(screenText, { timeout: 25_000 }).toContain('다시읽기-True-running')

  // 진행 칩의 목록에 보조 터미널이 한 줄로 보인다
  await workerChip().click()
  const row = page.getByRole('dialog', { name: 'Workers 목록' }).getByRole('listitem').filter({ hasText: 'X3' })
  await expect(row).toContainText('돌아감')
  await expect(row.getByRole('button', { name: '보기' })).toBeVisible()
  await page.keyboard.press('Escape')

  await runInTerminal('"다시정리-" + (mterm term-close --term X3 | ConvertFrom-Json).ok')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('다시정리-True')
  await expect.poll(countShells, { timeout: 15_000 }).toBe(before)
  // 지휘자가 다시 켜려고 끈 셸과 term-close로 끈 셸은 사건을 만들지 않는다
  await runInTerminal(
    '"다시켬사건-" + @((mterm wait --since $seq2 --timeout 2 | ConvertFrom-Json).data.events | Where-Object { $_.type -like "term_*" }).Count'
  )
  await expect.poll(screenText, { timeout: 15_000 }).toContain('다시켬사건-0')
})

test('화면을 새로 고쳐 꺼진 보조 터미널과 일꾼은 끝났다고 지휘자에게 알린다 (지휘 계획 4a단계)', async () => {
  await runInTerminal(
    [
      '$b = "$($run.folder)/w9.md"; Set-Content -Path $b -Value "w9"',
      'mterm task-add --id W9 --title w9 --brief-file $b --readonly | Out-Null',
      '"새일꾼-" + (mterm worker-start --task W9 | ConvertFrom-Json).ok'
    ].join('; ')
  )
  await expect.poll(screenText, { timeout: 15_000 }).toContain('새일꾼-True')
  await runInTerminal(
    [
      '$seq3 = (mterm status | ConvertFrom-Json).data.run.lastEventSeq',
      'Set-Content -Path "$($run.folder)/seq.txt" -Value $seq3',
      '$long = "$($run.folder)/long.cmd.txt"',
      "Set-Content -Path $long -Value 'Write-Output LONG-RUN; Start-Sleep 60'",
      '$o = mterm term-open --name long --cmd-file $long | ConvertFrom-Json; "긴-" + $o.ok + "-" + $o.data.term'
    ].join('; ')
  )
  const ask = page.getByRole('alertdialog', { name: '명령 실행 확인' })
  await expect(ask).toContainText('LONG-RUN')
  const before = await countShells()
  await ask.getByRole('button', { name: '실행' }).click()
  await expect.poll(screenText, { timeout: 15_000 }).toContain('긴-True-X4')
  await expect.poll(countShells, { timeout: 15_000 }).toBe(before + 1)

  await page.reload()
  await tab('Orchestrator').click()
  await runInTerminal(
    [
      '$run = (mterm status | ConvertFrom-Json).data.run; $cmd = "$($run.folder)/dev.cmd.txt"',
      '$s = [int](Get-Content -Path "$($run.folder)/seq.txt")',
      '$all = (mterm wait --since $s --timeout 3 | ConvertFrom-Json).data.events',
      '$e = ($all | Where-Object { $_.type -eq "term_exited" -and $_.term -eq "X4" } | Select-Object -First 1)',
      '"꺼진일꾼-" + ($all | Where-Object type -eq "worker_exited").taskId + "-" + ((mterm status | ConvertFrom-Json).data.run.tasks | Where-Object id -eq "W9").status',
      '"새로고침사건-" + $e.reason + "-" + ((mterm term-list | ConvertFrom-Json).data.terms | Where-Object term -eq "X4").state'
    ].join('; ')
  )
  await expect.poll(screenText, { timeout: 25_000 }).toContain('새로고침사건-screen-closed-exited')
  expect(await screenText()).toContain('꺼진일꾼-W9-stopped')
  await runInTerminal('"긴정리-" + (mterm term-close --term X4 | ConvertFrom-Json).ok')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('긴정리-True')
  await expect(tab('X4 long')).toHaveCount(0)
})

test('일꾼 한도: worker-limit을 막대에서 [허용]하면 그 지휘의 한도가 바뀐다 (지휘 계획 4a단계)', async () => {
  await runInTerminal(
    [
      '$lw = "$($run.folder)/limit.why.txt"',
      "Set-Content -Path $lw -Value '독립된 작업 7개' -Encoding utf8",
      '$l = mterm worker-limit --max 7 --why-file $lw | ConvertFrom-Json; "한도-" + $l.ok + "-" + (mterm status | ConvertFrom-Json).data.run.limits.maxRunningWorkers'
    ].join('; ')
  )
  const ask = page.getByRole('alertdialog', { name: '일꾼 수 늘리기 확인' })
  await expect(ask).toContainText('동시에 일하는 일꾼을 7명까지 늘릴까요?')
  await expect(ask.locator('.askcard__why')).toContainText('독립된 작업 7개')
  await ask.getByRole('button', { name: '허용' }).click()
  await expect(ask).toHaveCount(0)
  await expect.poll(screenText, { timeout: 15_000 }).toContain('한도-True-7')
})

test('보조 터미널: [거절]하면 아무것도 돌지 않는다', async () => {
  const before = await countShells()
  await runInTerminal('$o = mterm term-open --name dev --cmd-file $cmd | ConvertFrom-Json; "다시열기-" + $o.ok')
  const ask = page.getByRole('alertdialog', { name: '명령 실행 확인' })
  await expect(ask).toContainText('HELPER-OK')
  await ask.getByRole('button', { name: '거절' }).click()
  await expect.poll(screenText, { timeout: 15_000 }).toContain('다시열기-False')
  await expect(page.getByRole('tab').filter({ hasText: /^X\d/ })).toHaveCount(0)
  expect(await countShells()).toBe(before)
})

test('보통 탭은 지휘 명령을 쓸 수 없다', async () => {
  await openTerminal()
  await runInTerminal('"보통탭-" + (mterm task-add --id T9 --title x --brief-file x --readonly | ConvertFrom-Json).ok')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('보통탭-False')
})
