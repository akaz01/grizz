// 실제 앱에서 파일 종류마다 가운데에 제대로 보이는지 확인한다: 마크다운·엑셀·csv·한글·웹 페이지·영상·볼 수 없는 파일
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'multiterm-e2e-preview-'))
const [userDataDir, docsDir] = ['data', 'docs'].map((name) => join(root, name))
const FIXTURES = join(__dirname, 'fixtures', 'preview')
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

let app: ElectronApplication
let page: Page

interface TestHooks {
  __multitermTest: { run(command: object): Promise<boolean> }
  hacked?: number
}

/** 시험용 엑셀 파일: 합친 제목, 숫자·날짜 형식, 시트 두 개 */
function workbook(): Uint8Array {
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
  const text = (value: string): string => `t="inlineStr"><is><t>${value}</t></is></c>`
  return zipSync({
    'xl/workbook.xml': strToU8(`<workbook ${ns}><sheets><sheet name="12월" sheetId="1" r:id="r1"/><sheet name="11월" sheetId="2" r:id="r2"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>'),
    'xl/styles.xml': strToU8(
      `<styleSheet ${ns}><numFmts><numFmt numFmtId="170" formatCode="&quot;₩&quot;#,##0"/></numFmts><fonts><font><sz val="11"/></font><font><b/><sz val="14"/></font></fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2EFDA"/></patternFill></fill></fills><borders><border/></borders><cellXfs><xf/><xf fontId="1" fillId="1"/><xf numFmtId="170"/><xf numFmtId="14"/></cellXfs></styleSheet>`
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      `<worksheet ${ns}><sheetData><row r="1"><c r="A1" s="1" ${text('판매 현황')}</row><row r="2"><c r="A2" ${text('이불')}<c r="B2" s="2"><f>1*576000</f><v>576000</v></c><c r="C2" s="3"><v>46379</v></c></row></sheetData><mergeCells><mergeCell ref="A1:C1"/></mergeCells></worksheet>`
    ),
    'xl/worksheets/sheet2.xml': strToU8(`<worksheet ${ns}><sheetData><row r="1"><c r="A1" ${text('지난달')}</row></sheetData></worksheet>`)
  })
}

/** 글자가 든 두 쪽짜리 pdf */
function pdf(): string {
  const stream = 'BT /F1 40 Tf 60 700 Td (Guide) Tj ET'
  const sheet = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 6 0 R >> >> >>'
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>', sheet, sheet, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  let text = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const at = text.length
    text += `${index + 1} 0 obj\n${object}\nendobj\n`
    return `${String(at).padStart(10, '0')} 00000 n \n`
  })
  return `${text}xref\n0 7\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${text.length}\n%%EOF`
}

const MARKDOWN = `# 작업표
**중요한 말**은 굵게.
| 화면 | 파일 |
|---|---|---|
| 장바구니 | Cart.tsx | 끝남 |
| 쿠폰 |

┌────┬──┐
│ 장바구니 화면 │ 가 │
└────┴──┘

![그림](a.png) [다른 글](other.md)
<img src="x" onerror="window.hacked = 1"><script>window.hacked = 2</script>
`
/** 그림 주소를 다른 길로 숨기고, 누르면 앱을 새로 불러오고, 주소 해석을 깨뜨리는 글 */
const EVIL = `<img src="a.png" srcset="//evil.test/s/x.png 1x"> <video poster="//evil.test/s/x.png"></video>
<table background="//evil.test/s/x.png"><tr><td>a</td></tr></table>
<picture><source srcset="//evil.test/s/y.png"><img src="a.png"></picture>
<img src="a.png" usemap="#m"><map name="m"><area shape="default" href=""></map>
<img src="\\\\["> <img src="\\\\evil.test\\s\\z.png"> ![x](//evil.test/s/w.png) [깨진 주소](%E0%A4%A)

끝까지 보여요
`
const BAD_SHEET = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="-1e308" max="1" width="9"/><col min="1" max="1e9" width="1e9"/></cols><sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="3000"><c r="DP3000"><v>1</v></c></row></sheetData><mergeCells>${'<mergeCell ref="A1:DP3000"/>'.repeat(5000)}</mergeCells></worksheet>`
const HTML = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="page.css"><h1>이불 모음전</h1><p id="s">꺼짐</p><a href="http://127.0.0.1:9/x">바깥</a>
<script>
const s = document.getElementById('s'); s.textContent = '켜짐'
try { parent.document.title = 'hacked' } catch { s.textContent += ' · 앱은 못 건드림' }
fetch('secret.txt').then((r) => s.append(r.ok ? ' · 샘' : ' · 막힘'), () => s.append(' · 막힘'))
</script>`

/** 열 번씩 여덟 겹으로 되풀이하는 작은 그림: 그대로 그리면 1억 조각이 된다 */
const BOMB = `<svg xmlns="http://www.w3.org/2000/svg" width="90" height="90"><defs><g id="g0"><circle r="1"/></g>${Array.from({ length: 8 }, (_, level) => `<g id="g${level + 1}">${`<use href="#g${level}"/>`.repeat(10)}</g>`).join('')}</defs><use href="#g8"/></svg>`

const open = async (name: string): Promise<void> => {
  await page.locator('.filetree__row').filter({ hasText: name }).click()
  await expect(page.locator('.fileview__path')).toHaveText(name)
}
const body = () => page.locator('.fileview__body')

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  mkdirSync(docsDir)
  writeFileSync(join(docsDir, '작업표.md'), MARKDOWN)
  writeFileSync(join(docsDir, 'other.md'), '# 다른 글\n')
  writeFileSync(join(docsDir, 'a.png'), PIXEL)
  writeFileSync(join(docsDir, '판매.xlsx'), workbook())
  writeFileSync(join(docsDir, 'old.csv'), Buffer.concat([Buffer.from([0xc0, 0xcc, 0xb8, 0xa7]), Buffer.from(',"1,200"\n')])) // cp949로 쓴 "이름"
  writeFileSync(join(docsDir, 'index.html'), HTML)
  writeFileSync(join(docsDir, 'page.css'), 'h1 { color: rgb(47, 93, 67) }')
  writeFileSync(join(docsDir, 'secret.txt'), 'secret')
  writeFileSync(join(docsDir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="30" fill="teal"/></svg>')
  writeFileSync(join(docsDir, 'bomb.svg'), BOMB)
  writeFileSync(join(docsDir, 'bomb.md'), '![x](bomb.svg)\n\n끝까지 보여요\n')
  writeFileSync(join(docsDir, 'guide.pdf'), pdf())
  writeFileSync(join(docsDir, 'evil.md'), EVIL)
  writeFileSync(join(docsDir, 'deep.md'), `${'>'.repeat(5000)} 깊은 인용`)
  writeFileSync(join(docsDir, 'pages.pdf'), pdf().replace('/Count 2', '/Count 2000000000'))
  writeFileSync(join(docsDir, 'cols.xlsx'), zipSync({ ...unzipSync(workbook()), 'xl/worksheets/sheet1.xml': strToU8(BAD_SHEET) }))
  writeFileSync(join(docsDir, 'setup.zip'), 'PK')
  writeFileSync(join(docsDir, 'broken.xlsx'), 'not a zip')
  copyFileSync(join(FIXTURES, 'clip.mp4'), join(docsDir, 'clip.mp4'))
  copyFileSync(join(FIXTURES, 'sample.hwpx'), join(docsDir, 'sample.hwpx'))
  app = await electron.launch({ args: ['.'], env: { ...process.env, MULTITERM_E2E: '1', MULTITERM_RENDERER: 'dom', MULTITERM_USER_DATA: userDataDir } })
  page = await app.firstWindow()
  await expect(page.getByRole('heading', { name: 'Grizz에 오신 걸 환영해요' })).toBeVisible()
  await page.evaluate((path) => (window as unknown as TestHooks).__multitermTest.run({ type: 'addProject', path }), docsDir)
  await page.getByRole('button', { name: '파일', exact: true }).click()
})

test.afterAll(async () => {
  await app?.close()
  rmSync(root, { recursive: true, force: true })
})

test('마크다운: 어긋난 표와 상자를 맞추고, 옆의 그림을 보이고, 숨은 스크립트는 돌지 않는다', async () => {
  await open('작업표.md')
  await expect(body().getByRole('heading', { name: '작업표' })).toBeVisible()
  await expect(body().locator('strong')).toHaveText('중요한 말')
  await expect(body().locator('table tr').nth(1).locator('td')).toHaveText(['장바구니', 'Cart.tsx', '끝남'])
  await expect(body().locator('table tr').nth(2).locator('td')).toHaveCount(3)
  const ends = await body().locator('.md__code--box').evaluate((box) => {
    // 줄마다 오른쪽 끝 선의 자리
    const range = document.createRange()
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
    const found: number[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of (node.textContent ?? '').matchAll(/[┐│┘](?=\n|$)/g)) {
        range.setStart(node, match.index)
        range.setEnd(node, match.index + 1)
        found.push(Math.round(range.getBoundingClientRect().right))
      }
    }
    return found
  })
  expect(ends.length).toBeGreaterThanOrEqual(3)
  expect(Math.max(...ends) - Math.min(...ends)).toBeLessThanOrEqual(1)
  await expect.poll(() => body().locator('img').first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1)
  expect(await page.evaluate(() => (window as unknown as TestHooks).hacked)).toBeUndefined()

  await page.getByRole('button', { name: '원본' }).click()
  await expect(body()).toContainText('|---|---|---|')
  await page.getByRole('button', { name: '보기', exact: true }).click()
  await body().getByRole('link', { name: '다른 글' }).click() // 옆의 글로 가는 링크는 여기서 연다
  await expect(page.locator('.fileview__path')).toHaveText('other.md')
})

test('엑셀: 어두운 모드에서도 흰 바탕이고, 형식·합친 칸·시트를 살린다', async () => {
  await open('판매.xlsx')
  await expect(body().locator('.sheet-view')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(body().locator('td').first()).toHaveAttribute('colspan', '3')
  await expect(body().locator('td').first()).toHaveCSS('background-color', 'rgb(226, 239, 218)')
  await body().locator('td', { hasText: '₩576,000' }).click()
  await expect(body().locator('.sheet-view__name')).toHaveText('B2')
  await expect(body().locator('td', { hasText: '2026-12-23' })).toBeVisible()
  await body().getByRole('button', { name: '11월' }).click()
  await expect(body().locator('td').first()).toHaveText('지난달')
})

test('csv: 옛 방식(cp949)으로 저장한 한글도 읽는다', async () => {
  await open('old.csv')
  await expect(body().locator('td').nth(0)).toHaveText('이름')
  await expect(body().locator('td').nth(1)).toHaveText('1,200')
})

test('한글 문서: 종이 모양으로 그리고 쪽 번호를 보인다', async () => {
  await open('sample.hwpx')
  const paper = body().locator('.page img').first()
  await expect(paper).toBeVisible({ timeout: 20_000 })
  expect(await paper.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(300)
  await expect(page.locator('.fileview__note-inline')).toHaveText(/^1 \/ \d+쪽$/)
})

test('pdf: 쪽마다 그리고 쪽 번호를 보인다', async () => {
  await open('guide.pdf')
  const pages = body().locator('.page canvas')
  await expect(pages.first()).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.fileview__note-inline')).toHaveText('1 / 2쪽')
  // 빈 종이가 아니라 글자가 그려졌는지
  const inked = await pages.first().evaluate((canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) => index % 4 === 0 && value < 80))
  expect(inked).toBe(true)
})

test('웹 페이지: 처음에는 스크립트가 막혀 있고, 켜도 앱과 다른 파일은 건드리지 못한다', async () => {
  await open('index.html')
  const web = body().frameLocator('iframe')
  await expect(web.getByRole('heading')).toHaveCSS('color', 'rgb(47, 93, 67)')
  await expect(web.locator('#s')).toHaveText('꺼짐')
  await page.getByRole('button', { name: '켜기' }).click()
  await expect(web.locator('#s')).toHaveText('켜짐 · 앱은 못 건드림 · 막힘')
  expect(await page.title()).not.toBe('hacked')
})

test('웹 페이지: 바깥 링크를 누르면 빈 화면이 되지 않고 알려 주며, 안을 누른 뒤에도 Esc로 닫힌다', async () => {
  await open('index.html')
  const web = body().frameLocator('iframe')
  await web.getByRole('link', { name: '바깥' }).click()
  await expect(page.locator('.fileview__head')).toContainText('바깥 주소로 가지 않아요')
  await expect(web.getByRole('heading')).toBeVisible()
  await web.getByRole('heading').click()
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME')
  // page.keyboard는 메인의 before-input-event를 거치지 않으므로, 진짜 자판과 같은 길로 누른다
  // Ctrl(맥은 ⌘)만 누른 것은 앱 화면에 알리지 않는다: 뗀 것을 알릴 길이 없어 왼쪽 목록의 번호가 켜진 채 남는다
  const told = await app.evaluate(async ({ BrowserWindow }, isMac) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]
    const send = webContents.send.bind(webContents)
    const keys: string[] = []
    webContents.send = (channel, ...args) => {
      const key = (args[0] as { key?: string } | undefined)?.key
      if (key) keys.push(key)
      send(channel, ...args)
    }
    webContents.sendInputEvent({ type: 'keyDown', keyCode: isMac ? 'Meta' : 'Control', modifiers: [isMac ? 'meta' : 'control'] })
    webContents.sendInputEvent({ type: 'keyUp', keyCode: isMac ? 'Meta' : 'Control' })
    webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F9' })
    await new Promise((resolve) => setTimeout(resolve, 300))
    webContents.send = send
    return keys
  }, process.platform === 'darwin')
  expect(told).toEqual(['F9'])
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }))
  await expect(page.locator('.fileview')).toHaveCount(0)
})

test('불어나는 svg: 앱이 멈추지 않고, 보통 svg는 보이며 Esc로 닫힌다', async () => {
  await open('bomb.svg')
  await expect(body()).toContainText('여기서 열 수 없어요', { timeout: 5_000 })
  await open('bomb.md')
  await expect(body()).toContainText('끝까지 보여요', { timeout: 5_000 })
  await open('logo.svg')
  await expect(body().frameLocator('iframe').locator('circle')).toBeVisible()
  await body().click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.fileview')).toHaveCount(0)
})

test('영상: 바로 재생되고, 원하는 때로 옮길 수 있다', async () => {
  await open('clip.mp4')
  const video = body().locator('video')
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.duration)).toBeCloseTo(2, 0)
  await video.evaluate((element: HTMLVideoElement) => {
    element.muted = true
    element.currentTime = 1.5
    return element.play()
  })
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(1.5)
})

test('AI가 파일을 바꾸면 보고 있는 화면과 목록이 저절로 바뀌고, 보던 자리는 그대로다', async () => {
  const long = (word: string): string => `# ${word}\n\n${Array.from({ length: 200 }, (_, index) => `${index + 1}번째 문단`).join('\n\n')}\n`
  writeFileSync(join(docsDir, 'live.md'), long('처음'))
  await expect(page.locator('.filetree__row').filter({ hasText: 'live.md' })).toBeVisible({ timeout: 8_000 }) // 새 파일이 바로 나타난다
  await open('live.md')
  await expect(body().getByRole('heading')).toHaveText('처음')
  await body().locator('.md-scroll').evaluate((element) => element.scrollTo(0, 1500))
  writeFileSync(join(docsDir, 'live.md'), long('바뀜'))
  await expect(body().getByRole('heading')).toHaveText('바뀜', { timeout: 8_000 })
  await expect.poll(() => body().locator('.md-scroll').evaluate((element) => element.scrollTop)).toBe(1500)

  // 글자로 볼 때도
  await page.getByRole('button', { name: '원본' }).click()
  writeFileSync(join(docsDir, 'live.md'), long('또 바뀜'))
  await expect(body()).toContainText('또 바뀜', { timeout: 8_000 })

  // 엑셀도: 새로 저장하면 새 값으로
  await open('판매.xlsx')
  await expect(body().locator('td').first()).toHaveText('판매 현황')
  const changed = { ...unzipSync(workbook()) }
  changed['xl/worksheets/sheet1.xml'] = strToU8(new TextDecoder().decode(changed['xl/worksheets/sheet1.xml']).replace('판매 현황', '새 현황'))
  writeFileSync(join(docsDir, '판매.xlsx'), zipSync(changed))
  await expect(body().locator('td').first()).toHaveText('새 현황', { timeout: 8_000 })
})

test('악의가 있는 문서: 남의 서버에 접속하지 않고, 앱 화면과 터미널을 잃지 않는다', async () => {
  const outside: string[] = []
  page.on('request', (request) => /evil\.test/.test(request.url()) && outside.push(request.url()))
  const refusals: (string | undefined)[] = []
  page.on('requestfailed', (request) => /evil\.test/.test(request.url()) && refusals.push(request.failure()?.errorText))
  let reloads = 0
  page.on('framenavigated', (frame) => frame === page.mainFrame() && reloads++)

  await open('evil.md')
  await expect(body()).toContainText('끝까지 보여요')
  expect(await body().locator('[srcset], [poster], [background], [usemap], map, video, picture').count()).toBe(0)
  for (const image of await body().locator('img').all()) await image.click({ force: true }).catch(() => undefined)
  await page.waitForTimeout(300)
  expect(outside).toEqual([]) // 마크다운에서는 아예 부르지도 않는다

  // 다른 길(워드 문서의 모양 등)로 불러도 앱이 막는다
  const blocked = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const image = new Image()
        image.onload = () => resolve('loaded')
        image.onerror = () => resolve('blocked')
        image.src = 'file://evil.test/s/x.png'
      })
  )
  expect(blocked).toBe('blocked')
  // 서버를 못 찾은 것이 아니라 접속하기 전에 앱이 막은 것이다
  expect(refusals).toEqual(['net::ERR_BLOCKED_BY_CLIENT'])

  for (const name of ['deep.md', 'pages.pdf', 'cols.xlsx']) {
    await open(name)
    await expect(body()).not.toContainText('읽는 중', { timeout: 15_000 })
  }
  await expect(page.locator('.filetree')).toBeVisible() // 화면이 비지 않았다
  expect(reloads).toBe(0)
})

test('볼 수 없는 파일은 정보를, 망가진 문서는 까닭을 보인다. Esc로 닫는다', async () => {
  await open('setup.zip')
  await expect(body()).toContainText('ZIP 파일 · 2B')
  await expect(page.getByRole('button', { name: '파일 열기' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '폴더에서 보기' })).toBeVisible()

  // [파일 열기]: 원래 프로그램으로 여는 부탁만 가로채 확인한다 (시험 중에 다른 프로그램을 띄우지 않게)
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    Object.assign(globalThis, { __opened: opened })
    shell.openPath = async (path) => {
      opened.push(path)
      return ''
    }
  })
  await open('판매.xlsx')
  await page.getByRole('button', { name: '파일 열기' }).click()
  const opened = (): Promise<string[]> => app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened)
  await expect.poll(async () => (await opened()).map((path) => path.split(/[\\/]/).pop())).toEqual(['판매.xlsx'])
  const refused = await page.evaluate(async () => {
    const { projects } = await window.multiterm.workspace.get()
    return window.multiterm.files.open(projects[0].id, 'setup.zip')
  })
  expect(refused.ok).toBe(false)
  expect(await opened()).toHaveLength(1)

  await open('broken.xlsx')
  await expect(body()).toContainText('이 문서를 읽지 못했어요')
  await page.keyboard.press('Escape')
  await expect(page.locator('.fileview')).toHaveCount(0)
})
