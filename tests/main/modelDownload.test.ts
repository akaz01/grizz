import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ModelDownloader, type ModelSource } from '../../src/main/speech/modelDownload'
import type { SpeechModelProgress } from '../../src/shared/speech'

const CONTENT = randomBytes(10_000)
const SOURCE: ModelSource = {
  url: 'https://example.invalid/model.bin',
  sha256: createHash('sha256').update(CONTENT).digest('hex'),
  bytes: CONTENT.length
}

interface FakeServer {
  ranges: (string | null)[]
  request: typeof fetch
}

/** 가짜 서버: Range를 받아 주고(206), breakAt을 주면 그만큼 보내고 끊는다. (실제 인터넷에 연결하지 않음) */
interface ServerOptions {
  breakAt?: number
  ignoreRange?: boolean
  body?: Buffer
  hangAfter?: number
  /** Range를 주면 416 (다 받은 조각에 이어받기를 청할 때 실제 서버가 하는 대답) */
  rangeNotSatisfiable?: boolean
  /** 206인데 엉뚱한 시작점(0)부터 보낸다 */
  wrongRangeStart?: boolean
  /** 이만큼만 보내고 깨끗이 끝낸다 (오류 없이 일찍 끝남) */
  endAfter?: number
}

function fakeServer(options: ServerOptions = {}): FakeServer {
  const ranges: (string | null)[] = []
  const body = options.body ?? CONTENT
  const request = (async (_url: string | URL | Request, init?: RequestInit) => {
    const range = (init?.headers as Record<string, string> | undefined)?.Range ?? null
    ranges.push(range)
    if (range && options.rangeNotSatisfiable) return new Response(null, { status: 416 })
    const asked = range && !options.ignoreRange ? Number(/bytes=(\d+)-/.exec(range)?.[1] ?? 0) : 0
    const from = options.wrongRangeStart ? 0 : asked
    const rest = body.subarray(from, options.endAfter === undefined ? undefined : from + options.endAfter)
    let pulls = 0
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        if (options.hangAfter !== undefined) {
          controller.enqueue(new Uint8Array(rest.subarray(0, options.hangAfter)))
          init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')))
        }
      },
      // 받는 쪽이 읽을 때마다 한 조각씩 건넨다. (끊길 때도 앞 조각은 이미 건넨 뒤)
      pull(controller) {
        if (options.hangAfter !== undefined) return
        pulls++
        if (options.breakAt !== undefined && from === 0) {
          if (pulls === 1) controller.enqueue(new Uint8Array(rest.subarray(0, options.breakAt)))
          else controller.error(new Error('ECONNRESET'))
          return
        }
        if (pulls === 1) controller.enqueue(new Uint8Array(rest.subarray(0, 4_000)))
        else if (pulls === 2) controller.enqueue(new Uint8Array(rest.subarray(4_000)))
        else controller.close()
      }
    })
    const isPartial = !!range && !options.ignoreRange
    const headers = isPartial ? { 'content-range': `bytes ${from}-${body.length - 1}/${body.length}` } : undefined
    return new Response(stream, { status: isPartial ? 206 : 200, headers })
  }) as typeof fetch
  return { ranges, request }
}

let dir: string
let modelPath: string
let progress: (SpeechModelProgress | null)[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'grizz-model-'))
  modelPath = join(dir, 'speech', 'model.bin')
  progress = []
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

function downloader(server: FakeServer, freeBytes = async () => 10 * 1024 * 1024 * 1024, stallMs = 30_000) {
  return new ModelDownloader({
    modelPath,
    source: SOURCE,
    request: server.request,
    freeBytes,
    stallMs,
    installRetryMs: 1,
    onProgress: (value) => progress.push(value)
  })
}

/** 받다 만 조각을 만들어 둔다 */
function seedPart(loader: ModelDownloader, content: Buffer): void {
  mkdirSync(join(dir, 'speech'), { recursive: true })
  writeFileSync(loader.partPath, content)
}

describe('받아쓰기 모델 내려받기', () => {
  test('다 받으면 지문을 확인하고 모델 자리로 옮긴다 (진행률을 알리고, 끝나면 null)', async () => {
    const loader = downloader(fakeServer())
    expect(loader.isInstalled()).toBe(false)
    expect(await loader.download()).toEqual({ ok: true, data: null })
    expect(readFileSync(modelPath).equals(CONTENT)).toBe(true)
    expect(existsSync(loader.partPath)).toBe(false)
    expect(loader.isInstalled()).toBe(true)
    expect(progress[0]).toEqual({ received: 0, total: CONTENT.length })
    expect(progress.at(-1)).toBeNull()
  })

  test('지문이 다르면(손상·바뀐 파일) 쓰지 않고 버린다', async () => {
    const tampered = Buffer.from(CONTENT)
    tampered[123] ^= 0xff
    const loader = downloader(fakeServer({ body: tampered }))
    expect(await loader.download()).toMatchObject({ ok: false, error: expect.stringContaining('손상') })
    expect(existsSync(modelPath)).toBe(false)
    expect(existsSync(loader.partPath)).toBe(false)
  })

  test('연결이 끊기면 받은 데까지 남겨 두고, 다음에 이어서 받는다', async () => {
    const server = fakeServer({ breakAt: 3_000 })
    const loader = downloader(server)
    expect(await loader.download()).toMatchObject({ ok: false, error: expect.stringContaining('이어서') })
    expect(readFileSync(loader.partPath)).toHaveLength(3_000)

    expect(await loader.download()).toEqual({ ok: true, data: null })
    expect(server.ranges).toEqual([null, 'bytes=3000-'])
    expect(readFileSync(modelPath).equals(CONTENT)).toBe(true)
  })

  test('서버가 이어받기를 받아 주지 않으면 처음부터 다시 받는다', async () => {
    const loader = downloader(fakeServer({ ignoreRange: true }))
    seedPart(loader, CONTENT.subarray(0, 2_000)) // 앞서 받다 만 조각
    expect(await loader.download()).toEqual({ ok: true, data: null })
    expect(readFileSync(modelPath).equals(CONTENT)).toBe(true)
  })

  test('디스크 공간이 모자라면 받기 전에 알린다', async () => {
    const server = fakeServer()
    const loader = downloader(server, async () => 1_000)
    expect(await loader.download()).toMatchObject({ ok: false, error: expect.stringContaining('디스크 공간') })
    expect(server.ranges).toHaveLength(0)
  })

  test('멈추면 받은 데까지 남겨 두고 멈췄다고 알린다', async () => {
    const loader = downloader(fakeServer({ hangAfter: 2_500 }))
    const result = loader.download()
    await vi.waitFor(() => expect(statSync(loader.partPath).size).toBe(2_500))
    expect(loader.currentProgress()).not.toBeNull()
    loader.cancel()
    expect(await result).toMatchObject({ ok: false, error: expect.stringContaining('멈췄어요') })
    expect(readFileSync(loader.partPath)).toHaveLength(2_500)
    expect(loader.currentProgress()).toBeNull()
  })

  test('여러 번 눌러도 한 번만 받고, 이미 있으면 받지 않는다', async () => {
    const server = fakeServer()
    const loader = downloader(server)
    const [first, second] = await Promise.all([loader.download(), loader.download()])
    expect(first.ok && second.ok).toBe(true)
    expect(server.ranges).toHaveLength(1)
    expect(await loader.download()).toEqual({ ok: true, data: null })
    expect(server.ranges).toHaveLength(1)
  })

  test('다 받은 조각이 남아 있고 지문이 맞으면 받지 않고 옮기기만 한다', async () => {
    const server = fakeServer()
    const loader = downloader(server)
    seedPart(loader, CONTENT)
    expect(await loader.download()).toEqual({ ok: true, data: null })
    expect(server.ranges).toHaveLength(0)
    expect(readFileSync(modelPath).equals(CONTENT)).toBe(true)
  })

  test('다 받은 크기의 조각인데 지문이 틀리면 지우고 처음부터 받는다', async () => {
    const server = fakeServer()
    const loader = downloader(server)
    seedPart(loader, Buffer.alloc(CONTENT.length))
    expect(await loader.download()).toEqual({ ok: true, data: null })
    expect(server.ranges).toEqual([null])
    expect(readFileSync(modelPath).equals(CONTENT)).toBe(true)
  })

  test('이어받기에 416이 오면 조각을 지우고 처음부터 받는다 (같은 안내에 갇히지 않는다)', async () => {
    const server = fakeServer({ rangeNotSatisfiable: true })
    const loader = downloader(server)
    seedPart(loader, CONTENT.subarray(0, 5_000))
    expect(await loader.download()).toEqual({ ok: true, data: null })
    expect(server.ranges).toEqual(['bytes=5000-', null])
  })

  test('206인데 다른 시작점부터 보내면 이어 붙이지 않고 처음부터 받는다', async () => {
    const server = fakeServer({ wrongRangeStart: true })
    const loader = downloader(server)
    seedPart(loader, CONTENT.subarray(0, 5_000))
    expect(await loader.download()).toEqual({ ok: true, data: null })
    expect(server.ranges).toEqual(['bytes=5000-', null])
    expect(readFileSync(modelPath).equals(CONTENT)).toBe(true)
  })

  test('서버가 일찍 끝내면(오류 없이) 받은 데까지 남겨 두고 이어받게 한다', async () => {
    const loader = downloader(fakeServer({ endAfter: 6_000 }))
    expect(await loader.download()).toMatchObject({ ok: false, error: expect.stringContaining('이어서') })
    expect(readFileSync(loader.partPath)).toHaveLength(6_000)
  })

  test('데이터가 한동안 오지 않으면 멈추고 알린다 (끝없이 기다리지 않는다)', async () => {
    const loader = downloader(fakeServer({ hangAfter: 1_000 }), undefined, 50)
    expect(await loader.download()).toMatchObject({ ok: false, error: expect.stringContaining('응답이 없어서') })
    expect(readFileSync(loader.partPath)).toHaveLength(1_000)
    expect(loader.currentProgress()).toBeNull()
  })

  test('파일을 쓸 수 없으면 멈춰 있지 않고 까닭을 알린다', async () => {
    const loader = downloader(fakeServer())
    mkdirSync(loader.partPath, { recursive: true }) // 조각 자리에 폴더가 있어 쓸 수 없다
    const result = await loader.download()
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('저장하지 못했어요') })
    expect(result.ok ? '' : result.error).not.toMatch(/E[A-Z]{3,}/) // 영어 오류 코드는 보여 주지 않는다
  })

  test('모델 자리로 옮기지 못하면 몇 번 다시 해 본 뒤 알리고, 확인된 조각은 남긴다', async () => {
    const loader = downloader(fakeServer())
    mkdirSync(join(modelPath, 'busy'), { recursive: true }) // 모델 자리를 무언가가 차지하고 있다
    expect(await loader.download()).toMatchObject({ ok: false, error: expect.stringContaining('제자리에 두지 못했어요') })
    expect(readFileSync(loader.partPath).equals(CONTENT)).toBe(true)
  })
})
