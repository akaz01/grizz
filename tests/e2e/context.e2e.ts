// 실제 앱에서 목록·탭의 context 고리를 확인한다. Codex 대신 가짜 명령과 가짜 기록을 쓴다. (구독 사용량을 쓰지 않음)
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'multiterm-e2e-context-'))
const [userDataDir, projectDir, codexHome, binDir] = ['data', 'project', 'codex', 'bin'].map((name) => join(root, name))
const now = new Date()
const two = (value: number): string => String(value).padStart(2, '0')
const sessionId = `${now.getTime().toString(16).padStart(12, '0').replace(/^(.{8})(.{4})$/, '$1-$2')}-7af1-867c-792a2362908f`
const sessionFolder = join(codexHome, 'sessions', String(now.getFullYear()), two(now.getMonth() + 1), two(now.getDate()))
const sessionFile = join(sessionFolder, `rollout-2026-12-22T01-00-00-${sessionId}.jsonl`)
const usedLine = (tokens: number): string =>
  `${JSON.stringify({ payload: { type: 'token_count', info: { last_token_usage: { total_tokens: tokens }, model_context_window: 200_000 } } })}\n`

let app: ElectronApplication
let page: Page

test.beforeAll(async () => {
  for (const folder of [userDataDir, projectDir, sessionFolder, binDir]) mkdirSync(folder, { recursive: true })
  writeFileSync(join(binDir, 'codex.cmd'), '@echo off\r\necho FAKE-CODEX %*\r\npause >nul\r\n')
  writeFileSync(sessionFile, usedLine(50_000))
  const tab = { id: 'tab-codex', projectId: 'project-1', kind: 'codex', title: 'Codex 1', agentSessionId: sessionId }
  const plain = { id: 'tab-shell', projectId: 'project-1', kind: 'shell', title: '터미널 1' }
  writeFileSync(
    join(userDataDir, 'workspace.json'),
    JSON.stringify({ version: 1, projects: [{ id: 'project-1', name: 'project', path: projectDir }], tabs: [tab, plain], activeProjectId: 'project-1', activeTabIds: { 'project-1': 'tab-codex' } })
  )
  const { PATH, Path, ...env } = process.env
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: { ...env, PATH: `${binDir}${delimiter}${PATH ?? Path ?? ''}`, MULTITERM_E2E: '1', MULTITERM_USER_DATA: userDataDir, CODEX_HOME: codexHome } as Record<string, string>
  })
  page = await app.firstWindow()
})

test.afterAll(async () => {
  await app?.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
})

test('context가 많이 찼을 때만 그 터미널의 점에 고리를 두른다', async () => {
  const list = page.getByRole('complementary', { name: '프로젝트 목록' })
  const codexTab = list.getByRole('listitem').filter({ hasText: /^Codex 1/ })
  const ring = codexTab.getByRole('img', { name: /^context / })
  // 아직 넉넉하면 양은 마우스를 올렸을 때만 알려 준다
  await expect(codexTab).toHaveAttribute('title', /context 25% 참 \(5만 \/ 20만 토큰\)/, { timeout: 20_000 })
  await expect(ring).toHaveCount(0)

  appendFileSync(sessionFile, usedLine(185_000))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(ring).toHaveClass(/ctx-ring--danger/)
  await expect(ring).toHaveAttribute('title', /^context 93% 참/)
  // 고리는 점의 자리만 쓴다 (줄이 높아지지 않게). AI가 아닌 터미널에는 고리가 없다
  expect((await codexTab.boundingBox())?.height).toBe(32)
  await expect(page.locator('.ctx-ring')).toHaveCount(1)
  // 목록을 접으면 위쪽 탭이 이어받는다
  await page.getByRole('button', { name: '프로젝트 목록 접기' }).click()
  await expect(page.getByRole('tab').filter({ hasText: 'Codex 1' }).locator('.ctx-ring--danger')).toBeVisible({ timeout: 10_000 })
})
