// 실제 앱의 보통 터미널에서 AI를 직접 켜고 끄면 앱이 알아보는지 확인한다.
// 진짜 AI 대신 가짜 명령을 쓴다: claude는 번호 파일만 적는 작은 프로그램, codex.exe는 명령 창(cmd.exe)의 복사본. (구독 사용량을 쓰지 않음)
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { IS_WINDOWS } from './host'

const SESSION_ID = '7b0c2f7e-5a4e-4c56-9f0a-0a1b2c3d4e5f'
/** 앱은 Enter 4초 뒤와 21초 뒤에 확인한다. 컴퓨터가 바빠 첫 확인 때 프로그램 목록을 못 읽었거나 AI가 아직 꺼지는 중이면, 두 번째 확인이 바로잡는다 */
const DETECT_TIMEOUT = 35_000
test.setTimeout(150_000)

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'multiterm-e2e-detect-')))
const [userDataDir, projectDir, home, binDir] = ['data', 'project', 'home', 'bin'].map((name) => join(root, name))
const workspaceFile = join(userDataDir, 'workspace.json')
const FAKE_CLAUDE = `
const { mkdirSync, rmSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const folder = join(process.env.FAKE_HOME, '.claude', 'sessions')
mkdirSync(folder, { recursive: true })
const file = join(folder, process.pid + '.json')
writeFileSync(file, JSON.stringify({ pid: process.pid, sessionId: '${SESSION_ID}', cwd: process.cwd(), kind: 'interactive' }))
console.log('FAKE-CLAUDE [' + process.argv.slice(2).join(' ') + ']')
process.stdin.on('data', (text) => {
  if (!String(text).includes('/exit')) return
  rmSync(file)
  process.exit(0)
})
`

let app: ElectronApplication
let page: Page

async function launch(): Promise<void> {
  const { PATH, Path, ...env } = process.env
  app = await electron.launch({
    args: [join(__dirname, '../../out/main/index.js')],
    env: {
      ...env,
      PATH: `${binDir}${delimiter}${PATH ?? Path ?? ''}`,
      USERPROFILE: home,
      // 맥: 사용자의 셸 설정이 PATH를 바꿔 진짜 AI를 켜지 않게 홈을 바꾼다
      ...(IS_WINDOWS ? {} : { HOME: home }),
      FAKE_HOME: home,
      MULTITERM_E2E: '1',
      MULTITERM_USER_DATA: userDataDir,
      CODEX_HOME: join(home, '.codex')
    } as Record<string, string>
  })
  page = await app.firstWindow()
}

test.beforeAll(async () => {
  const transcripts = join(home, '.claude', 'projects', 'project')
  for (const folder of [userDataDir, projectDir, transcripts, binDir]) mkdirSync(folder, { recursive: true })
  writeFileSync(join(binDir, 'fake-claude.js'), FAKE_CLAUDE)
  if (IS_WINDOWS) {
    writeFileSync(join(binDir, 'claude.cmd'), `@echo off\r\n"${process.execPath}" "%~dp0fake-claude.js" %*\r\n`)
    copyFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'), join(binDir, 'codex.exe'))
  } else {
    // codex는 실행 파일 이름으로 알아보므로 셸 스크립트가 아니라 실행 파일(Node)의 복사본을 쓴다. 시스템의 것은 옮기면 돌지 않는다
    writeFileSync(join(binDir, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${join(binDir, 'fake-claude.js')}" "$@"\n`, { mode: 0o755 })
    copyFileSync(process.execPath, join(binDir, 'codex'))
    chmodSync(join(binDir, 'codex'), 0o755)
    // 로그인 셸은 PATH의 순서를 바꾼다: 설치된 진짜 AI보다 가짜가 먼저 잡히게
    writeFileSync(join(home, '.zshrc'), `export PATH="${binDir}:$PATH"\n`)
  }
  const answer = { type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'text', text: '안녕하세요' }], usage: { input_tokens: 185_000, output_tokens: 10 } } }
  writeFileSync(join(transcripts, `${SESSION_ID}.jsonl`), `${JSON.stringify(answer)}\n`)
  writeFileSync(
    workspaceFile,
    JSON.stringify({
      version: 1,
      projects: [{ id: 'project-1', name: 'project', path: projectDir }],
      tabs: [{ id: 'tab-1', projectId: 'project-1', kind: 'shell', title: '터미널 1' }],
      activeProjectId: 'project-1',
      activeTabIds: { 'project-1': 'tab-1' }
    })
  )
  await launch()
})

test.afterAll(async () => {
  await app?.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
})

const savedTab = (): Record<string, unknown> => (JSON.parse(readFileSync(workspaceFile, 'utf8')) as { tabs: Record<string, unknown>[] }).tabs[0]
const row = (): Locator => page.getByRole('complementary', { name: '프로젝트 목록' }).getByRole('listitem').filter({ hasText: /^터미널 1/ })
/** 화면 글자 (좁아서 나뉜 줄은 이어 붙인다) */
const screenText = (): Promise<string> =>
  page.evaluate(() => {
    const hooks = (window as unknown as { __multitermTest?: { readAllScreens(): string[] } }).__multitermTest
    return hooks?.readAllScreens().join('').replaceAll('\n', '') ?? '' // 앱이 뜨는 중이면 아직 없다
  })

async function typeLine(text: string): Promise<void> {
  await page.locator('.xterm').first().click()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}

test('직접 켠 Claude를 알아보고 context를 보여 주며, 끄면 보통 터미널로 되돌린다', async () => {
  await expect.poll(screenText, { timeout: 20_000 }).toMatch(IS_WINDOWS ? /PS .*>/ : /\S/)
  await typeLine('claude')
  await expect.poll(screenText, { timeout: DETECT_TIMEOUT }).toContain('FAKE-CLAUDE []')
  await expect.poll(savedTab, { timeout: DETECT_TIMEOUT }).toMatchObject({ kind: 'claude', isDetected: true, agentSessionId: SESSION_ID })
  await expect(row()).toHaveAttribute('title', /context 약 \d+% 참/, { timeout: DETECT_TIMEOUT })

  await typeLine('/exit')
  await expect.poll(savedTab, { timeout: DETECT_TIMEOUT }).toEqual({ id: 'tab-1', projectId: 'project-1', kind: 'shell', title: '터미널 1' })
})

test('직접 켠 Codex도 알아본다', async () => {
  await typeLine('codex')
  await expect.poll(savedTab, { timeout: DETECT_TIMEOUT }).toMatchObject({ kind: 'codex', isDetected: true })
  if (IS_WINDOWS) await typeLine('exit')
  else await page.keyboard.press('Control+KeyD')
  await expect.poll(savedTab, { timeout: DETECT_TIMEOUT }).toMatchObject({ kind: 'shell' })
})

test('AI가 도는 채로 앱을 닫았다 열면 하던 대화를 이어 간다', async () => {
  await typeLine('claude')
  await expect.poll(savedTab, { timeout: DETECT_TIMEOUT }).toMatchObject({ kind: 'claude', agentSessionId: SESSION_ID })
  await app.close()
  await launch()
  await expect.poll(screenText, { timeout: 20_000 }).toContain(`FAKE-CLAUDE [--resume ${SESSION_ID}]`)
})
