// 실제 앱에서 지휘 채팅창을 확인한다. Claude 대신 가짜 Claude(fixtures/fakeClaude.mjs)를 쓴다. (구독 사용량을 쓰지 않음)
import { appKey } from './host'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface TestHooks {
  __multitermTest: { run(command: unknown): Promise<boolean> }
}

const userDataDir = mkdtempSync(join(tmpdir(), 'multiterm-e2e-chat-data-'))
const projectDir = mkdtempSync(join(tmpdir(), 'multiterm-e2e-chat-project-'))

let app: ElectronApplication
let page: Page

async function launch(): Promise<void> {
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: {
      ...process.env,
      MULTITERM_E2E: '1',
      // 터미널 보기로 바꿔도 실제 AI 대신 빈 셸이 뜬다.
      MULTITERM_E2E_FAKE_AGENTS: '1',
      MULTITERM_E2E_FAKE_CLAUDE: join(__dirname, 'fixtures', 'fakeClaude.mjs'),
      MULTITERM_USER_DATA: userDataDir
    }
  })
  page = await app.firstWindow()
}

const chatInput = () => page.getByLabel('Orchestrator에게 보낼 글')
const chatList = () => page.locator('.chat__list')
const lastAnswer = () => page.locator('.chat__bubble--ai').last()
const tab = (title: string) => page.getByRole('tab').filter({ hasText: title })

/** 위쪽 줄의 Orchestrator 단추 */
const openOrchestrator = (): Promise<void> => page.getByRole('button', { name: /^Orchestrator 열기/ }).click()
const panel = () => page.getByRole('complementary', { name: 'Orchestrator' })
const countShells = (): Promise<number> =>
  app.evaluate(() => (globalThis as unknown as { __multitermPtyCount(): number }).__multitermPtyCount())

async function say(text: string): Promise<void> {
  await expect(chatInput()).toBeEnabled({ timeout: 20_000 })
  await chatInput().fill(text)
  await chatInput().press('Enter')
}

/** 저장 파일에 기억된 지휘 채팅의 대화 번호 */
function savedSessionId(): string | undefined {
  const file = join(userDataDir, 'workspace.json')
  if (!existsSync(file)) return undefined
  const saved = JSON.parse(readFileSync(file, 'utf8')) as { tabs: { role?: string; chatSessionId?: string }[] }
  return saved.tabs.find((item) => item.role === 'orchestrator')?.chatSessionId
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  await launch()
  await expect(page.getByRole('heading', { name: 'Grizz에 오신 걸 환영해요' })).toBeVisible()
  await page.evaluate((path) => (window as unknown as TestHooks).__multitermTest.run({ type: 'addProject', path }), projectDir)
})

test.afterAll(async () => {
  await app?.close()
  rmSync(userDataDir, { recursive: true, force: true })
  rmSync(projectDir, { recursive: true, force: true })
})

test('위쪽 줄의 Orchestrator 단추를 누르면 오른쪽 지휘석이 열리고 지휘자가 켜진다', async () => {
  await openOrchestrator()
  await expect(panel()).toBeVisible()
  await expect(tab('Orchestrator')).toHaveCount(0) // 지휘자는 탭이 아니라 지휘석에 있다
  await expect(page.getByText('Orchestrator에게 할 일을 말해 주세요.')).toBeVisible()
  await expect(page.locator('.chat__status')).toHaveText('기다리는 중', { timeout: 20_000 })
  await expect(page.getByRole('button', { name: /^모델: 기본/ })).toBeVisible()
})

/** 창 끌기 줄 안에서도 실제 마우스로 눌리는지 (Playwright 클릭은 끌기 판정을 거치지 않아 따로 본다) */
const appRegion = (locator: ReturnType<Page['locator']>): Promise<string> =>
  locator.evaluate((element) => getComputedStyle(element).getPropertyValue('-webkit-app-region'))

test('Orchestrator 패널은 완전히 닫을 수 있고, 위쪽 줄의 단추나 Ctrl+Shift+O로 다시 연다', async () => {
  const workspaceWidth = async (): Promise<number> => (await page.locator('.workspace').boundingBox())!.width
  const before = await workspaceWidth()
  await panel().getByRole('button', { name: 'Orchestrator 패널 닫기' }).click()
  await expect(page.getByRole('complementary', { name: /Orchestrator/ })).toHaveCount(0) // 좁은 막대도 남지 않는다
  expect(await workspaceWidth()).toBeGreaterThan(before + 100) // 가운데가 넓어진다
  const reopen = page.getByRole('navigation', { name: '터미널 탭' }).getByRole('button', { name: /^Orchestrator 패널 열기/ })
  await expect(reopen).toBeVisible()
  await expect(reopen).toBeFocused() // 키보드 위치가 열기 단추로 온다
  expect(await appRegion(reopen)).toBe('no-drag')
  await reopen.click()
  await expect(panel()).toBeVisible()
  await expect(reopen).toHaveCount(0)
  await expect(chatInput()).toBeFocused()

  // 쓰던 글은 패널을 닫았다 열어도 남는다
  await chatInput().fill('쓰다 만 긴 지시')
  await page.keyboard.press(appKey('Control+Shift+KeyO'))
  await expect(panel()).toHaveCount(0)
  await page.keyboard.press(appKey('Control+Shift+KeyO'))
  await expect(panel()).toBeVisible()
  await expect(chatInput()).toHaveValue('쓰다 만 긴 지시')
  await chatInput().fill('')
})

test('왼쪽 프로젝트 목록을 접어도 펴기 단추는 맨 위 줄에 있다', async () => {
  await page.getByRole('button', { name: '프로젝트 목록 접기' }).click()
  const expand = page.getByRole('button', { name: '프로젝트 목록 펴기' })
  const box = await expand.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.y + box!.height).toBeLessThanOrEqual(40) // 제목줄(40px) 안
  expect(await appRegion(expand)).toBe('no-drag')
  await expand.click()
  await expect(page.getByRole('button', { name: '프로젝트 목록 접기' })).toBeVisible()
})

test('글을 보내면 내 말풍선과 지휘자의 답이 보인다', async () => {
  await say('안녕 지휘자')
  await expect(page.locator('.chat__bubble--user').last()).toHaveText('안녕 지휘자')
  await expect(lastAnswer()).toHaveText('받았어요: 안녕 지휘자', { timeout: 15_000 })
  await expect(page.locator('.chat__status')).toHaveText('기다리는 중')
  // 빈 칸에서 ↑: 보낸 말을 다시 부르고, ↓로 비운다
  await chatInput().press('ArrowUp')
  await expect(chatInput()).toHaveValue('안녕 지휘자')
  await chatInput().press('ArrowDown')
  await expect(chatInput()).toHaveValue('')
})

test('채팅 지휘자도 지휘자 권한의 mterm 통로와 지휘자 사용법을 받는다', async () => {
  await say('환경 확인')
  await expect(chatList()).toContainText('역할:orchestrator', { timeout: 30_000 })
  await say('사용법 확인')
  await expect(chatList()).toContainText('사용법:있음', { timeout: 15_000 })
})

test('허락 요청은 버튼 카드로 오고, 누른 대로만 답한다', async () => {
  await say('파일 허락 시험')
  const card = page.getByRole('group', { name: '허락 요청' }).last()
  await expect(card).toContainText('허락이 필요해요')
  await expect(card).toContainText('파일 만들기')
  await expect(card).toContainText('hello.txt')
  // 답하기 전에는 왼쪽 목록의 Orchestrator 줄에 "허락 필요"가 보이고, 프로젝트를 접으면 제목 옆 배지로 보인다.
  const list = page.getByRole('complementary', { name: '프로젝트 목록' })
  await expect(list.locator('.session').filter({ hasText: 'Orchestrator' })).toContainText('허락 필요')
  await list.getByRole('button', { name: / 접기$/, expanded: true }).click()
  await expect(list.locator('.badge--approval')).toBeVisible()
  await list.getByRole('button', { name: / 펼치기$/ }).click()
  await card.getByRole('button', { name: '허락', exact: true }).click()
  await expect(card).toContainText('허락했어요')
  await expect(chatList()).toContainText('허락됨: 파일을 만들었어요', { timeout: 15_000 })
  await expect(list).not.toContainText('허락 필요')

  await say('다시 허락 시험')
  const second = page.getByRole('group', { name: '허락 요청' }).last()
  await second.getByRole('button', { name: '거절' }).click()
  await expect(second).toContainText('거절했어요')
  await expect(chatList()).toContainText('거절됨: 만들지 않았어요', { timeout: 15_000 })
})

test('"이번 대화 동안 허락"은 Claude가 설정 파일 저장을 제안해도 이번 대화에만 적용된다', async () => {
  await say('세 번째 허락 시험')
  const card = page.getByRole('group', { name: '허락 요청' }).last()
  await card.getByRole('button', { name: '이 대화에서는 계속 허락' }).click()
  await expect(card).toContainText('이 대화에서는 계속 허락했어요')
  await expect(lastAnswer()).toHaveText('허락됨: 파일을 만들었어요 (범위:session)', { timeout: 15_000 })
})

test('자주 쓰는 부탁을 고르면 Orchestrator 입력칸에 쓰던 글 뒤로 들어간다', async () => {
  const opener = panel().getByRole('button', { name: '자주 쓰는 부탁' })
  const list = page.getByRole('group', { name: '자주 쓰는 부탁' })
  await chatInput().fill('테스트하고 커밋해 줘')
  await opener.click()
  await list.getByRole('button', { name: '지금 쓴 글 저장' }).click()
  await page.keyboard.press('Escape')
  await chatInput().fill('버그 고치고')
  await opener.click()
  await list.getByRole('button', { name: '테스트하고 커밋해 줘', exact: true }).click()
  await expect(chatInput()).toHaveValue('버그 고치고 테스트하고 커밋해 줘')
  await expect(chatInput()).toBeFocused()
  await chatInput().fill('')
})

test('입력창 옆 모델 칩으로 고른 모델이 바로 그 대화에 적용된다', async () => {
  await page.getByRole('button', { name: /^모델: 기본/ }).click()
  await page.getByRole('menu', { name: '모델 고르기' }).getByRole('menuitemradio', { name: 'Sonnet' }).click()
  await expect(chatList()).toContainText('모델을 fake-sonnet(으)로 바꿨어요.', { timeout: 15_000 })
  await expect(page.getByRole('button', { name: /^모델: Sonnet/ })).toBeVisible()
  await say('모델 확인')
  await expect(lastAnswer()).toHaveText('model:sonnet', { timeout: 15_000 })
})

test('터미널로 보기 ↔ 채팅으로 보기를 오가도 대화가 남는다', async () => {
  await page.getByRole('button', { name: '터미널로 보기' }).click()
  await expect(page.getByRole('button', { name: '채팅으로 보기' })).toBeVisible()
  await expect(page.getByLabel('터미널에 보낼 글')).toBeVisible()
  await page.getByRole('button', { name: '채팅으로 보기' }).click()
  await expect(panel()).toBeVisible()
  await expect(chatList()).toContainText('받았어요: 안녕 지휘자')
  await expect(page.locator('.chat__status')).toHaveText('기다리는 중', { timeout: 20_000 })
  // 다시 켤 때도 고른 모델(Sonnet)로 켜진다.
  await say('모델 확인')
  await expect(lastAnswer()).toHaveText('model:sonnet', { timeout: 15_000 })
})

test('터미널로 보기를 누르자마자 채팅으로 돌아와도 숨은 터미널이 남지 않는다', async () => {
  await page.getByRole('button', { name: '터미널로 보기' }).click()
  await page.getByRole('button', { name: '채팅으로 보기' }).click()
  await expect(page.locator('.chat__status')).toHaveText('기다리는 중', { timeout: 20_000 })
  // 뒤늦게 준비를 마친 터미널이 채팅을 끄지 않는다: 조금 뒤에도 켜져 있다.
  await page.waitForTimeout(1_500)
  await expect(page.locator('.chat__status')).toHaveText('기다리는 중', { timeout: 1_000 })
  await expect.poll(countShells, { timeout: 10_000 }).toBe(0)
  await say('모델 확인')
  await expect(lastAnswer()).toHaveText('model:sonnet', { timeout: 15_000 })
})

test('일꾼이 끝나면 앱이 쉬고 있는 지휘자를 깨우고, 깨운 글은 내 말풍선으로 보이지 않는다', async () => {
  test.setTimeout(150_000)
  await say('맡기기 시험')
  // 앞의 여러 명령(PowerShell)이 다 돌아야 물어보는 창이 뜬다. 컴퓨터가 바쁘면 20초를 넘기도 한다.
  await page.getByRole('alertdialog', { name: '일꾼 띄우기 허용' }).getByRole('button', { name: '허용' }).click({ timeout: 60_000 })
  await expect(lastAnswer()).toHaveText('맡겼어요', { timeout: 30_000 })
  const mine = await page.locator('.chat__bubble--user').count()
  expect(mine).toBeGreaterThan(0)

  await page.getByRole('button', { name: /^T1 wakeup 작업 중/ }).click()
  const input = page.getByLabel('터미널에 보낼 글')
  await expect(input).toBeEnabled({ timeout: 20_000 })
  await input.fill('mterm done --summary finished --report "one // two"')
  await input.press('Enter')
  await expect(lastAnswer()).toHaveText('소식:T1 task_done', { timeout: 30_000 })
  await expect(page.locator('.chat__bubble--user')).toHaveCount(mine)
})

test('앱을 다시 켜도 지휘 채팅은 같은 대화를 이어 간다', async () => {
  await expect.poll(savedSessionId, { timeout: 10_000 }).toMatch(/^[0-9a-f-]{36}$/)
  const sessionId = savedSessionId()
  await app.close()
  await launch()
  // 지휘석은 다시 켜도 열려 있고, 지난 대화를 이어 간다.
  await expect(panel()).toBeVisible()
  await say('이어가기 확인')
  await expect(lastAnswer()).toHaveText(`resume:${sessionId}`, { timeout: 20_000 })
})
