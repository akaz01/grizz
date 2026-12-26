// 실제 앱에서 왼쪽 [파일] 목록과 가운데 파일 보기, Orchestrator 자동 수락 단추를 확인한다.
import { appKey } from './host'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'multiterm-e2e-files-'))
const [userDataDir, shopDir] = ['data', 'shop'].map((name) => join(root, name))
/** 그림을 남길 폴더 (손으로 볼 때만) */
const SHOTS = process.env.GRIZZ_SHOTS

let app: ElectronApplication
let page: Page

interface TestHooks {
  __multitermTest: { run(command: object): Promise<boolean> }
}

const shot = async (name: string): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}
const files = () => page.getByRole('region', { name: 'shop의 파일' })
const row = (name: string) => files().getByRole('button', { name: new RegExp(`^${name}`) })
const viewer = () => page.locator('.fileview')

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  mkdirSync(join(shopDir, 'src', 'ui'), { recursive: true })
  mkdirSync(join(shopDir, 'node_modules'))
  mkdirSync(userDataDir)
  const lines = Array.from({ length: 40 }, (_, index) => `const line${index + 1} = ${index + 1}`)
  writeFileSync(join(shopDir, 'src', 'cart.ts'), `${lines.join('\n')}\n`)
  writeFileSync(join(shopDir, 'src', 'ui', 'Header.tsx'), 'export {}\n')
  writeFileSync(join(shopDir, 'README.md'), '# shop\n')
  const git = (...args: string[]): Buffer => execFileSync('git', args, { cwd: shopDir, windowsHide: true })
  git('init', '-q')
  git('config', 'core.autocrlf', 'false')
  git('add', '-A')
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'first')
  writeFileSync(join(shopDir, 'src', 'cart.ts'), `${lines.with(19, 'const line20 = 2000').join('\n')}\n`)
  writeFileSync(join(shopDir, 'src', 'coupon.ts'), 'export const coupon = 1\n')
  app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      MULTITERM_E2E: '1',
      MULTITERM_RENDERER: 'dom',
      MULTITERM_E2E_FAKE_CLAUDE: join(__dirname, 'fixtures', 'fakeClaude.mjs'),
      MULTITERM_USER_DATA: userDataDir
    }
  })
  page = await app.firstWindow()
  await expect(page.getByRole('heading', { name: 'Grizz에 오신 걸 환영해요' })).toBeVisible()
  await page.evaluate((path) => (window as unknown as TestHooks).__multitermTest.run({ type: 'addProject', path }), shopDir)
  await page.getByRole('button', { name: '새 터미널' }).click()
})

test.afterAll(async () => {
  await app?.close()
  rmSync(root, { recursive: true, force: true })
})

test('[파일]을 누르면 폴더와 파일이 보이고, 폴더는 펼칠 때 안쪽이 나온다', async () => {
  await page.getByRole('button', { name: '파일', exact: true }).click()
  await expect(row('src')).toBeVisible()
  await expect(row('README.md')).toBeVisible()
  await expect(row('node_modules')).toHaveCount(0)
  await expect(row('cart.ts')).toHaveCount(0)
  await row('src').click()
  await expect(row('cart.ts')).toContainText('수정')
  await expect(row('coupon.ts')).toContainText('새 파일')
  await expect(row('src')).toHaveAttribute('aria-expanded', 'true')
})

test('파일을 누르면 가운데에 파일 전체가 바뀐 줄 표시와 함께 열리고, Esc로 터미널에 돌아온다 (전문가형이 아니어도)', async () => {
  await row('cart.ts').click()
  await expect(viewer()).toBeVisible()
  await expect(viewer().locator('.fileview__row--del')).toHaveText(/const line20 = 20$/)
  await expect(viewer().locator('.fileview__row--add')).toHaveText(/const line20 = 2000$/)
  await expect(viewer().locator('.fileview__row')).toHaveCount(41)
  await expect(row('cart.ts')).toHaveAttribute('aria-current', 'true')
  await shot('files-dark')
  await page.keyboard.press('Escape')
  await expect(viewer()).toHaveCount(0)
})

test('화살표 키로 목록을 오가고 접고 편다', async () => {
  await row('src').focus()
  await page.keyboard.press('ArrowDown')
  await expect(row('ui')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(row('Header.tsx')).toBeVisible()
  await page.keyboard.press('ArrowLeft')
  await expect(row('Header.tsx')).toHaveCount(0)
})

test('창으로 돌아오면 그사이 생긴 파일이 보인다', async () => {
  writeFileSync(join(shopDir, 'later.txt'), '')
  await expect(row('later.txt')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(row('later.txt')).toBeVisible()
})

test('파일마다 종류를 알리는 아이콘이 있고, 이름이 길어도 확장자는 끝까지 보인다', async () => {
  const long = '2027 아주 긴 이름의 참가신청서 양식 (최종 수정본) 다시 고침.hwpx'
  const names = [long, '예산표.xlsx', '회의록.docx', '발표 자료.pptx', '운영 안내.pdf', '작업 정리.md', 'index.html', '포스터.png', '소개.mp4', '녹음.mp3', '설정.json', '제출본.zip', '글꼴.ttf']
  for (const name of names) writeFileSync(join(shopDir, name), '')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const longRow = files().getByRole('button', { name: `${long} 새 파일`, exact: true }) // 읽어 주는 이름은 나뉘지 않는다
  await expect(longRow.locator('.file-icon--hwp')).toBeVisible()
  await expect(row('예산표').locator('.file-icon--sheet')).toBeVisible()
  await expect(row('src').locator('.file-icon--folder.file-icon--open')).toBeVisible()
  await expect(row('ui').locator('.file-icon--folder:not(.file-icon--open)')).toBeVisible()
  const seen = await longRow.evaluate((button) => {
    const stem = button.querySelector('.filetree__stem')!
    const extension = button.querySelector('.filetree__extension')!
    const mark = button.querySelector('.filetree__mark')!
    return {
      isStemCut: stem.scrollWidth > stem.clientWidth,
      extension: extension.textContent,
      isExtensionWhole: extension.scrollWidth <= extension.clientWidth + 1 && extension.getBoundingClientRect().right <= mark.getBoundingClientRect().left,
      isInside: mark.getBoundingClientRect().right <= button.getBoundingClientRect().right
    }
  })
  expect(seen).toEqual({ isStemCut: true, extension: '.hwpx', isExtensionWhole: true, isInside: true })
  await shot('icons-dark')
  if (!SHOTS) return
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
  await shot('icons-light')
  await page.evaluate(() => delete document.documentElement.dataset.theme)
})

test('아주 깊은 폴더에서도 파일 이름과 확장자가 겹치지 않고 보인다', async () => {
  const folders = ['java', 'com', 'example', 'shop', 'service', 'impl', 'cart']
  mkdirSync(join(shopDir, 'src', 'ui', ...folders), { recursive: true })
  writeFileSync(join(shopDir, 'src', 'ui', ...folders, 'CartServiceImplementation.java'), '')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  for (const name of ['ui', ...folders]) await row(`${name}( |$)`).click()
  const deep = files().getByRole('button', { name: 'CartServiceImplementation.java 새 파일', exact: true })
  await expect(deep).toBeVisible()
  const seen = await deep.evaluate((button) => {
    const box = (selector: string): DOMRect => button.querySelector(selector)!.getBoundingClientRect()
    return { stem: box('.filetree__stem').width, isApart: box('.filetree__extension').right <= box('.filetree__mark').left, isInside: box('.filetree__mark').right <= button.getBoundingClientRect().right }
  })
  expect(seen.stem).toBeGreaterThan(30)
  expect([seen.isApart, seen.isInside]).toEqual([true, true])
  await shot('deep')
  await row('ui( |$)').click()
})

test('파일을 보다가 격자로 바꾸면 파일이 닫히고, F6은 가려진 터미널로 가지 않는다', async () => {
  await row('cart.ts').click()
  await expect(viewer()).toBeVisible()
  await page.locator('.input-bar__field').focus()
  await page.keyboard.press('F6')
  expect(await page.evaluate(() => document.activeElement?.closest('.fileview') !== null)).toBe(true)
  await page.keyboard.press(appKey('Control+Shift+KeyG'))
  await expect(viewer()).toHaveCount(0)
  await page.keyboard.press(appKey('Control+Shift+KeyG'))
})

test('Ctrl+Shift+E로 터미널 목록과 오가고, 목록을 접어 두었으면 펴서 보여 준다', async () => {
  await page.keyboard.press(appKey('Control+Shift+KeyE'))
  await expect(files()).toHaveCount(0)
  await expect(page.locator('.session').filter({ hasText: '터미널 1' })).toBeVisible()
  await page.getByRole('button', { name: '프로젝트 목록 접기' }).click()
  await page.keyboard.press(appKey('Control+Shift+KeyE'))
  await expect(row('src')).toBeVisible()
  await expect(row('cart.ts')).toBeVisible() // 펼쳐 둔 폴더는 그대로
  await page.keyboard.press(appKey('Control+Shift+KeyE'))
})

test('자동 수락: 처음은 매번 묻고, 고르면 바로 수락하며, 저장된다', async () => {
  await page.getByRole('button', { name: /^Orchestrator 열기/ }).click()
  const input = page.getByLabel('Orchestrator에게 보낼 글')
  await expect(input).toBeEnabled({ timeout: 20_000 })
  const chip = page.getByRole('button', { name: /^허락:/ })
  await expect(chip).toHaveAccessibleName('허락: 매번 묻기')
  await input.fill('허락 시험')
  await input.press('Enter')
  await expect(page.locator('.chat-perm').getByRole('button', { name: '허락', exact: true })).toBeVisible({ timeout: 20_000 })
  await page.locator('.chat-perm').getByRole('button', { name: '허락', exact: true }).click()
  await expect(page.locator('.chat-perm--done')).toHaveCount(1)

  // 답한 카드: 결과는 한 줄이고, 긴 경로도 잘리지 않고 끝까지 보인다
  await input.fill('허락 시험 긴 경로')
  await input.press('Enter')
  await page.locator('.chat-perm').getByRole('button', { name: '이 대화에서는 계속 허락' }).click({ timeout: 20_000 })
  const answered = page.locator('.chat-perm--done').last()
  await expect(answered).toContainText('settings-notes.txt')
  const lines = await answered.evaluate((card) => {
    const result = card.querySelector('.chat-perm__result')!
    const what = card.querySelector('.chat-perm__what')!
    return { resultLines: result.getClientRects()[0].height / parseFloat(getComputedStyle(result).lineHeight), isCut: what.scrollWidth > what.clientWidth + 1 || card.scrollWidth > card.clientWidth }
  })
  expect(lines.resultLines).toBeLessThan(1.5)
  expect(lines.isCut).toBe(false)
  const toolLine = page.locator('.chat-tool__summary').last()
  await expect(toolLine).toContainText('settings-notes.txt')
  expect(await toolLine.evaluate((line) => line.scrollWidth <= line.clientWidth + 1 && line.getBoundingClientRect().right <= line.closest('.orch')!.getBoundingClientRect().right)).toBe(true)
  await shot('perm-long')

  await chip.click()
  await shot('accept-menu')
  // 창이 넓든 좁든 목록이 창 안에 있고, 단추끼리 겹치지 않는다
  for (const width of [1650, 1200]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size, 850), width)
    await expect.poll(async () => Math.abs((await page.evaluate(() => window.outerWidth)) - width)).toBeLessThan(20)
    const menu = await page.getByRole('menu', { name: '허락 방식 고르기' }).boundingBox()
    expect(menu!.x + menu!.width).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth))
    const edges = await page.locator('.composer__bar').evaluate((bar) =>
      ['.modelpick__change', '.acceptpick__button', '.saved__opener', '.composer__send'].map((selector) => {
        const { left, right } = bar.querySelector(selector)!.getBoundingClientRect()
        return [left, right]
      })
    )
    for (let index = 1; index < edges.length; index++) expect(edges[index][0]).toBeGreaterThanOrEqual(edges[index - 1][1])
  }
  // 가장 긴 이름(영어, 다시 켜야 적용)이 들어가도 겹치지 않고 이름만 줄어든다
  const overlap = await page.locator('.composer__bar').evaluate((bar) => {
    const name = bar.querySelector('.acceptpick__name')!
    const before = name.textContent
    name.textContent = 'Accept everything · applies after restart'
    const [model, accept, saved] = ['.modelpick__change', '.acceptpick__button', '.saved__opener'].map((selector) => bar.querySelector(selector)!.getBoundingClientRect())
    name.textContent = before
    return { isApart: model.right <= accept.left && accept.right <= saved.left, isInside: bar.scrollWidth <= bar.clientWidth }
  })
  expect(overlap).toEqual({ isApart: true, isInside: true })
  await page.getByRole('menuitemradio', { name: /^자동 수락/ }).click()
  await expect(chip).toHaveAccessibleName('허락: 자동 수락')
  await input.fill('허락 시험')
  await input.press('Enter')
  await expect(page.locator('.chat-tool__accepted')).toHaveCount(1, { timeout: 20_000 })
  await expect(page.locator('.chat-perm')).toHaveCount(2) // 새 카드는 뜨지 않는다
  await shot('accept-auto')
  // 저장은 조금 모아서 한다
  const savedMode = (): string | undefined => {
    const saved = JSON.parse(readFileSync(join(userDataDir, 'workspace.json'), 'utf8')) as { tabs: { role?: string; autoAccept?: string }[] }
    return saved.tabs.find((tab) => tab.role === 'orchestrator')?.autoAccept
  }
  await expect.poll(savedMode).toBe('auto')
})

test('자동 수락: 대화 중에 바뀐 스크립트를 실행할 때만 까닭과 함께 묻고, "이 대화 동안 허용"하면 다시 고쳐도 묻지 않는다', async () => {
  const input = page.getByLabel('Orchestrator에게 보낼 글')
  const say = async (text: string): Promise<void> => {
    await expect(input).toBeEnabled()
    await input.fill(text)
    await input.press('Enter')
  }
  const cards = page.locator('.chat-perm:not(.chat-perm--done)')
  const accepted = page.locator('.chat-tool__accepted')
  const before = await accepted.count()
  const gen = join(shopDir, 'src', 'gen.js')

  await say('명령 시험: git status')
  await expect(accepted).toHaveCount(before + 1, { timeout: 20_000 })
  writeFileSync(gen, 'console.log("GEN-1")')
  await say('명령 시험: node src/gen.js')
  await expect(cards).toHaveCount(1, { timeout: 20_000 })
  await expect(cards).toContainText('대화를 시작한 뒤 새로 생긴 스크립트예요: src/gen.js')
  await shot('script-card')
  await cards.getByRole('button', { name: '이번만' }).click()
  await expect(cards).toHaveCount(0)

  // 확인 막대(mterm exec)에서도 똑같이 묻고, 거기서 허용한 것은 대화창에도 통한다
  await say('실행 시험: node src/gen.js')
  const bar = page.getByRole('alertdialog', { name: '명령 실행 확인' })
  await expect(bar).toContainText('새로 생긴 스크립트예요: src/gen.js', { timeout: 20_000 })
  await shot('script-bar')
  // 창이 넓든 좁든 단추는 내용 아래 한 줄에 있고, 명령은 잘리지 않는다
  for (const width of [820, 1650]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size, 850), width)
    await expect.poll(async () => Math.abs((await page.evaluate(() => window.outerWidth)) - width)).toBeLessThan(20)
    const layout = await bar.evaluate((card) => {
      const bottom = card.querySelector('.askcard__body')!.getBoundingClientRect().bottom
      const tops = [...card.querySelectorAll('button')].map((button) => button.getBoundingClientRect().top)
      const code = card.querySelector('.askcard__code')!
      const rights = [...card.querySelectorAll('button')].map((button) => button.getBoundingClientRect().right)
      const edge = card.querySelector('.askcard__body')!.getBoundingClientRect().right
      return { isAtRight: Math.abs(edge - rights[rights.length - 1]) < 2, isBelow: tops.every((top) => top >= bottom), rows: new Set(tops.map(Math.round)).size, isCut: code.scrollWidth > code.clientWidth || card.scrollWidth > card.clientWidth }
    })
    await shot(`script-bar-${width}`)
    expect(layout).toEqual({ isAtRight: true, isBelow: true, rows: 1, isCut: false })
  }
  // 창이 가장 낮고 명령이 아주 길어도 까닭·폴더·셸과 단추가 함께 보인다
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 500))
  await expect.poll(() => page.evaluate(() => window.outerHeight)).toBeLessThan(520)
  const isAllShown = await bar.evaluate((card) => {
    const code = card.querySelector('.askcard__code')!
    const before = code.textContent
    code.textContent = 'node src/gen.js '.repeat(62)
    const body = card.querySelector('.askcard__body')!
    const isShown = body.scrollHeight <= body.clientHeight + 1 && card.getBoundingClientRect().top >= 0 && code.scrollHeight > 0
    code.textContent = before
    return isShown
  })
  expect(isAllShown).toBe(true)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1650, 850))
  await bar.getByRole('button', { name: '이 대화 동안 허용' }).click()
  await expect(page.locator('.chat__bubble--ai').last()).toContainText('결과:GEN-1', { timeout: 20_000 })
  writeFileSync(gen, 'console.log("GEN-2")')
  const known = await accepted.count()
  await say('명령 시험: node src/gen.js')
  await expect(accepted).toHaveCount(known + 1, { timeout: 20_000 })
  await expect(cards).toHaveCount(0)
})
