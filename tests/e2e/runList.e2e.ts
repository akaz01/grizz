// 실제 앱에서 Orchestrator 대화창 위의 일꾼 목록을 접고 편다. 일꾼은 띄우지 않고, 메인이 보내는 진행 소식만 흉내 낸다. (구독 사용량을 쓰지 않음)
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IPC, type RunSummary, type RunTaskSummary } from '../../src/shared/ipc'

interface TestWindow {
  __multitermTest: { run(command: unknown): Promise<boolean> }
  multiterm: { orchestration: { getRuns(): Promise<RunSummary[]> } }
}

const userDataDir = mkdtempSync(join(tmpdir(), 'grizz-e2e-runlist-data-'))
const projectDir = mkdtempSync(join(tmpdir(), 'grizz-e2e-runlist-project-'))

let app: ElectronApplication
let page: Page

async function launch(): Promise<void> {
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: {
      ...process.env,
      MULTITERM_E2E: '1',
      MULTITERM_E2E_FAKE_AGENTS: '1',
      MULTITERM_E2E_FAKE_CLAUDE: join(__dirname, 'fixtures', 'fakeClaude.mjs'),
      MULTITERM_USER_DATA: userDataDir
    }
  })
  page = await app.firstWindow()
}

const task = (id: string, status: RunTaskSummary['status'], isAwaitingUser = false): RunTaskSummary => ({
  id,
  title: `${id} 일`,
  status,
  summary: null,
  reason: null,
  workerTabId: null,
  mergeState: 'none',
  model: null,
  isAwaitingUser
})
const finished = (count: number): RunTaskSummary[] => Array.from({ length: count }, (_, index) => task(`D${index + 1}`, 'done'))

/** 메인이 보내는 것과 같은 모양으로 진행 상황을 화면에 알린다. 뒤늦게 온 진짜 소식(일 0개)이 덮어쓰지 않도록, 그 뒤의 소식도 이 내용으로 바꿔 보낸다 */
async function showTasks(tasks: RunTaskSummary[]): Promise<void> {
  const runs = (): Promise<RunSummary[]> => page.evaluate(() => (window as unknown as TestWindow).multiterm.orchestration.getRuns())
  await expect.poll(async () => (await runs()).length, { timeout: 15_000 }).toBeGreaterThan(0)
  const next = (await runs()).map((run) => ({ ...run, tasks }))
  await app.evaluate(
    ({ BrowserWindow }, [channel, data]) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      const send = Object.getPrototypeOf(contents).send as typeof contents.send
      contents.send = (name, ...args) => {
        send.call(contents, name, ...(name === channel ? [data] : args))
      }
      send.call(contents, channel, data)
    },
    [IPC.runsChanged, next] as const
  )
}

const section = () => page.getByRole('region', { name: 'Workers 진행 상황' })
const head = () => section().getByRole('button', { name: /^Workers/ })
const doneLine = () => section().getByRole('button', { name: /^끝난 일/ })
const rows = () => section().locator('.chat-run__title')

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  await launch()
  await expect(page.getByRole('heading', { name: 'Grizz에 오신 걸 환영해요' })).toBeVisible()
  await page.evaluate((path) => (window as unknown as TestWindow).__multitermTest.run({ type: 'addProject', path }), projectDir)
  await page.getByRole('button', { name: /^Orchestrator 열기/ }).click()
})

test.afterAll(async () => {
  await app?.close()
  rmSync(userDataDir, { recursive: true, force: true })
  rmSync(projectDir, { recursive: true, force: true })
})

test('끝난 일은 한 줄로 모이고, 누르면 펴진다. 실패하거나 멈춘 일은 그대로 보인다', async () => {
  await showTasks([...finished(6), task('R1', 'running'), task('F1', 'failed'), task('S1', 'stopped')])
  await expect(head()).toContainText('1/9 진행 중')
  await expect(rows()).toHaveText(['R1 일', 'F1 일', 'S1 일'])
  await expect(doneLine()).toHaveText('끝난 일 6개')
  await expect(doneLine()).toHaveAttribute('aria-expanded', 'false')
  await doneLine().click()
  await expect(rows()).toHaveCount(9)
  await doneLine().click()
  await expect(rows()).toHaveCount(3)
})

test('끝난 일이 하나뿐이면 모으지 않는다', async () => {
  await showTasks([task('D1', 'done'), task('R1', 'running')])
  await expect(rows()).toHaveText(['D1 일', 'R1 일'])
  await expect(doneLine()).toHaveCount(0)
})

test('제목 줄을 누르면 모두 접히고, 접혀 있어도 허락이 필요하면 보인다', async () => {
  await showTasks([...finished(3), task('R1', 'running', true)])
  await expect(head()).not.toContainText('허락 필요') // 펴져 있을 때는 그 일꾼 줄에 보인다
  await head().click()
  await expect(head()).toHaveAttribute('aria-expanded', 'false')
  await expect(section().getByRole('list')).toHaveCount(0)
  await expect(head()).toContainText('허락 필요 1')
  await showTasks([...finished(3), task('R1', 'running')])
  await expect(head()).not.toContainText('허락 필요')
})

test('일이 아주 많아도 목록은 창 높이의 40%를 넘지 않는다', async () => {
  await head().click()
  await showTasks(Array.from({ length: 30 }, (_, index) => task(`R${index + 1}`, 'running')))
  await expect(rows()).toHaveCount(30)
  const [list, limit] = await section().getByRole('list').evaluate((element) => [element.getBoundingClientRect().height, window.innerHeight * 0.4])
  expect(list).toBeLessThanOrEqual(limit + 1)
  await head().click()
})

test('앱을 다시 켜도 접힌 그대로다', async () => {
  await app.close()
  await launch()
  await expect(page.getByRole('complementary', { name: 'Orchestrator' })).toBeVisible({ timeout: 15_000 })
  await showTasks([...finished(3), task('R1', 'running')])
  await expect(head()).toHaveAttribute('aria-expanded', 'false')
  await expect(section().getByRole('list')).toHaveCount(0)
  await head().click()
  await expect(doneLine()).toHaveText('끝난 일 3개')
})
