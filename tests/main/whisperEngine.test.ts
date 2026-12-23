import { EventEmitter } from 'node:events'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { defaultThreads, SPEECH_VOCABULARY_HINT, stopLeftoverEngine, WhisperEngine, type WhisperEngineOptions } from '../../src/main/speech/whisperEngine'
import { SAMPLE_RATE } from '../../src/main/speech/audio'

/** 가짜 엔진 프로세스: kill하면 꺼진다. */
class FakeChild extends EventEmitter {
  readonly pid = 4321
  isKilled = false
  kill(): boolean {
    this.isKilled = true
    this.emit('exit', null)
    return true
  }
}

interface Launch {
  exe: string
  args: string[]
  cwd: string
  child: FakeChild
}

function speech(seconds: number): Int16Array {
  const out = new Int16Array(Math.round(seconds * SAMPLE_RATE))
  for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.sin(i / 8) * 8000)
  return out
}

let dir: string
let exePath: string
let modelPath: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'grizz-speech-'))
  exePath = join(dir, 'whisper-server.exe')
  // 사용자 이름이 한글인 PC처럼 모델 폴더에 한글을 넣는다.
  mkdirSync(join(dir, '사용자', 'speech'), { recursive: true })
  modelPath = join(dir, '사용자', 'speech', 'model.bin')
  writeFileSync(exePath, '')
  writeFileSync(modelPath, '')
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** 엔진 실행·HTTP를 가짜로 바꾼 엔진. replies 순서대로 받아쓴 글을 돌려준다. */
function makeEngine(replies: string[] = [], extra: Partial<WhisperEngineOptions> = {}) {
  const launches: Launch[] = []
  const inferences: FormData[] = []
  /** 엔진에 보낸 요청 주소 (준비 확인·받아쓰기) */
  const urls: string[] = []
  let readyAfter = 2 // 처음 두 번은 "아직 준비 중"
  const engine = new WhisperEngine({
    exePath,
    modelPath,
    threads: 4,
    findPort: async () => 45678,
    launch: (exe, args, cwd) => {
      const child = new FakeChild()
      launches.push({ exe, args, cwd, child })
      return child as unknown as ChildProcess
    },
    request: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/inference')) {
        urls.push(url)
        inferences.push(init?.body as FormData)
        return new Response(JSON.stringify({ text: replies.shift() ?? '' }), { status: 200 })
      }
      urls.push(url)
      if (readyAfter-- > 0) throw new Error('ECONNREFUSED')
      return new Response('ok', { status: 200, headers: { server: 'whisper.cpp' } })
    }) as typeof fetch,
    ...extra
  })
  return { engine, launches, inferences, urls }
}

describe('받아쓰기 엔진', () => {
  test('스레드는 코어의 절반, 1개 이상 8개 이하', () => {
    expect(defaultThreads(1)).toBe(1)
    expect(defaultThreads(8)).toBe(4)
    expect(defaultThreads(16)).toBe(8)
    expect(defaultThreads(64)).toBe(8)
  })

  test('엔진 파일이나 모델이 없으면 켜지 않고 까닭을 알린다', async () => {
    rmSync(modelPath)
    const { engine, launches } = makeEngine()
    expect(await engine.warm()).toEqual({ ok: false, error: '음성 받아쓰기 모델이 아직 설치되지 않았어요.' })
    rmSync(exePath)
    expect(await engine.warm()).toMatchObject({ ok: false, error: expect.stringContaining('다시 설치') })
    expect(launches).toHaveLength(0)

    // 나중에 파일이 생기면 앱을 다시 켜지 않아도 다음에 누를 때 켜진다. (실패를 기억하지 않는다)
    writeFileSync(exePath, '')
    writeFileSync(modelPath, '')
    expect(await engine.warm()).toEqual({ ok: true, data: null })
    expect(launches).toHaveLength(1)
    engine.close()
  })

  test('여러 번 불러도 엔진은 한 번만 켠다', async () => {
    const { engine, launches } = makeEngine()
    const results = await Promise.all([engine.warm(), engine.warm(), engine.warm()])
    expect(results.every((result) => result.ok)).toBe(true)
    expect(launches).toHaveLength(1)
    expect(engine.isRunning).toBe(true)
    engine.close()
  })

  test('한글 경로를 피하려고 모델 폴더에서 실행하고 모델 파일 이름만 넘긴다', async () => {
    const { engine, launches } = makeEngine()
    await engine.warm()
    const [{ exe, args, cwd }] = launches
    expect(exe).toBe(exePath)
    expect(cwd).toBe(join(dir, '사용자', 'speech'))
    expect(args.slice(0, 2)).toEqual(['-m', 'model.bin'])
    expect(args).toEqual(expect.arrayContaining(['-l', 'ko', '-t', '4', '--host', '127.0.0.1', '--port', '45678']))
    // 엔진이 보는 소리 길이는 요청마다 녹음 길이에 맞춰 준다 (엔진 전체에 고정하지 않는다)
    expect(args).not.toContain('-ac')
    engine.close()
  })

  test('녹음을 한국어로 받아쓰고 되풀이된 줄을 지운다', async () => {
    const { engine, inferences } = makeEngine(['리액트 컴포넌트를 고쳐 줘.\n리액트 컴포넌트를 고쳐 줘.'])
    expect(await engine.transcribe(speech(3))).toEqual({ ok: true, data: '리액트 컴포넌트를 고쳐 줘.' })
    expect(inferences).toHaveLength(1)
    expect(inferences[0].get('language')).toBe('ko')
    expect(inferences[0].get('file')).toBeInstanceOf(Blob)
    // 짧은 말은 계산 창을 줄여 빠르게, 개발 용어 힌트를 함께 보낸다
    expect(inferences[0].get('audio_ctx')).toBe('768')
    expect(inferences[0].get('prompt')).toContain('Claude')
    engine.close()
  })

  test('화면 언어가 영어면 영어로 받아쓰고, 바꾸면 엔진을 다시 켜지 않아도 다음 말부터 따른다', async () => {
    let language: 'ko' | 'en' = 'en'
    const { engine, launches, inferences } = makeEngine(['Fix the button.', '버튼 고쳐 줘.', SPEECH_VOCABULARY_HINT.en], { language: () => language })
    expect(await engine.transcribe(speech(3))).toEqual({ ok: true, data: 'Fix the button.' })
    language = 'ko'
    await engine.transcribe(speech(3))
    expect(inferences.map((form) => form.get('language'))).toEqual(['en', 'ko'])
    expect(inferences[0].get('prompt')).toBe(SPEECH_VOCABULARY_HINT.en)
    language = 'en'
    expect(await engine.transcribe(speech(3))).toEqual({ ok: true, data: '' }) // 힌트를 따라 말한 글은 버린다
    expect(launches).toHaveLength(1)
    engine.close()
  })

  test('20초 녹음은 끊지 않고 한 번에, 계산 창을 길이에 맞춰 늘려 보낸다', async () => {
    const { engine, inferences } = makeEngine(['긴 말 전체야.'])
    expect(await engine.transcribe(speech(20))).toEqual({ ok: true, data: '긴 말 전체야.' })
    expect(inferences).toHaveLength(1)
    expect(inferences[0].get('audio_ctx')).toBe('1064')
    engine.close()
  })

  test('녹음 끝의 조용한 조각은 엔진에 보내지 않는다 (조용한 소리에 용어 힌트를 지어내지 않게)', async () => {
    const { engine, inferences } = makeEngine(['말한 부분이야.'])
    const samples = new Int16Array(35 * SAMPLE_RATE) // 25초 말하고 10초 쉰 뒤 손을 뗌
    samples.set(speech(25))
    expect(await engine.transcribe(samples)).toEqual({ ok: true, data: '말한 부분이야.' })
    expect(inferences).toHaveLength(1)
    engine.close()
  })

  test('엔진이 용어 힌트를 그대로 받아쓰면 버린다 (사용자가 하지 않은 명령이 들어가지 않게)', async () => {
    const { engine } = makeEngine([SPEECH_VOCABULARY_HINT.ko])
    expect(await engine.transcribe(speech(3))).toEqual({ ok: true, data: '' })
    engine.close()
  })

  test('28초보다 긴 녹음은 나눠 보내고 결과를 잇는다', async () => {
    const { engine, inferences } = makeEngine(['앞부분이야.', '뒷부분이야.'])
    expect(await engine.transcribe(speech(40))).toEqual({ ok: true, data: '앞부분이야. 뒷부분이야.' })
    expect(inferences).toHaveLength(2)
    engine.close()
  })

  test('받아쓰기는 들어온 차례대로 하나씩 한다', async () => {
    const { engine } = makeEngine(['첫째', '둘째'])
    const [first, second] = await Promise.all([engine.transcribe(speech(1)), engine.transcribe(speech(1))])
    expect(first).toEqual({ ok: true, data: '첫째' })
    expect(second).toEqual({ ok: true, data: '둘째' })
    engine.close()
  })

  test('엔진이 꺼지면 다음에 누를 때 다시 켠다', async () => {
    const { engine, launches } = makeEngine(['다시 켜졌어'])
    await engine.warm()
    launches[0].child.emit('exit', 1) // 엔진이 스스로 꺼짐
    expect(engine.isRunning).toBe(false)
    expect(await engine.transcribe(speech(1))).toEqual({ ok: true, data: '다시 켜졌어' })
    expect(launches).toHaveLength(2)
    engine.close()
  })

  test('켜는 도중 엔진이 꺼지면 기다리지 않고 까닭을 알린다', async () => {
    const { engine, launches } = makeEngine([], {
      request: (async () => {
        launches[0].child.emit('exit', 3221226505)
        throw new Error('ECONNREFUSED')
      }) as typeof fetch
    })
    const result = await engine.warm()
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('켜지 못했어요') })
    expect(engine.isRunning).toBe(false)
  })

  test('정해진 시간 동안 안 쓰면 엔진을 꺼서 메모리를 돌려준다', async () => {
    const { engine, launches } = makeEngine([], { idleMs: 30 })
    await engine.warm()
    expect(engine.isRunning).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(launches[0].child.isKilled).toBe(true)
    expect(engine.isRunning).toBe(false)
  })

  test('켤 때마다 새 비밀 경로를 붙여, 경로를 모르는 다른 프로그램은 엔진을 쓸 수 없다', async () => {
    const { engine, launches, urls } = makeEngine(['됐어'])
    await engine.transcribe(speech(1))
    const args = launches[0].args
    const secret = args[args.indexOf('--request-path') + 1]
    expect(secret).toMatch(/^\/[0-9a-f]{32}$/)
    expect(urls.length).toBeGreaterThan(0)
    for (const url of urls) expect(url.startsWith(`http://127.0.0.1:45678${secret}/`)).toBe(true)
    engine.close()

    const second = makeEngine()
    await second.engine.warm()
    const otherArgs = second.launches[0].args
    expect(otherArgs[otherArgs.indexOf('--request-path') + 1]).not.toBe(secret)
    second.engine.close()
  })

  test('그 포트에 다른 프로그램이 대답하면(우리 엔진이 아니면) 녹음을 보내지 않는다', async () => {
    const { engine } = makeEngine([], {
      readyTimeoutMs: 300,
      request: (async () => new Response('ok', { status: 200, headers: { server: 'other' } })) as typeof fetch
    })
    expect(await engine.warm()).toMatchObject({ ok: false })
  })

  test('켠 엔진의 번호를 적어 두고, 끄면 지운다', async () => {
    const pidFile = join(dir, 'speech-engine.pid')
    const { engine, launches } = makeEngine([], { pidFile })
    await engine.warm()
    expect(readFileSync(pidFile, 'utf8')).toBe('4321')
    launches[0].child.emit('exit', 1) // 엔진이 스스로 꺼짐
    expect(existsSync(pidFile)).toBe(false)
    await engine.warm()
    expect(existsSync(pidFile)).toBe(true)
    engine.close() // 앱을 끔
    expect(existsSync(pidFile)).toBe(false)
  })

  test('앱이 갑자기 꺼져 남은 엔진은 다음 실행 때 끈다 (실행 파일이 바로 우리 엔진일 때만)', async () => {
    const pidFile = join(dir, 'speech-engine.pid')
    const leftover = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
    const exited = new Promise((resolve) => leftover.once('exit', resolve))
    try {
      // 실제 Windows 조회: 그 번호는 node라서(우리 엔진이 아님) 건드리지 않는다.
      writeFileSync(pidFile, String(leftover.pid))
      expect(await stopLeftoverEngine(pidFile, exePath)).toBe(false)
      expect(existsSync(pidFile)).toBe(false)
      expect(leftover.exitCode).toBeNull()

      // 이름은 같아도 다른 폴더의 whisper-server(사용자가 따로 돌리는 것)는 건드리지 않는다.
      writeFileSync(pidFile, String(leftover.pid))
      expect(await stopLeftoverEngine(pidFile, exePath, async () => 'D:\\tools\\whisper-server.exe')).toBe(false)
      expect(leftover.exitCode).toBeNull()

      // 바로 우리 엔진 파일이면 끈다. (대소문자는 따지지 않는다)
      writeFileSync(pidFile, String(leftover.pid))
      expect(await stopLeftoverEngine(pidFile, exePath, async () => exePath.toUpperCase())).toBe(true)
      await exited
      expect(existsSync(pidFile)).toBe(false)
    } finally {
      leftover.kill()
    }

    // 적어 둔 파일이 없거나 엉뚱하면 아무것도 하지 않는다.
    expect(await stopLeftoverEngine(pidFile, exePath)).toBe(false)
    writeFileSync(pidFile, 'abc')
    expect(await stopLeftoverEngine(pidFile, exePath, async () => exePath)).toBe(false)
  })

  test('켜는 도중에는 "안 쓰면 끄기" 시계가 새 엔진을 끄지 않는다', async () => {
    // 실패로 시계가 맞춰진 뒤, 켜기가 시계보다 오래 걸려도 끝까지 켠다.
    rmSync(modelPath)
    const { engine, launches } = makeEngine([], { idleMs: 50 })
    await engine.warm()
    writeFileSync(modelPath, '')
    expect(await engine.warm()).toEqual({ ok: true, data: null }) // 준비 확인 두 번(약 300ms) > 50ms
    expect(launches[0].child.isKilled).toBe(false)
    engine.close()
  })

  test('앱을 끌 때 엔진을 끄고, 그 뒤에는 다시 켜지 않는다', async () => {
    const { engine, launches } = makeEngine()
    await engine.warm()
    engine.close()
    expect(launches[0].child.isKilled).toBe(true)
    expect(await engine.warm()).toMatchObject({ ok: false })
    expect(launches).toHaveLength(1)
  })
})
