// 실제 앱을 띄워서 프로젝트·탭·터미널이 동작하는지 확인한다. (먼저 npm run build 필요)
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { byHost, FIRST_SHELL, IS_WINDOWS, appKey } from './host'

interface TestHooks {
  __multitermTest: {
    readAllScreens(): string[]
    run(command: unknown): Promise<boolean>
    showWorkReport(tabId: string, report: { endedAt: number; busyMs: number; summary: string | null; files: string[] }): void
  }
}

// 실제 사용자 데이터 대신 쓸 임시 폴더들
const userDataDir = mkdtempSync(join(tmpdir(), 'multiterm-e2e-data-'))
const projectDir = mkdtempSync(join(tmpdir(), 'multiterm-e2e-project-'))
const projectName = basename(projectDir)

let app: ElectronApplication
let page: Page

async function launch(): Promise<void> {
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: { ...process.env, MULTITERM_E2E: '1', MULTITERM_USER_DATA: userDataDir }
  })
  page = await app.firstWindow()
}

/** 첫 탭의 셸이 정해진 폴더에서 떴는지: 프롬프트로 본다. 맥은 프롬프트가 사람마다 달라 폴더를 물어본다 */
async function expectFirstShellReady(): Promise<void> {
  if (IS_WINDOWS) return expect.poll(screenText, { timeout: 15_000 }).toMatch(/PS C:\\Windows\\System32>/i)
  await runInTerminal('[ "$PWD" = "$HOME" ] && echo "집-$((1+1))"')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('집-2')
}

const screenText = (): Promise<string> =>
  page.evaluate(() => (window as unknown as TestHooks).__multitermTest.readAllScreens().join('\n'))

const countShells = (): Promise<number> =>
  app.evaluate(() => (globalThis as unknown as { __multitermPtyCount(): number }).__multitermPtyCount())

const isGlobalShellRunning = (): Promise<boolean> =>
  app.evaluate(() =>
    (globalThis as unknown as { __multitermGlobalShellRunning(): boolean }).__multitermGlobalShellRunning()
  )

async function runInTerminal(command: string): Promise<void> {
  const input = page.getByLabel('터미널에 보낼 글')
  await expect(input).toBeEnabled({ timeout: 20_000 })
  await input.fill(command)
  await input.press('Enter')
}

const tab = (title: string) => page.getByRole('tab').filter({ hasText: title })

/** 새 터미널 단추: 메뉴 없이 바로 열린다 */
const openTerminal = (): Promise<void> => page.getByRole('button', { name: '새 터미널' }).click()

test.describe.configure({ mode: 'serial' })

test.beforeAll(launch)

test.afterAll(async () => {
  await app?.close()
  rmSync(userDataDir, { recursive: true, force: true })
  rmSync(projectDir, { recursive: true, force: true })
})

test('처음 켜면 폴더 추가 안내가 보인다', async () => {
  await expect(page.getByRole('heading', { name: 'Grizz에 오신 걸 환영해요' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Grizz 로고' })).toBeVisible()
})

test('맨 앞의 PowerShell 탭은 누를 때 시작되고 System32에서 열리며, Ctrl+`로 오간다', async () => {
  expect(await isGlobalShellRunning()).toBe(false) // 미리 띄워 두지 않는다
  await tab(FIRST_SHELL).click()
  const view = page.getByRole('region', { name: FIRST_SHELL })
  await expect(view).toBeVisible()
  await expectFirstShellReady()
  expect(await isGlobalShellRunning()).toBe(true)

  await page.keyboard.press(appKey('Control+Backquote'))
  await expect(view).toHaveCount(0)
  expect(await isGlobalShellRunning()).toBe(true) // 화면만 바뀌고 셸은 계속 돈다
})

test('PowerShell 탭의 "다시 열기"를 누르면 새 PowerShell로 바뀐다 (전에 만든 변수가 사라짐)', async () => {
  await tab(FIRST_SHELL).click()
  await runInTerminal(byHost('$grizzMark = "old-shell"; echo "mark=$grizzMark"', 'grizzMark=old-shell; echo "mark=$grizzMark"'))
  await expect.poll(screenText, { timeout: 10_000 }).toContain('mark=old-shell')

  await page.getByRole('button', { name: `${FIRST_SHELL} 다시 열기` }).click()
  await expect.poll(screenText, { timeout: 15_000 }).not.toContain('mark=old-shell') // 화면도 새로
  await expectFirstShellReady()
  // 다시 연 뒤 초점은 터미널에 있다. (단추에 남으면 친 글자가 사라진다)
  if (!IS_WINDOWS) await page.locator('.terminal-host .xterm-helper-textarea').focus() // 위에서 입력칸을 썼다
  await page.keyboard.type('echo "mark=$grizzMark;"')
  await page.keyboard.press('Enter')
  await expect.poll(screenText, { timeout: 10_000 }).toContain('mark=;')
  expect(await isGlobalShellRunning()).toBe(true)

  // 안 보고 있을 때는 "다시 열기"가 없다. (잘못 눌러 돌던 작업이 꺼지지 않게)
  await page.keyboard.press(appKey('Control+Backquote'))
  await expect(page.getByRole('region', { name: FIRST_SHELL })).toHaveCount(0)
  await expect(page.getByRole('button', { name: `${FIRST_SHELL} 다시 열기` })).toHaveCount(0)
})

test('폴더를 추가하면 목록에 나오고, 무엇을 열지 고르는 화면이 보인다', async () => {
  await page.evaluate(
    (path) => (window as unknown as TestHooks).__multitermTest.run({ type: 'addProject', path }),
    projectDir
  )
  await expect(page.getByRole('complementary', { name: '프로젝트 목록' })).toContainText(projectName)
  await expect(page.getByRole('button', { name: /터미널 추가/ })).toBeVisible()
})

test('터미널을 열면 그 프로젝트 폴더에서 셸이 시작된다', async () => {
  await page.getByRole('button', { name: /터미널 추가/ }).click()
  // 탭은 왼쪽 목록을 접었을 때 나온다
  await page.getByRole('button', { name: '프로젝트 목록 접기' }).click()
  await expect(tab('터미널 1')).toBeVisible()
  await runInTerminal(byHost('echo "폴더-$((Get-Location).Path.Length -gt 0)"; (Get-Location).Path', 'pwd'))
  await expect.poll(screenText, { timeout: 15_000 }).toContain(projectName)
})

test('탭 안에서 mterm 명령으로 Grizz에 물어볼 수 있다 (사람이 칠 때·AI가 받아 갈 때)', async () => {
  // 화면에 바로 찍을 때는 읽기 쉬운 JSON
  await runInTerminal('mterm ping')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('"app": "grizz"')
  // 다른 프로그램이 받아 갈 때는 ASCII JSON 한 줄 → 그대로 해석된다
  await runInTerminal(byHost('"mterm-탭수-" + (mterm status | ConvertFrom-Json).data.tabs.Count', `echo "mterm-탭수-$(mterm status | grep -o '"isMe"' | grep -c .)"`))
  await expect.poll(screenText, { timeout: 15_000 }).toContain('mterm-탭수-1')
  // 통로가 막힌 곳(Codex 보안 상자)에서 쓰는 우편함으로도 같은 답이 온다
  await runInTerminal(byHost(
    '$env:MTERM_TRANSPORT="mailbox"; "우편함-" + (mterm status | ConvertFrom-Json).data.tabs.Count; Remove-Item Env:MTERM_TRANSPORT',
    `echo "우편함-$(MTERM_TRANSPORT=mailbox mterm status | grep -o '"isMe"' | grep -c .)"`
  ))
  await expect.poll(screenText, { timeout: 15_000 }).toContain('우편함-1')
})

test('하단 입력창에 쓴 한글 명령이 실행되고, 연달아 보내도 순서가 섞이지 않는다', async () => {
  await runInTerminal(byHost('echo "첫째-$(1+1)"', 'echo "첫째-$((1+1))"'))
  await runInTerminal(byHost('echo "둘째-$(2+2)"', 'echo "둘째-$((2+2))"'))
  await expect.poll(screenText, { timeout: 15_000 }).toContain('둘째-4')
  const text = await screenText()
  expect(text.indexOf('첫째-2')).toBeGreaterThan(-1)
  expect(text.indexOf('첫째-2')).toBeLessThan(text.indexOf('둘째-4'))
})

test('탭을 하나 더 열고 오가도 이전 탭의 셸은 계속 돈다', async () => {
  await openTerminal()
  await expect(tab('터미널 2')).toHaveAttribute('aria-selected', 'true')
  await runInTerminal(byHost('echo "두번째탭-$(3+3)"', 'echo "두번째탭-$((3+3))"'))
  await expect.poll(screenText, { timeout: 15_000 }).toContain('두번째탭-6')

  await tab('터미널 1').getByRole('button', { name: '터미널 1', exact: true }).click()
  await expect(tab('터미널 1')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(countShells).toBe(2)
  await expect.poll(screenText).toContain('첫째-2')
})

test('터미널에 초점이 있어도 단축키로 탭을 오가고, 탭의 점을 눌러도 바뀐다', async () => {
  await page.locator('.terminal-area').click()
  const selected = (title: string) => expect(tab(title)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press(appKey('Control+Digit2'))
  await selected('터미널 2')
  await page.keyboard.press(appKey('Control+Digit1'))
  await selected('터미널 1')
  await page.keyboard.press(appKey('Control+Tab'))
  await selected('터미널 2')
  await page.keyboard.press(appKey('Control+Shift+Tab'))
  await selected('터미널 1')
  await page.keyboard.press(appKey('Control+Digit9'))
  await selected('터미널 2')
  await tab('터미널 1').locator('.tab__dot').click()
  await selected('터미널 1')
})

test('키보드만으로도 탭을 고른다: 보고 있는 탭에서 ←→로 옮겨 가고 Enter·Space로 바꾼다', async () => {
  const selected = (title: string) => expect(tab(title)).toHaveAttribute('aria-selected', 'true')
  // 탭 막대에서 Tab 키로 멈추는 탭 자리는 지금 보고 있는 탭 하나뿐이다. (나머지는 ←→로 간다)
  await expect(tab('터미널 1')).toHaveAttribute('tabindex', '0')
  await expect(tab('터미널 2')).toHaveAttribute('tabindex', '-1')
  await tab('터미널 1').focus()
  await expect(tab('터미널 1')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(tab('터미널 2')).toBeFocused()
  await selected('터미널 1') // 옮겨 가기만 하고 아직 바꾸지 않는다
  await page.keyboard.press('Enter')
  await selected('터미널 2')
  // 탭이 바뀐 뒤 터미널이 초점을 가져가는 것보다 늦게 탭에 초점을 둔다.
  await expect.poll(async () => {
    await tab('터미널 2').focus()
    return tab('터미널 2').evaluate((element) => element === document.activeElement)
  }).toBe(true)
  await page.keyboard.press('ArrowLeft')
  await expect(tab('터미널 1')).toBeFocused()
  await page.keyboard.press('Space')
  await selected('터미널 1')
})

test('탭을 닫으면 그 탭의 셸도 끝난다', async () => {
  await page.getByRole('button', { name: '터미널 2 닫기' }).click()
  await expect(tab('터미널 2')).toHaveCount(0)
  await expect.poll(countShells, { timeout: 5_000 }).toBe(1)
})

test('Ctrl+Shift+1로 새 터미널을 열고 Ctrl+Shift+W로 닫는다', async () => {
  await page.keyboard.press(appKey('Control+Shift+Digit1'))
  await expect(tab('터미널 2')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(countShells, { timeout: 10_000 }).toBe(2)
  await page.keyboard.press(appKey('Control+Shift+KeyW'))
  await expect(tab('터미널 2')).toHaveCount(0)
  await expect.poll(countShells, { timeout: 5_000 }).toBe(1)
})

test('격자 보기: 시작 안 한 탭은 자동으로 켜지 않고, 칸을 고르면 입력창이 그 칸으로 보낸다', async () => {
  const cells = page.locator('.cell')
  await page.keyboard.press(appKey('Control+Shift+KeyG'))
  await expect(cells).toHaveCount(1)

  await page.keyboard.press(appKey('Control+Shift+Digit1')) // 격자에서 새 터미널
  await expect(cells).toHaveCount(2)
  const startButton = page.getByRole('button', { name: '▶ 시작' })
  await expect(startButton).toBeVisible()
  expect(await countShells()).toBe(1) // 자동으로 켜지지 않았다
  await startButton.click()
  await expect.poll(countShells, { timeout: 10_000 }).toBe(2)

  await cells.nth(0).click()
  await expect(cells.nth(0)).toHaveClass(/cell--active/)
  await runInTerminal(byHost('echo "격자-$(5+5)"', 'echo "격자-$((5+5))"'))
  await expect.poll(screenText, { timeout: 15_000 }).toContain('격자-10')

  // 터미널이 2개면 위아래로 나눈다
  const [upper, lower] = [await cells.nth(0).boundingBox(), await cells.nth(1).boundingBox()]
  expect(lower!.y).toBeGreaterThan(upper!.y + upper!.height - 4)
  expect(upper!.width).toBe(lower!.width)

  // 3개면 새 터미널이 위쪽을 좌우로 나누고, 아래(두 번째 터미널)는 줄 전체 너비 그대로
  await page.keyboard.press(appKey('Control+Shift+Digit1'))
  await expect(cells).toHaveCount(3)
  const grid = await page.locator('.grid').boundingBox()
  const top = await cells.nth(0).boundingBox()
  const bottom = await cells.nth(1).boundingBox()
  const added = await cells.nth(2).boundingBox()
  expect(added!.y).toBe(top!.y)
  expect(added!.x).toBeGreaterThan(top!.x + top!.width - 4)
  expect(bottom!.width).toBeGreaterThan(grid!.width - 4)
  expect(top!.width).toBeLessThan(grid!.width / 2 + 4)
  expect(bottom!.y).toBeGreaterThan(top!.y + top!.height - 4)
  await cells.nth(2).getByRole('button', { name: /닫기$/ }).click()
  await expect(cells).toHaveCount(2)

  await page.getByRole('button', { name: '격자 보기' }).click() // 버튼으로 끄기
  await expect(cells).toHaveCount(0)
  await page.getByRole('button', { name: '터미널 2 닫기' }).click()
  await expect.poll(countShells, { timeout: 5_000 }).toBe(1)
})

test('터미널이 끝나면 나오는 "다시 시작" 버튼을 실제로 누를 수 있다', async () => {
  await runInTerminal('exit')
  const restart = page.getByRole('button', { name: '다시 시작' })
  await expect(restart).toBeVisible({ timeout: 10_000 })
  await expect.poll(countShells, { timeout: 5_000 }).toBe(0)
  await restart.click() // 터미널 그림 층에 가려져 있으면 여기서 실패한다
  await expect(page.getByLabel('터미널에 보낼 글')).toBeEnabled({ timeout: 20_000 })
  await expect.poll(countShells, { timeout: 5_000 }).toBe(1)
})

test('Claude·Codex처럼 터미널 이름을 정하면 탭 이름이 따라 바뀌고, 직접 바꾼 이름은 그대로 둔다', async () => {
  await page.keyboard.press(appKey('Control+Shift+Digit1'))
  await expect(tab('터미널 2')).toHaveAttribute('aria-selected', 'true')
  // 진짜 Claude Code가 보내는 것과 같은 신호(OSC 0)를 보낸다. 끝나면 화면에 표시 글자가 찍힌다.
  const setTitle = async (title: string, sum: number): Promise<void> => {
    await runInTerminal(
      byHost(
        `Write-Host -NoNewline "$([char]27)]0;${title}$([char]7)"; echo "이름보냄-$(${sum - 1}+1)"`,
        // 맥의 zsh는 프롬프트마다 이름을 다시 쓰므로, 진짜 AI처럼 명령이 도는 동안 보낸다
        `printf '\\033]0;${title}\\007'; echo "이름보냄-$((${sum - 1}+1))"`
      )
    )
    await expect.poll(screenText, { timeout: 15_000 }).toContain(`이름보냄-${sum}`)
  }

  await setTitle('✳ 로그인 버그 고치기', 11)
  await expect(tab('로그인 버그 고치기')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByLabel('터미널에 보낼 글')).toHaveAttribute('placeholder', '로그인 버그 고치기에 보내기')
  // 회전 표시만 바뀐 제목은 같은 이름이다
  await setTitle('⠐ 로그인 버그 고치기', 12)
  await expect(tab('로그인 버그 고치기')).toHaveCount(1)
  // 프로그램 이름뿐인 제목이면 원래 이름으로 돌아간다
  await setTitle('✳ Claude Code', 13)
  await expect(tab('터미널 2')).toHaveAttribute('aria-selected', 'true')

  // 직접 이름을 바꾸면 그 뒤로는 터미널 이름을 따르지 않는다
  await tab('터미널 2').getByRole('button', { name: '터미널 2', exact: true }).dblclick()
  const rename = page.getByLabel('탭 이름')
  await rename.fill('내 탭')
  await rename.press('Enter')
  await expect(tab('내 탭')).toHaveAttribute('aria-selected', 'true')
  await setTitle('✳ 다른 일', 14)
  await expect(tab('다른 일')).toHaveCount(0)
  await expect(tab('내 탭')).toHaveCount(1)

  await page.keyboard.press(appKey('Control+Shift+KeyW'))
  await expect.poll(countShells, { timeout: 5_000 }).toBe(1)
})

test('설정: 기본 터미널을 명령 프롬프트로 바꾸면 새 탭이 cmd로 열린다', async () => {
  test.skip(!IS_WINDOWS, '맥의 셸은 zsh 하나다')
  const dialog = page.getByRole('dialog', { name: '설정' })
  const chooseShell = async (label: string): Promise<void> => {
    await page.keyboard.press(appKey('Control+Comma'))
    await expect(dialog).toBeVisible()
    await dialog.getByLabel(label).check()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }

  await chooseShell('명령 프롬프트 (cmd)')
  await page.keyboard.press(appKey('Control+Shift+Digit1'))
  await expect(tab('터미널 2')).toHaveAttribute('aria-selected', 'true')
  await runInTerminal('echo %OS%') // cmd에서만 Windows_NT로 바뀐다
  await expect.poll(screenText, { timeout: 15_000 }).toContain('Windows_NT')
  // cmd에서도 mterm 명령이 된다 (mterm.cmd). 파이프로 받으면 ASCII JSON 한 줄
  await runInTerminal('mterm ping | findstr grizz')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('"app":"grizz"')
  await page.keyboard.press(appKey('Control+Shift+KeyW'))
  await expect.poll(countShells, { timeout: 5_000 }).toBe(1)

  // Git Bash가 깔린 컴퓨터면 Git Bash에서도 mterm 명령이 된다 (mterm 셸 스크립트)
  if (existsSync('C:\\Program Files\\Git\\bin\\bash.exe')) {
    await chooseShell('Git Bash')
    await page.keyboard.press(appKey('Control+Shift+Digit1'))
    await runInTerminal(`echo "bash-$((6*7))"; mterm ping | grep -o '"app":"[a-z]*"'`)
    await expect.poll(screenText, { timeout: 20_000 }).toContain('bash-42')
    await expect.poll(screenText, { timeout: 15_000 }).toContain('"app":"grizz"')
    await page.keyboard.press(appKey('Control+Shift+KeyW'))
    await expect.poll(countShells, { timeout: 5_000 }).toBe(1)
  }

  await chooseShell('PowerShell') // 뒤 테스트를 위해 되돌린다
})

test('안 보는 탭에서 오래 걸린 명령이 끝나면 확인 표시가 붙고, 그 탭을 보면 사라진다', async () => {
  await page.keyboard.press(appKey('Control+Shift+Digit1'))
  await expect(tab('터미널 2')).toHaveAttribute('aria-selected', 'true')
  // 9초 동안 계속 출력하는 명령 (일반 터미널은 8초 넘게 걸린 명령만 알림)
  await runInTerminal(byHost('1..10 | % { echo "진행-$_"; Start-Sleep -Milliseconds 900 }', 'for i in {1..10}; do echo "진행-$i"; sleep 0.9; done'))
  await expect(tab('터미널 2').locator('.tab__dot--busy')).toBeVisible({ timeout: 10_000 })
  await page.keyboard.press(appKey('Control+Digit1')) // 다른 탭을 보는 사이에 끝나게 한다
  const badge = tab('터미널 2').getByLabel('안 보는 사이 작업이 끝났어요')
  await expect(badge).toBeVisible({ timeout: 20_000 })
  // 접은 목록은 프로젝트 첫 글자의 배지로, 펴면 그 터미널 줄에 글자로 알려 준다
  const list = page.getByRole('complementary', { name: '프로젝트 목록' })
  await expect(list.getByRole('button', { name: /작업이 끝났어요/ })).toBeVisible()
  await page.keyboard.press(appKey('Control+Shift+KeyB'))
  await expect(list.locator('.session').filter({ hasText: '터미널 2' })).toContainText('끝남')
  await page.keyboard.press(appKey('Control+Shift+KeyB'))
  // Ctrl+. : 나를 기다리는 탭으로 간다
  await page.keyboard.press(appKey('Control+Period'))
  await expect(badge).toHaveCount(0)
  await page.keyboard.press(appKey('Control+Digit1'))

  await page.keyboard.press(appKey('Control+Digit2'))
  await expect(badge).toHaveCount(0)
  await page.keyboard.press(appKey('Control+Shift+KeyW'))
  await expect.poll(countShells, { timeout: 5_000 }).toBe(1)
})

test('AI가 오래 일하고 끝나면 "끝난 일" 카드가 쉬운 말로 뜨고, 개발 서버 주소가 있으면 [화면에서 확인하기]가 보인다', async () => {
  await runInTerminal('echo "Local: http://localhost:5173/"')
  // 입력한 줄에도 주소가 보이므로, 실행 결과 줄까지 나올 때(두 번)를 기다린다. (Enter가 늦게 가면 카드가 바로 내려간다)
  const urlCount = async (): Promise<number> => (await screenText()).split('Local: http://localhost:5173/').length - 1
  await expect.poll(urlCount, { timeout: 10_000 }).toBeGreaterThanOrEqual(2)
  const tabId = await page.evaluate(async () => {
    const workspace = await window.multiterm.workspace.get()
    return workspace.activeTabIds[workspace.activeProjectId ?? ''] ?? ''
  })
  await page.evaluate(
    (id) =>
      (window as unknown as TestHooks).__multitermTest.showWorkReport(id, {
        endedAt: Date.now(),
        busyMs: 4 * 60_000,
        summary: '로그인이 가끔 풀리던 문제를 고쳤어요.',
        files: ['src/auth/login.ts', 'src/auth/login.test.ts']
      }),
    tabId
  )
  const card = page.getByRole('region', { name: '끝난 일' })
  await expect(card).toContainText('로그인이 가끔 풀리던 문제를 고쳤어요.')
  await expect(card).toContainText('4분 걸림')
  await expect(card.getByRole('button', { name: /화면에서 확인하기/ })).toContainText('localhost:5173')
  await card.getByRole('button', { name: /파일 2개가 바뀌었어요/ }).click()
  await expect(card).toContainText('src/auth/login.test.ts')
  await card.getByRole('button', { name: /확인했어요/ }).click()
  await expect(card).toHaveCount(0)
})

/** 설정 창에서 전문가형 스위치를 켜거나 끈다. */
async function setExpertMode(isOn: boolean): Promise<void> {
  await page.keyboard.press(appKey('Control+Comma'))
  const settings = page.getByRole('dialog', { name: '설정' })
  const box = settings.getByRole('checkbox', { name: /전문가형/ })
  if ((await box.isChecked()) !== isOn) await box.click()
  await expect(box).toBeChecked({ checked: isOn })
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
}

test('자주 쓰는 부탁: 쓴 글을 저장해 두고, 고르면 보내지 않고 입력칸에 넣는다. 지우기는 두 번 눌러야 한다', async () => {
  const field = page.getByLabel('터미널에 보낼 글')
  const opener = page.getByRole('button', { name: '자주 쓰는 부탁' })
  const list = page.getByRole('group', { name: '자주 쓰는 부탁' })
  const before = await screenText()
  await field.fill('echo saved-request')
  await opener.click()
  await list.getByRole('button', { name: '지금 쓴 글 저장' }).click()
  const item = list.getByRole('button', { name: 'echo saved-request', exact: true })
  await expect(item).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)

  await field.fill('')
  await opener.click()
  await item.click()
  await expect(list).toHaveCount(0)
  await expect(field).toHaveValue('echo saved-request')
  await expect(field).toBeFocused()
  expect(await screenText()).toBe(before) // 보내지 않았다
  await expect.poll(() => JSON.parse(readFileSync(join(userDataDir, 'settings.json'), 'utf8')).savedRequests).toEqual(['echo saved-request'])

  await opener.click()
  await list.getByRole('button', { name: '지우기: echo saved-request' }).click()
  await expect(item).toBeVisible()
  await page.waitForTimeout(350) // 바로 이어 누른 것은 더블클릭으로 보고 넘긴다
  await list.getByRole('button', { name: '정말 지우기: echo saved-request' }).click()
  await expect(item).toHaveCount(0)
  // 바깥을 누르거나 단축키로 다른 창을 열면 닫힌다.
  await field.click()
  await expect(list).toHaveCount(0)
  await opener.click()
  await expect(list).toBeVisible()
  await page.keyboard.press(appKey('Control+Comma'))
  const settings = page.getByRole('dialog', { name: '설정' })
  await expect(settings).toBeFocused()
  await expect(list).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
  await field.fill('')
})

test('전문가형: 파일 찾기(Ctrl+Shift+P)로 @경로를 넣고, 바뀐 줄 보기를 열고 닫는다. 기본형에서는 열리지 않는다', async () => {
  writeFileSync(join(projectDir, 'hello-grizz.txt'), '안녕 Grizz\n둘째 줄\n', 'utf8')
  const finder = page.getByRole('dialog', { name: '파일 찾기' })
  const field = page.getByLabel('터미널에 보낼 글')

  // 기본형에서는 단축키를 눌러도 열리지 않는다.
  await page.keyboard.press(appKey('Control+Shift+KeyP'))
  await page.waitForTimeout(300)
  await expect(finder).toHaveCount(0)

  await setExpertMode(true)
  await field.fill('')
  await page.keyboard.press(appKey('Control+Shift+KeyP'))
  await page.getByLabel('파일 이름으로 찾기').fill('hello-gri')
  await expect(finder.getByRole('option', { name: /hello-grizz\.txt/ })).toBeVisible()
  await page.keyboard.press('Alt+Enter')
  await expect(finder).toHaveCount(0)
  await expect(field).toHaveValue('@hello-grizz.txt ')
  await field.fill('')

  await page.keyboard.press(appKey('Control+Shift+KeyP'))
  await page.getByLabel('파일 이름으로 찾기').fill('hello-gri')
  await expect(finder.getByRole('option', { name: /hello-grizz\.txt/ })).toBeVisible()
  await page.keyboard.press('Enter')
  const viewer = page.getByRole('region', { name: 'hello-grizz.txt 바뀐 줄 보기' })
  await expect(viewer).toContainText('안녕 Grizz')
  // 덮인 뒤의 터미널은 단축키로 닫히지 않는다
  const tabCount = await page.getByRole('tab').count()
  await page.keyboard.press(appKey('Control+Shift+KeyW'))
  await page.waitForTimeout(300)
  await expect(page.getByRole('tab')).toHaveCount(tabCount)
  // 맥의 ⌘W는 맨 앞에 보이는 이 창을 닫는다 (macClose.e2e.ts)
  if (process.platform !== 'darwin') {
    await expect(viewer).toBeVisible()
    await page.keyboard.press('Escape')
  }
  await expect(viewer).toHaveCount(0)

  await setExpertMode(false)
})

test('쓰던 글은 탭마다 따로 남고, 붙여넣은 그림은 파일로 저장돼 @경로로 들어간다', async () => {
  const field = page.getByLabel('터미널에 보낼 글')
  await field.fill('첫 탭에 쓰던 글')
  await page.keyboard.press(appKey('Control+Shift+Digit1'))
  await expect(tab('터미널 2')).toBeVisible()
  await expect(field).toHaveValue('')
  await expect(field).toBeEnabled({ timeout: 20_000 })
  await tab('터미널 1').click()
  await expect(field).toHaveValue('첫 탭에 쓰던 글')

  await field.evaluate(async (element) => {
    const canvas = document.createElement('canvas')
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve))
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([blob as Blob], 'image.png', { type: 'image/png' }))
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(field).toHaveValue(/^첫 탭에 쓰던 글 @\.multiterm\/pastes\/image-[\w-]+\.png $/)
  const [, path] = (await field.inputValue()).split('@')
  expect(readFileSync(join(projectDir, path.trim())).subarray(1, 4).toString()).toBe('PNG')
  await field.fill('')
  await page.getByRole('button', { name: '터미널 2 닫기' }).click()
  await expect(tab('터미널 2')).toHaveCount(0)
})

test('빈 입력칸에서 ↑·↓로 그 탭에 보낸 말을 다시 부르고, 쓰던 글은 덮지 않는다', async () => {
  const field = page.getByLabel('터미널에 보낼 글')
  for (const command of ['echo recall-one', 'echo recall-two']) {
    await field.fill(command)
    await field.press('Enter')
    await expect(field).toHaveValue('')
  }
  await field.press('ArrowUp')
  await expect(field).toHaveValue('echo recall-two')
  await field.press('ArrowUp')
  await expect(field).toHaveValue('echo recall-one')
  await field.press('ArrowDown')
  await field.press('ArrowDown')
  await expect(field).toHaveValue('')
  // 여러 줄이면 한 줄 높이 칸에 다 안 보이므로 단추가 줄 수를 알려 준다. (단추 높이는 그대로)
  const button = page.locator('.input-bar__send')
  const height = (await button.boundingBox())?.height
  await field.fill('echo one\necho two')
  await expect(button).toHaveText('2줄')
  expect((await button.boundingBox())?.height).toBe(height)
  await field.fill('쓰던 글')
  await expect(button).toHaveText('')
  await field.press('ArrowUp')
  await expect(field).toHaveValue('쓰던 글')
  await field.fill('')
})

test('Ctrl+Shift+F로 터미널에서 글자를 찾고, 찾은 글이 골라져 있어도 Ctrl+C는 멈추기로 간다', async () => {
  await runInTerminal(byHost('1..120 | % { "찾기줄 $_" }', 'for i in {1..120}; do echo "찾기줄 $i"; done'))
  await expect.poll(screenText, { timeout: 20_000 }).toContain('찾기줄 120')
  const host = page.locator('.terminal-host')
  const before = await host.boundingBox()

  await page.keyboard.press(appKey('Control+Shift+F'))
  const bar = page.getByRole('search', { name: '터미널에서 찾기' })
  const query = page.getByLabel('찾을 글')
  await expect(query).toBeFocused()
  expect(await host.boundingBox()).toEqual(before)

  // 7, 70~79: 가장 최근 것부터 위로 올라가고, Shift+Enter로 내려온다.
  await query.fill('찾기줄 7')
  await expect(bar.getByRole('status')).toHaveText('11/11')
  await query.press('Enter')
  await expect(bar.getByRole('status')).toHaveText('10/11')
  await query.press('Shift+Enter')
  await expect(bar.getByRole('status')).toHaveText('11/11')
  await query.fill('어디에도 없는 글')
  await expect(bar.getByRole('status')).toHaveText('없음')
  await expect(bar.getByRole('button', { name: '위로 찾기' })).toBeDisabled()

  // 찾은 글이 골라진 채 터미널에서 Ctrl+C: 복사가 아니라 돌던 명령을 멈춘다.
  await runInTerminal(byHost('Start-Sleep 60', 'sleep 60'))
  await query.fill('찾기줄 7')
  await expect(bar.getByRole('status')).toHaveText('11/11')
  await host.locator('.xterm-helper-textarea').focus()
  await page.keyboard.press('Control+C')
  await runInTerminal(byHost('echo ("멈춤" + "확인")', 'echo "멈춤""확인"'))
  await expect.poll(screenText, { timeout: 15_000 }).toContain('멈춤확인')

  // 찾는 중에 사람이 마우스로 고른 글은 출력이 더 나와도 그대로 남고, Ctrl+C로 복사된다.
  await page.evaluate(() => {
    const store = window as unknown as { copied?: string }
    navigator.clipboard.writeText = (text) => {
      store.copied = text
      return Promise.resolve()
    }
  })
  const copied = (): Promise<string | undefined> => page.evaluate(() => (window as unknown as { copied?: string }).copied)
  await query.fill('찾기줄 7')
  await runInTerminal(byHost('1..8 | % { Start-Sleep -Milliseconds 400 }; echo ("늦은" + "출력")', 'sleep 3.2; echo "늦은""출력"'))
  const area = (await host.boundingBox())!
  await page.mouse.move(area.x + 12, area.y + area.height / 3)
  await page.mouse.down()
  await page.mouse.move(area.x + 220, area.y + area.height / 3, { steps: 4 })
  await page.mouse.up()
  await expect.poll(screenText, { timeout: 15_000 }).toContain('늦은출력')
  await page.waitForTimeout(600) // 찾기 부품은 출력이 멎고 0.2초 뒤에 다시 찾는다
  await page.keyboard.press(byHost('Control+C', 'Meta+KeyC'))
  await expect.poll(copied).toBeTruthy()
  expect(await copied()).not.toBe('찾기줄 7')

  // 단추를 눌러도 초점은 입력칸에 남는다. (같은 글을 다시 넣으면 새로 찾지 않으므로 비웠다가 넣는다)
  await query.fill('')
  await expect(bar.getByRole('status')).toHaveText('')
  await query.fill('찾기줄 7')
  await expect(bar.getByRole('status')).toHaveText('11/11')
  await bar.getByRole('button', { name: '위로 찾기' }).click()
  await expect(bar.getByRole('status')).toHaveText('10/11')
  await expect(query).toBeFocused()

  // Esc로 닫으면 터미널로 돌아가고, 다른 터미널에 갔다 와도 다시 뜨지 않는다.
  await page.keyboard.press(appKey('Control+Shift+F'))
  await expect(query).toBeFocused()
  await query.press('Escape')
  await expect(bar).toHaveCount(0)
  await expect(host.locator('.xterm-helper-textarea')).toBeFocused()
  await page.keyboard.press(appKey('Control+Shift+F'))
  await expect(bar).toBeVisible()
  await page.keyboard.press(appKey('Control+`'))
  await expect(bar).toHaveCount(0)
  await page.keyboard.press(appKey('Control+`'))
  await expect(tab('터미널 1')).toHaveAttribute('aria-selected', 'true')
  await expect(bar).toHaveCount(0)
})

test('격자에서는 고른 칸에서 찾고, 보기를 바꾸거나 탭을 닫으면 찾기도 닫힌다', async () => {
  const bar = page.getByRole('search', { name: '터미널에서 찾기' })
  await page.keyboard.press(appKey('Control+Shift+F'))
  await expect(bar).toBeVisible()
  await page.keyboard.press(appKey('Control+Shift+G'))
  await expect(page.locator('.cell--active')).toBeVisible()
  await expect(bar).toHaveCount(0)
  await page.keyboard.press(appKey('Control+Shift+F'))
  await expect(page.locator('.cell--active').getByRole('search')).toBeVisible()
  await page.keyboard.press(appKey('Control+Shift+G'))
  await expect(bar).toHaveCount(0)

  // 설정 창 뒤에서는 열리지 않는다.
  await page.keyboard.press(appKey('Control+,'))
  await expect(page.getByRole('dialog', { name: '설정' })).toBeVisible()
  await page.keyboard.press(appKey('Control+Shift+F'))
  await expect(bar).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '설정' })).toHaveCount(0)

  // 찾기를 연 채 탭을 닫아도 남지 않는다.
  const count = await page.getByRole('tab').count()
  await page.keyboard.press(appKey('Control+Shift+1'))
  await expect(page.getByRole('tab')).toHaveCount(count + 1)
  await page.keyboard.press(appKey('Control+Shift+F'))
  await expect(bar).toBeVisible()
  await page.keyboard.press(appKey('Control+Shift+W'))
  await expect(page.getByRole('tab')).toHaveCount(count)
  await expect(bar).toHaveCount(0)
})

test('터미널에 초점이 있어도 설정 창은 Esc로 닫히고, 닫으면 터미널로 돌아간다', async () => {
  const typing = page.locator('.terminal-host .xterm-helper-textarea')
  await typing.focus()
  await page.keyboard.press(appKey('Control+Comma'))
  const dialog = page.getByRole('dialog', { name: '설정' })
  await expect(dialog).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(typing).toBeFocused()

  // 바깥을 눌러 닫아도 터미널로 돌아간다.
  await page.keyboard.press(appKey('Control+Comma'))
  await expect(dialog).toBeFocused()
  await page.locator('.help-backdrop').click({ position: { x: 5, y: 5 } })
  await expect(dialog).toHaveCount(0)
  await expect(typing).toBeFocused()

  // 그 사이 초점이 터미널로 옮겨 가도(탭 이동 등) Esc는 설정 창이 받는다. 도움말이 위에 있으면 도움말부터 닫힌다.
  await page.keyboard.press(appKey('Control+Comma'))
  await page.keyboard.press('F1')
  const help = page.getByRole('dialog', { name: '단축키 도움말' })
  await expect(help).toBeFocused()
  // 도움말이 설정 위에 보인다. (한가운데 있는 것이 도움말)
  const topDialog = () => page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('[role=dialog]')?.getAttribute('aria-label'))
  expect(await topDialog()).toBe('단축키 도움말')
  await typing.focus()
  await page.keyboard.press('Escape')
  await expect(help).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // 도움말을 연 채 설정을 열면 도움말은 닫힌다.
  await page.keyboard.press('F1')
  await expect(help).toBeFocused()
  await page.keyboard.press(appKey('Control+Comma'))
  await expect(dialog).toBeFocused()
  await expect(help).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(typing).toBeFocused()
})

test('터미널에 나온 주소와 파일 이름을 눌러서 연다. 없는 파일이나 끌어서 고를 때는 열지 않는다', async () => {
  // 진짜 브라우저·탐색기를 열지 않고 무엇을 열려고 했는지만 적어 둔다.
  await app.evaluate(({ shell }) => {
    const store = globalThis as unknown as { opened: string[] }
    store.opened = []
    shell.openExternal = async (url) => {
      store.opened.push(url)
    }
    shell.showItemInFolder = (path) => {
      store.opened.push(path)
    }
  })
  const opened = (): Promise<string[]> => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)
  writeFileSync(join(projectDir, 'link-target.txt'), '눌러서 연 파일\n', 'utf8')
  await runInTerminal(byHost(
      'Clear-Host; "http://localhost:5173에서 보세요"; "link-target.txt를 고쳤어요"; "no-such-file.txt"; "줄수=" + $Host.UI.RawUI.WindowSize.Height',
      'clear; echo "http://localhost:5173에서 보세요"; echo "link-target.txt를 고쳤어요"; echo "no-such-file.txt"; echo "줄수=$LINES"'
    ))
  await expect.poll(screenText, { timeout: 15_000 }).toMatch(/줄수=\d+/)

  const screen = page.locator('.terminal-host .xterm-screen')
  const box = (await screen.boundingBox())!
  const rowHeight = box.height / Number(/줄수=(\d+)/.exec(await screenText())![1])
  const at = (row: number): { x: number; y: number } => ({ x: box.x + 40, y: box.y + rowHeight * (row + 0.5) })
  const pointer = page.locator('.terminal-host .xterm-cursor-pointer')

  await page.mouse.move(at(0).x, at(0).y)
  await expect(pointer).toHaveCount(1)
  await page.mouse.click(at(0).x, at(0).y)
  await expect.poll(opened).toEqual(['http://localhost:5173'])

  // 기본형: 탐색기에서 그 파일을 골라 보여 준다.
  await page.mouse.move(at(1).x, at(1).y)
  await expect(pointer).toHaveCount(1)
  await page.mouse.click(at(1).x, at(1).y)
  await expect.poll(async () => (await opened()).length).toBe(2)
  expect((await opened())[1]).toMatch(/link-target\.txt$/)

  // 없는 파일은 누를 수 없고, 끌어서 고르면 열리지 않는다.
  await page.mouse.move(at(2).x, at(2).y)
  await expect(pointer).toHaveCount(0)
  await page.mouse.move(at(0).x - 20, at(0).y)
  await page.mouse.down()
  await page.mouse.move(at(0).x + 40, at(0).y, { steps: 4 })
  await page.mouse.up()
  // 두 번 눌러 낱말을 고를 때도 열리지 않는다.
  await page.mouse.dblclick(at(0).x, at(0).y, { delay: 20 })
  await page.waitForTimeout(600)
  expect(await opened()).toHaveLength(2)
  await page.mouse.click(at(0).x + 400, at(0).y) // 고른 글 풀기

  // 전문가형: "바뀐 줄 보기"로 연다.
  await setExpertMode(true)
  await page.mouse.move(at(1).x, at(1).y)
  await expect(pointer).toHaveCount(1)
  await page.mouse.click(at(1).x, at(1).y)
  const viewer = page.getByRole('region', { name: 'link-target.txt 바뀐 줄 보기' })
  await expect(viewer).toContainText('눌러서 연 파일')
  // 터미널을 눌러 열었어도 Esc는 이 화면이 받고(터미널 속 AI를 멈추지 않고), 닫으면 터미널로 돌아간다.
  await expect(viewer).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(page.locator('.terminal-host .xterm-helper-textarea')).toBeFocused()
  await setExpertMode(false)
  expect(await opened()).toHaveLength(2)
})

test('터미널에 초점이 있을 때 F1을 눌러도 Esc는 도움말이 받고 닫힌다', async () => {
  const typing = page.locator('.terminal-host .xterm-helper-textarea')
  await typing.focus()
  await page.keyboard.press('F1')
  const help = page.getByRole('dialog', { name: '단축키 도움말' })
  await expect(help).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(help).toHaveCount(0)
  await expect(typing).toBeFocused()
})

test('F1을 누르면 단축키 도움말이 열리고 다시 누르면 닫힌다', async () => {
  await page.keyboard.press('F1')
  await expect(page.getByRole('dialog', { name: '단축키 도움말' })).toBeVisible()
  await page.keyboard.press('F1')
  await expect(page.getByRole('dialog', { name: '단축키 도움말' })).toHaveCount(0)
})

test('화면을 새로 고침해도 이전 셸이 남지 않는다', async () => {
  await page.reload()
  await expect(tab('터미널 1')).toBeVisible()
  await expect(page.getByLabel('터미널에 보낼 글')).toBeEnabled({ timeout: 20_000 })
  await expect.poll(countShells, { timeout: 5_000 }).toBe(1)
})

test('Claude Code와 Codex가 이 터미널에서 실행된다', async () => {
  await runInTerminal('claude --version')
  await expect.poll(screenText, { timeout: 30_000 }).toContain('(Claude Code)')
  await runInTerminal('codex --version')
  await expect.poll(screenText, { timeout: 30_000 }).toContain('codex-cli')
})

test('화면이 모르는 탭 번호로는 셸을 만들 수 없다', async () => {
  const result = await page.evaluate(() =>
    window.multiterm.pty.create({ tabId: 'no-such-tab', cols: 80, rows: 24 })
  )
  expect(result.ok).toBe(false)
})

test('상대 경로나 네트워크 폴더는 프로젝트로 추가할 수 없다', async () => {
  for (const path of ['.', 'src', '\\\\server\\share']) {
    const added = await page.evaluate(
      (target) => (window as unknown as TestHooks).__multitermTest.run({ type: 'addProject', path: target }),
      path
    )
    expect(added).toBe(false)
  }
  await page.getByRole('button', { name: '안내 닫기' }).click()
})

test('앱을 다시 켜면 프로젝트와 탭이 그대로 돌아온다', async () => {
  await app.close()
  await launch()
  await expect(page.locator('.tabbar__project')).toHaveText(projectName) // 접어 둔 목록도 그대로
  await expect(tab('터미널 1')).toBeVisible()
  await expect(page.getByLabel('터미널에 보낼 글')).toBeEnabled({ timeout: 20_000 })
})
