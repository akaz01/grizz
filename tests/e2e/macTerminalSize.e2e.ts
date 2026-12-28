// 맥(zsh): 격자를 켠 채 뒤에서 일꾼을 켜도, 셸이 아는 창 크기와 실제 화면 크기가 같은지 본다. (다르면 AI의 글과 입력칸이 줄마다 꺾여 깨진다)
// 일꾼은 실제 AI 대신 빈 zsh로 띄운다. 먼저 띄운 일꾼은 맞고 뒤의 일꾼만 어긋날 수 있어 셋을 켠다. (Windows는 terminalSize.e2e.ts)
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appKey } from './host'

interface TestWindow {
  __multitermTest: { run(command: unknown): Promise<boolean> }
  multiterm: { pty: { write(id: string, data: string): void } }
}

const WORKERS = ['T1', 'T2', 'T3']
// 지휘자가 pty-1이고, 일꾼은 켜진 차례대로 이어진다
const WORKER_PTYS = ['pty-2', 'pty-3', 'pty-4']
const LONG_LINE = 400

const userDataDir = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-e2e-size-data-')))
const projectDir = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-e2e-size-project-')))

let app: ElectronApplication
let page: Page

const countShells = (): Promise<number> => app.evaluate(() => (globalThis as unknown as { __multitermPtyCount(): number }).__multitermPtyCount())

async function run(command: string): Promise<void> {
  const input = page.getByLabel('터미널에 보낼 글')
  await expect(input).toBeEnabled({ timeout: 20_000 })
  await input.fill(command)
  await input.press('Enter')
}

/** 셸이 아는 크기(stty)와, 긴 줄이 실제로 꺾인 칸 수·화면의 줄 수 */
async function sizesOf(ptyId: string): Promise<{ shell: string; screen: string }> {
  await page.evaluate(
    ([id, length]) =>
      (window as unknown as TestWindow).multiterm.pty.write(id as string, `clear; echo "<${id}:$(stty size)>"; printf 'x%.0s' {1..${length}}; echo\r`),
    [ptyId, LONG_LINE] as const
  )
  const read = (): Promise<{ shell: string; screen: string } | null> =>
    page.evaluate((id) => {
      for (const screen of document.querySelectorAll('.xterm-rows')) {
        const lines = [...screen.children].map((line) => (line.textContent ?? '').trimEnd())
        const size = lines.join('\n').match(new RegExp(`<${id}:(\\d+) (\\d+)>`))
        const wrapped = lines.find((line) => /^x{10,}$/.test(line))
        if (size && wrapped) return { shell: `${size[2]}x${size[1]}`, screen: `${wrapped.length}x${lines.length}` }
      }
      return null
    }, ptyId)
  await expect.poll(read, { timeout: 15_000 }).not.toBeNull()
  return (await read())!
}

test.skip(process.platform !== 'darwin', '맥 전용')

test.beforeAll(async () => {
  const git = (...args: string[]): void => void execFileSync('git', args, { cwd: projectDir })
  git('init', '-q')
  git('config', 'user.name', 'tester')
  git('config', 'user.email', 'tester@example.com')
  writeFileSync(join(projectDir, 'app.txt'), 'hello\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'first')
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    // 꺾인 줄을 글자로 읽으려고 그래픽 가속 없이 그린다
    env: { ...process.env, MULTITERM_E2E: '1', MULTITERM_RENDERER: 'dom', MULTITERM_E2E_FAKE_AGENTS: '1', MULTITERM_USER_DATA: userDataDir }
  })
  page = await app.firstWindow()
  await expect(page.getByRole('heading', { name: 'Grizz에 오신 걸 환영해요' })).toBeVisible()
  await page.evaluate((path) => (window as unknown as TestWindow).__multitermTest.run({ type: 'addProject', path }), projectDir)
})

test.afterAll(async () => {
  await app?.close()
  rmSync(userDataDir, { recursive: true, force: true })
  rmSync(projectDir, { recursive: true, force: true })
})

test('격자를 켠 채 일꾼 셋을 띄우면, 칸마다 셸의 크기와 화면의 크기가 같다', async () => {
  await page.getByRole('button', { name: /^Orchestrator 열기/ }).click()
  await page.getByRole('complementary', { name: 'Orchestrator' }).getByRole('button', { name: '터미널로 보기' }).click()
  await expect.poll(countShells, { timeout: 15_000 }).toBe(1)
  await page.keyboard.press(appKey('Control+Shift+KeyG'))

  const runs = join(projectDir, '.multiterm/runs')
  const folder = `.multiterm/runs/${readdirSync(runs).find((name) => name.startsWith('r-'))}`
  for (const id of WORKERS) writeFileSync(join(projectDir, folder, `${id}.md`), `# ${id}`)
  const add = WORKERS.map((id) => `mterm task-add --id ${id} --title ${id} --brief-file ${folder}/${id}.md --files src/${id} --kind research`)
  const start = WORKERS.map((id) => `mterm worker-start --task ${id}`)
  await run([...add, ...start].join('; '))
  await page.getByRole('alertdialog', { name: '일꾼 띄우기 허용' }).getByRole('button', { name: '허용' }).click({ timeout: 20_000 })
  await expect.poll(countShells, { timeout: 20_000 }).toBe(1 + WORKERS.length)
  await expect(page.locator('.xterm-rows')).toHaveCount(1 + WORKERS.length)

  for (const id of WORKER_PTYS) {
    const { shell, screen } = await sizesOf(id)
    expect(shell, `${id}: 셸 ${shell}, 화면 ${screen}`).toBe(screen)
  }
})
