// 맥의 ⌘Q: 일하는 AI가 있을 때만 한 번 묻는다
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test.skip(process.platform !== 'darwin', '맥에서만')

interface Asked {
  __asked: { message: string; detail: string; buttons: string[] }[]
}
type TestWindow = {
  __multitermTest: { run(command: object): Promise<boolean> }
  multiterm: { workspace: { get(): Promise<{ projects: { id: string }[]; tabs: { id: string; kind: string }[] }> }; tabs: { reportState(report: object): void } }
}

/** 메뉴의 "끄기"를 고른다 (⌘Q와 같은 항목) */
const chooseQuit = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()!.items[0].submenu!.items.find(({ accelerator }) => accelerator === 'Command+Q')!
    setTimeout(() => item.click(), 0)
  })

test('AI가 일하고 있으면 묻고, 취소하면 그대로, 끄겠다고 하면 꺼진다', async () => {
  const root = mkdtempSync(join(tmpdir(), 'multiterm-e2e-quit-'))
  const shop = join(root, 'shop')
  mkdirSync(shop)
  const app = await electron.launch({ args: ['.'], env: { ...process.env, MULTITERM_E2E: '1', MULTITERM_E2E_FAKE_AGENTS: '1', MULTITERM_RENDERER: 'dom', MULTITERM_USER_DATA: join(root, 'data') } })
  const closed = new Promise<void>((resolve) => app.once('close', () => resolve()))
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: 'Grizz에 오신 걸 환영해요' })).toBeVisible()
    const tabId = await page.evaluate(async (path) => {
      const { __multitermTest: tests, multiterm } = window as unknown as TestWindow
      await tests.run({ type: 'addProject', path })
      const [project] = (await multiterm.workspace.get()).projects
      await tests.run({ type: 'createTab', projectId: project.id, kind: 'claude' })
      return (await multiterm.workspace.get()).tabs.find(({ kind }) => kind === 'claude')!.id
    }, shop)
    // 진짜 창 대신 물은 내용을 적고 정해 둔 답을 한다
    await app.evaluate(({ dialog }) => {
      const asked: Asked['__asked'] = []
      Object.assign(globalThis, { __asked: asked })
      dialog.showMessageBox = (async (options: Asked['__asked'][number]) => ({ response: asked.push(options) - 1, checkboxChecked: false })) as never
    })
    const report = () =>
      page.evaluate((id) => (window as unknown as TestWindow).multiterm.tabs.reportState({ tabId: id, isRunning: true, activity: 'busy', isAwaitingApproval: false, userTurn: null }), tabId)

    await report()
    await chooseQuit(app)
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as Asked).__asked.map(({ message, buttons }) => [message, ...buttons]))).toEqual([['AI 1개가 일하고 있어요', '취소', '그래도 끄기']])
    await expect(page.locator('body')).toBeVisible()

    await report()
    await chooseQuit(app)
    await closed
  } finally {
    await app.close().catch(() => {})
    rmSync(root, { recursive: true, force: true })
  }
})
