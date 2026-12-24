// 가운데 파일 보기가 파일을 읽어 가는 통로: 내준 주소로 무엇까지 읽히는지
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { canOpenOutside } from '../../src/shared/previewKind'

vi.mock('electron', () => ({ protocol: {} }))
const { answerEngine, parseRange, PreviewFiles } = await import('../../src/main/files/previewProtocol')

const root = mkdtempSync(join(tmpdir(), 'grizz-preview-'))
const project = join(root, 'shop')
mkdirSync(join(project, 'web', '.git'), { recursive: true })
mkdirSync(join(root, 'outside'))
mkdirSync(join(project, '.multiterm', 'pastes'), { recursive: true })
writeFileSync(join(project, '.multiterm', 'pastes', 'shot.png'), 'screen')
const files: Record<string, string> = { 'web/index.html': '<h1>hi</h1>', 'web/a b#.png': 'png', 'web/app.js': 'js', 'web/.env': 'SECRET', 'web/key.pem': 'KEY', 'web/.git/config.json': 'x', 'web/notes.txt': 'private', 'web/clip.mp4': '0123456789', 'web/credentials.json': 'x', 'web/guide.pdf': 'x', 'server.js': 'x', 'shared.css': 'x' }
for (const [name, text] of Object.entries(files)) writeFileSync(join(project, name), text)
writeFileSync(join(root, 'outside', 'x.png'), 'outside')
symlinkSync(join(root, 'outside'), join(project, 'web', 'link'), 'junction')
afterAll(() => rmSync(root, { recursive: true, force: true }))

const previews = new PreviewFiles()
async function urlOf(path: string, scope: 'file' | 'page' | 'live-page' = 'file'): Promise<string> {
  const result = await previews.grant(project, path, scope)
  if (!result.ok) throw new Error(result.error)
  return result.data.url
}
const read = async (url: string, init?: RequestInit): Promise<[number, string]> => {
  const response = await previews.answer(new Request(url, init))
  return [response.status, await response.text()]
}

describe('주소 내주기', () => {
  it.each(['../outside/x.png', 'web/link/x.png', 'C:\\Windows\\win.ini', 'web', 'none.txt', '', 3])('프로젝트 밖·폴더·없는 파일은 거절한다: %s', async (path) => {
    expect((await previews.grant(project, path, 'file')).ok).toBe(false)
  })

  it('보통 파일의 주소로는 그 파일 하나만 읽힌다', async () => {
    const url = await urlOf('web/notes.txt')
    expect(await read(url)).toEqual([200, 'private'])
    expect((await read(new URL('app.js', url).href))[0]).toBe(403)
    expect((await read(url, { method: 'POST' }))[0]).toBe(405)
    expect((await read(url.replace(/\/\/[0-9a-f]+/, `//${'0'.repeat(32)}`)))[0]).toBe(404)
  })

  it('특수 글자가 든 이름도 읽힌다', async () => {
    expect(await read(await urlOf('web/a b#.png'))).toEqual([200, 'png'])
  })

  it('웹 페이지는 옆의 그림·스크립트만 읽고, 비밀·설정·글 파일과 프로젝트 밖은 못 읽는다', async () => {
    const url = await urlOf('web/index.html', 'live-page')
    const near = async (path: string): Promise<number> => (await read(new URL(path, url).href))[0]
    expect(await near('app.js')).toBe(200)
    for (const path of ['.env', 'key.pem', '.git/config.json', 'notes.txt']) expect(await near(path)).toBe(403)
    expect(await near('link/x.png')).toBe(404)
    expect(await near('..%2f..%2foutside/x.png')).toBe(404)
  })

  it('다른 이름으로 같은 비밀 파일을 여는 표기와, 페이지 폴더 밖의 스크립트·자료도 막는다', async () => {
    const url = await urlOf('web/index.html', 'live-page')
    const near = async (path: string): Promise<number> => (await read(new URL(path, url).href))[0]
    expect(await near('.git::$INDEX_ALLOCATION/config.json')).toBe(404)
    expect(await near('GIT~1/config.json')).toBe(404)
    expect(await near('app.js::$DATA')).toBe(404)
    expect(await near('credentials.json')).toBe(403)
    expect(await near('../server.js')).toBe(403)
    expect(await near('../shared.css')).toBe(200) // 모양·그림은 위 폴더의 것도 쓴다
    expect(await near('guide.pdf')).toBe(403)
  })

  it('켜 둔 웹 페이지는 붙여넣은 화면 그림을 못 읽고, 보통 문서는 읽는다', async () => {
    const shot = '../.multiterm/pastes/shot.png'
    expect((await read(new URL(shot, await urlOf('web/index.html', 'live-page')).href))[0]).toBe(403)
    expect((await read(new URL(shot, await urlOf('web/index.html', 'page')).href))[0]).toBe(200)
  })

  it('다른 파일로 옮기거나 끄면, 켜 두었던 주소로는 더 읽히지 않는다', async () => {
    const live = await urlOf('web/index.html', 'live-page')
    const page = await urlOf('web/index.html', 'page')
    await urlOf('web/notes.txt')
    expect([(await read(live))[0], (await read(page))[0]]).toEqual([404, 200])
  })

  it('웹 페이지는 늘 갇힌 채로 열리고, 켰을 때만 스크립트와 인터넷이 풀린다', async () => {
    const policyOf = async (scope: 'file' | 'page' | 'live-page'): Promise<string> =>
      (await previews.answer(new Request(await urlOf('web/index.html', scope)))).headers.get('content-security-policy') ?? ''
    for (const scope of ['file', 'page'] as const) {
      expect(await policyOf(scope)).toMatch(/^sandbox; default-src 'none'/)
      expect(await policyOf(scope)).not.toMatch(/script|connect|\*/)
    }
    expect(await policyOf('live-page')).toMatch(/^sandbox allow-scripts allow-forms; /)
    expect(await policyOf('live-page')).not.toContain('allow-same-origin')
  })

  it('오래된 주소는 잊는다', async () => {
    const old = await urlOf('web/notes.txt')
    for (let index = 0; index < 30; index++) await urlOf('web/app.js')
    expect((await read(old))[0]).toBe(404)
  })
})

describe('영상처럼 필요한 부분만 읽기', () => {
  it('범위를 읽는다', () => {
    expect(parseRange('bytes=0-3', 10)).toEqual([0, 3])
    expect(parseRange('bytes=4-', 10)).toEqual([4, 9])
    expect(parseRange('bytes=-2', 10)).toEqual([8, 9])
    expect(parseRange('bytes=5-99', 10)).toEqual([5, 9])
    expect(parseRange('bytes=10-', 10)).toBe('outside')
    expect([parseRange(null, 10), parseRange('bytes=-', 10), parseRange('items=1-2', 10)]).toEqual([null, null, null])
  })

  it('그 부분만 206으로 보낸다', async () => {
    const response = await previews.answer(new Request(await urlOf('web/clip.mp4'), { headers: { range: 'bytes=2-4' } }))
    expect([response.status, response.headers.get('content-range'), response.headers.get('content-type'), await response.text()]).toEqual([206, 'bytes 2-4/10', 'video/mp4', '234'])
  })
})

it('원래 프로그램으로 여는 것은 문서·그림·영상뿐이고, 여는 순간 프로그램이 도는 것은 아니다', () => {
  expect(['a.hwp', 'a.HWPX', 'b.xlsx', 'c.pptx', 'd.pdf', 'e.mp4', 'f.png', 'g.md'].every(canOpenOutside)).toBe(true)
  expect(['a.exe', 'a.bat', 'a.cmd', 'a.ps1', 'a.js', 'a.vbs', 'a.py', 'a.lnk', 'a.url', 'a.xlsm', 'a.docm', 'a.hta', 'a.pdf.exe', 'a', '.env'].some(canOpenOutside)).toBe(false)
})

it('부품은 정해진 폴더의 파일만 내준다', async () => {
  const folders = { hwp: join(project, 'web'), pdf: join(project, 'web') }
  const status = async (url: string): Promise<number> => (await answerEngine(new Request(url), folders)).status
  expect(await status('grizz-engine://hwp/app.js')).toBe(200)
  expect(await status('grizz-engine://other/app.js')).toBe(404)
  expect(await status('grizz-engine://hwp/..%2f..%2foutside/x.png')).toBe(404)
})
