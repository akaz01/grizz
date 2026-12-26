// 맥(zsh)에서 지휘 흐름을 실제 앱으로 확인한다: Orchestrator → 일꾼 → 보고 → 격리 작업 합치기 → 보조 터미널 → mterm exec → 끝내기
// 지휘자·일꾼 탭은 실제 AI 대신 빈 zsh로 띄운다. (구독 사용량을 쓰지 않음. Windows는 orchestrator.e2e.ts)
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface TestHooks {
  __multitermTest: { readAllScreens(): string[]; run(command: unknown): Promise<boolean> }
}

const userDataDir = realpathSync(mkdtempSync(join(tmpdir(), 'grizz e2e mac data-')))
const projectDir = realpathSync(mkdtempSync(join(tmpdir(), 'grizz e2e 가게-')))

let app: ElectronApplication
let page: Page

const screenText = (): Promise<string> => page.evaluate(() => (window as unknown as TestHooks).__multitermTest.readAllScreens().join('\n'))
const countShells = (): Promise<number> => app.evaluate(() => (globalThis as unknown as { __multitermPtyCount(): number }).__multitermPtyCount())
const tab = (title: string) => page.getByRole('tab').filter({ hasText: title })
const runFolder = (): string => join('.multiterm/runs', readdirSync(join(projectDir, '.multiterm/runs')).find((name) => name.startsWith('r-')) ?? '')
const writeRunFile = (name: string, text: string): string => {
  writeFileSync(join(projectDir, runFolder(), name), text)
  return `${runFolder()}/${name}`
}

/** 명령을 치고, 답(JSON)에서 고른 글이 표시와 함께 나올 때까지 기다린다 */
let count = 0
async function say(command: string, pick = '"ok":[a-z]*'): Promise<(expected: string) => Promise<void>> {
  const mark = `M${++count}`
  const input = page.getByLabel('터미널에 보낼 글')
  await expect(input).toBeEnabled({ timeout: 20_000 })
  await input.fill(`${command} | grep -oE '${pick}' | head -1 | sed 's/^/${mark}=/'`)
  await input.press('Enter')
  return (expected) => expect.poll(screenText, { timeout: 25_000 }).toContain(`${mark}=${expected}`)
}
const ask = (name: string) => page.getByRole('alertdialog', { name })

test.describe.configure({ mode: 'serial' })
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

test('Orchestrator를 터미널로 열면 지휘자 권한의 mterm이 된다', async () => {
  await page.getByRole('button', { name: /^Orchestrator 열기/ }).click()
  await page.getByRole('button', { name: '프로젝트 목록 접기' }).click()
  await page.getByRole('complementary', { name: 'Orchestrator' }).getByRole('button', { name: '터미널로 보기' }).click()
  await expect(tab('Orchestrator')).toHaveAttribute('aria-selected', 'true')
  await (await say('mterm ping', '"role":"[a-z]*"'))('"role":"orchestrator"')
})

test('일꾼을 허락받아 띄우고, 일꾼의 보고를 받는다', async () => {
  const brief = writeRunFile('T1.md', '# T1 로그인 화면')
  await (await say(`mterm task-add --id T1 --title 로그인화면 --brief-file ${brief} --files src/login --kind research`))('"ok":true')
  const started = await say('mterm worker-start --task T1')
  await expect(ask('일꾼 띄우기 허용')).toContainText('T1 로그인화면 · Claude Haiku', { timeout: 15_000 })
  await ask('일꾼 띄우기 허용').getByRole('button', { name: '허용' }).click()
  await started('"ok":true')
  await expect.poll(countShells, { timeout: 15_000 }).toBe(2)
  await page.getByRole('button', { name: /^Workers \d+\/\d+/ }).click()
  await page.getByRole('dialog', { name: 'Workers 목록' }).getByRole('listitem').filter({ hasText: 'T1' }).getByRole('button', { name: '보기' }).click()
  await (await say('mterm worker-start --task T1'))('"ok":false')
  await (await say('mterm done --summary 완성 --report "one // two"'))('"ok":true')
  await tab('Orchestrator').click()
  await (await say('mterm wait --timeout 5', '"type":"task_done"'))('"type":"task_done"')
})

test('격리 작업은 별도 폴더에서 하고, 합치면 원래 폴더에 들어온다', async () => {
  const brief = writeRunFile('T3.md', '# T3')
  await (await say(`mterm task-add --id T3 --title 격리 --brief-file ${brief} --files app.txt --isolate`))('"ok":true')
  await (await say('mterm worker-start --task T3'))('"ok":true')
  await page.getByRole('button', { name: /^Workers \d+\/\d+/ }).click()
  await page.getByRole('dialog', { name: 'Workers 목록' }).getByRole('listitem').filter({ hasText: 'T3' }).getByRole('button', { name: '보기' }).click()
  await (await say('pwd', 'worktrees'))('worktrees')
  await (await say('printf "from T3" > app.txt; mterm done --summary 고침'))('"ok":true')
  expect(readFileSync(join(projectDir, 'app.txt'), 'utf8')).toBe('hello\n')
  await tab('Orchestrator').click()
  await (await say('mterm merge --task T3'))('"ok":true')
  expect(readFileSync(join(projectDir, 'app.txt'), 'utf8')).toBe('from T3')
})

test('보조 터미널은 [실행]을 눌러야 돌고, 지휘 통로는 쓰지 못한다', async () => {
  const file = writeRunFile('dev.cmd.txt', 'echo "HELPER-[$MULTITERM_TOKEN]"; sleep 30')
  const opened = await say(`mterm term-open --name dev --cmd-file ${file}`)
  await expect(ask('명령 실행 확인')).toContainText('zsh', { timeout: 15_000 })
  expect(await screenText()).not.toContain('HELPER-[]')
  await ask('명령 실행 확인').getByRole('button', { name: '실행' }).click()
  await opened('"ok":true')
  await expect.poll(screenText, { timeout: 15_000 }).toContain('HELPER-[]')
  await (await say('mterm term-close --term X1'))('"ok":true')
})

test('mterm exec: [실행]하면 결과가 오고, [거절]하면 돌지 않는다', async () => {
  const good = writeRunFile('c1.cmd.txt', 'echo 실행-OK; exit 3')
  const done = await say(`mterm exec --cmd-file ${good} --timeout 60`, '"exitCode":[0-9]*')
  await expect(ask('명령 실행 확인')).toContainText('echo 실행-OK', { timeout: 15_000 })
  await ask('명령 실행 확인').getByRole('button', { name: '실행' }).click()
  await done('"exitCode":3')
  const bad = writeRunFile('c2.cmd.txt', 'touch declined-marker.txt')
  const declined = await say(`mterm exec --cmd-file ${bad}`)
  await ask('명령 실행 확인').getByRole('button', { name: '거절' }).click()
  await declined('"ok":false')
  expect(existsSync(join(projectDir, 'declined-marker.txt'))).toBe(false)
})

test('Codex 지휘자용 hook 실행 파일을 만들고, 그 파일은 다른 셸 명령을 막는다', async () => {
  const launcher = join(userDataDir, 'bin', 'grizz-codex-hook')
  await expect.poll(() => existsSync(launcher), { timeout: 15_000 }).toBe(true)
  const judge = (command: string, cwd = projectDir): string =>
    spawnSync(launcher, [], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd }),
      encoding: 'utf8',
      env: { ...process.env, GRIZZ_CODEX_ROOT: projectDir, RIPGREP_CONFIG_PATH: '' }
    }).stdout
  expect(judge('rm x')).toContain('mterm exec')
  expect([judge('mterm status'), judge('pwd'), judge(`cat "${projectDir}/app.txt"`)]).toEqual(['', '', ''])
  for (const [command, cwd] of [['rm x'], ['cat app.txt'], ['pwd', '/']]) expect(judge(command, cwd)).toContain('"permissionDecision":"deny"')
})

test('지휘를 끝내면 일꾼 탭이 모두 닫힌다', async () => {
  await (await say('mterm finish'))('"ok":true')
  await expect.poll(countShells, { timeout: 15_000 }).toBe(1)
})
