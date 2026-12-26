// 내 컴퓨터에서 도는 받아쓰기 엔진(whisper.cpp의 whisper-server)을 켜고, 녹음을 보내 글로 받는다.
// 모델(약 570MB)은 처음 쓸 때 메모리에 올리고, 한동안 안 쓰면 엔진을 꺼서 메모리를 돌려준다.
import { IS_MAC } from '../../shared/platform'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { basename, dirname, join, resolve as resolvePath } from 'node:path'
import type { Result } from '../../shared/ipc'
import { SPEECH_MODEL_MISSING } from '../../shared/speech'
import { audioContextFor, cleanTranscript, encodeWav, isNearlySilent, splitAtQuiet } from './audio'
import { type Language, t } from '../../shared/i18n'

/** 마지막으로 쓴 뒤 이만큼 지나면 엔진을 끈다 */
const IDLE_MS = 5 * 60_000
/** 모델을 다 올릴 때까지 기다리는 최대 시간 (보통 1초, 디스크가 느리면 더) */
const READY_TIMEOUT_MS = 60_000
const READY_POLL_MS = 150
const REQUEST_TIMEOUT_MS = 60_000
/**
 * 받아쓰기 용어 힌트: 바이브 코딩에서 자주 하는 말을 미리 알려 준다.
 * 명령 문장이 아닌 낱말 목록이다: 엔진이 조용한 소리에 힌트를 베껴 써도 명령이 되지 않게.
 * (측정 2026-12-03, 한국어 문장 6개: 틀린 글자 20.8% → 8.7%)
 */
export const SPEECH_VOCABULARY_HINT: Record<Language, string> = {
  ko: 'Claude, Codex, npm, git, 깃허브, 커밋, 푸시, 리액트, 컴포넌트, 테스트, 에러, 버튼, 페이지, 화면, 파일',
  en: 'Claude, Codex, npm, git, GitHub, commit, push, React, component, test, error, button, page, screen, file'
}
/** 스레드는 코어의 절반, 많아도 8개 (빠른·느린 코어가 섞인 CPU에서 16개는 오히려 느렸다) */
const MAX_THREADS = 8

export function defaultThreads(cpuCount: number): number {
  return Math.max(1, Math.min(MAX_THREADS, Math.floor(cpuCount / 2)))
}

export interface WhisperEngineOptions {
  exePath: string
  modelPath: string
  threads: number
  /** 받아쓸 말의 언어 (화면 언어를 따른다. 없으면 한국어) */
  language?: () => Language
  idleMs?: number
  readyTimeoutMs?: number
  /** 시험용: 엔진 실행·HTTP 요청·빈 포트 찾기를 바꿔 끼운다 */
  launch?: (exe: string, args: string[], cwd: string) => ChildProcess
  request?: typeof fetch
  findPort?: () => Promise<number>
  /** 켠 엔진의 프로세스 번호를 적어 둘 파일 (앱이 갑자기 꺼져 엔진이 남으면 다음 실행 때 찾아 끈다) */
  pidFile?: string
}

/** Windows PowerShell (전체 경로로 부른다: 현재 폴더의 같은 이름 파일이 대신 실행되지 않게) */
const POWERSHELL = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

/** 프로세스 번호의 실행 파일 전체 경로 (없거나 알 수 없으면 null) */
function executablePathOf(pid: number): Promise<string | null> {
  if (IS_MAC) {
    return new Promise((resolve) => execFile('/bin/ps', ['-p', String(pid), '-o', 'comm='], { timeout: 15_000 }, (error, stdout) => resolve(error ? null : stdout.trim() || null)))
  }
  const query = `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').ExecutablePath`
  return new Promise((resolve) => {
    execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', query], { windowsHide: true, timeout: 15_000 }, (error, stdout) => {
      const path = stdout?.trim()
      resolve(error || !path ? null : path)
    })
  })
}

/**
 * 앱이 지난번에 갑자기 꺼져(강제 종료 등) 남은 엔진이 있으면 끈다. (메모리 600MB를 쥔 채 남지 않게)
 * 적어 둔 번호의 프로세스가 아직 살아 있고, 그 실행 파일이 바로 우리 엔진 파일일 때만 끈다.
 * (같은 이름의 whisper-server를 따로 돌리는 다른 프로그램은 건드리지 않는다)
 */
export async function stopLeftoverEngine(
  pidFile: string,
  exePath: string,
  pathOf: (pid: number) => Promise<string | null> = executablePathOf
): Promise<boolean> {
  let pid: number
  try {
    pid = Number.parseInt(readFileSync(pidFile, 'utf8'), 10)
  } catch {
    return false
  }
  rmSync(pidFile, { force: true })
  if (!Number.isInteger(pid) || pid <= 0) return false
  const running = await pathOf(pid)
  if (!running || resolvePath(running).toLowerCase() !== resolvePath(exePath).toLowerCase()) return false
  try {
    process.kill(pid)
    return true
  } catch {
    return false
  }
}

function launchEngine(exe: string, args: string[], cwd: string): ChildProcess {
  return spawn(exe, args, { cwd, windowsHide: true, stdio: 'ignore' })
}

/** 내 컴퓨터 안에서만 쓰는 빈 포트 번호 */
function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => (port ? resolve(port) : reject(new Error(t('빈 포트를 찾지 못했어요')))))
    })
  })
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export class WhisperEngine {
  private child: ChildProcess | null = null
  /** 엔진 주소: http://127.0.0.1:포트/무작위경로 (경로를 모르는 다른 프로그램은 엔진을 쓸 수 없다) */
  private base = ''
  private ready: Promise<Result<null>> | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  /** 받아쓰기는 한 번에 하나씩 (엔진 하나가 차례로 처리) */
  private queue: Promise<unknown> = Promise.resolve()
  private isClosed = false
  private readonly launch: NonNullable<WhisperEngineOptions['launch']>
  private readonly request: typeof fetch
  private readonly findPort: () => Promise<number>

  constructor(private readonly options: WhisperEngineOptions) {
    this.launch = options.launch ?? launchEngine
    this.request = options.request ?? fetch
    this.findPort = options.findPort ?? findFreePort
  }

  get isRunning(): boolean {
    return this.child !== null
  }

  /** F2를 누르는 순간 부른다: 말하는 동안 모델을 올려 둔다. */
  async warm(): Promise<Result<null>> {
    const started = await this.ensureStarted()
    // "안 쓰면 끄기" 시계는 켜기에 성공한 뒤에 맞춘다. (켜는 도중에 꺼 버리지 않게)
    if (started.ok) this.touch()
    return started
  }

  /** 녹음(16kHz 16비트)을 글로 바꾼다. 앞의 받아쓰기가 끝난 뒤 차례로 한다. */
  transcribe(samples: Int16Array): Promise<Result<string>> {
    const job = this.queue.then(() => this.transcribeNow(samples))
    this.queue = job.catch(() => undefined)
    return job
  }

  /** 앱을 끌 때: 엔진을 끄고 다시 켜지 않는다. */
  close(): void {
    this.isClosed = true
    this.stop()
  }

  private async transcribeNow(samples: Int16Array): Promise<Result<string>> {
    const started = await this.ensureStarted()
    if (!started.ok) return started
    const base = this.base
    // 받아쓰는 도중에 언어를 바꿔도 한 녹음은 같은 언어로 끝낸다.
    const language = this.options.language?.() ?? 'ko'
    try {
      const texts: string[] = []
      for (const piece of splitAtQuiet(samples)) {
        // 조용한 조각(말을 마치고 쉬다가 손을 뗀 끝부분 등)은 보내지 않는다: 엔진이 없는 말이나 힌트를 지어내기 쉽다.
        if (isNearlySilent(piece)) continue
        // 조각마다 시계를 다시 맞춘다. (느린 PC에서 긴 녹음을 받아쓰는 도중에 꺼지지 않게)
        this.touch()
        texts.push(await this.ask(base, piece, language))
      }
      return { ok: true, data: cleanTranscript(texts, SPEECH_VOCABULARY_HINT[language]) }
    } catch (error) {
      return fail(t('받아쓰지 못했어요. ({0})', reasonOf(error)))
    } finally {
      this.touch()
    }
  }

  private async ask(base: string, piece: Int16Array, language: Language): Promise<string> {
    const form = new FormData()
    form.append('temperature', '0.0')
    form.append('response_format', 'json')
    form.append('language', language)
    form.append('audio_ctx', String(audioContextFor(piece.length)))
    form.append('prompt', SPEECH_VOCABULARY_HINT[language])
    form.append('file', new Blob([new Uint8Array(encodeWav(piece))], { type: 'audio/wav' }), 'speech.wav')
    const response = await this.request(`${base}/inference`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    if (!response.ok) throw new Error(t('엔진 응답 {0}', response.status))
    const text = ((await response.json()) as { text?: unknown }).text
    if (typeof text !== 'string') throw new Error(t('엔진 응답의 모양이 달라요'))
    return text
  }

  private ensureStarted(): Promise<Result<null>> {
    if (this.isClosed) return Promise.resolve(fail(t('앱을 끄는 중이에요.')))
    if (this.ready) return this.ready
    const ready = this.start()
    this.ready = ready
    // 실패는 기억하지 않는다. (모델을 나중에 넣거나 잠깐의 문제였으면 다음에 누를 때 다시 켠다)
    void ready.then((result) => {
      if (!result.ok && this.ready === ready) this.ready = null
    })
    return ready
  }

  private missingFile(): string | null {
    if (!existsSync(this.options.exePath)) return t('음성 엔진 파일이 없어요. Grizz를 다시 설치해 주세요.')
    if (!existsSync(this.options.modelPath)) return SPEECH_MODEL_MISSING
    return null
  }

  private async start(): Promise<Result<null>> {
    const missing = this.missingFile()
    if (missing) return fail(missing)
    // 켜는 동안에는 "안 쓰면 끄기" 시계가 새 엔진을 끄지 않게 멈춰 둔다.
    this.clearIdle()
    let child: ChildProcess
    let base: string
    try {
      const port = await this.findPort()
      // 켤 때마다 새로 만드는 비밀 경로. 이 경로를 모르는 다른 프로그램·웹페이지는 엔진을 쓰거나 모델을 바꿀 수 없다.
      const secretPath = `/${randomBytes(16).toString('hex')}`
      base = `http://127.0.0.1:${port}${secretPath}`
      const { exePath, modelPath, threads } = this.options
      // 경로에 한글이 있으면 엔진이 그냥 꺼진다 (Windows 글자표 문제).
      // 그래서 모델 폴더에서 실행하고 모델 파일 이름(영어)만 넘긴다.
      // 계산 창(-ac)은 엔진 전체에 고정하지 않고 요청마다 녹음 길이에 맞춰 준다. (audioContextFor)
      const args = ['-m', basename(modelPath), '-l', 'ko', '-t', String(threads)]
      const network = ['--host', '127.0.0.1', '--port', String(port), '--request-path', secretPath]
      child = this.launch(exePath, [...args, ...network], dirname(modelPath))
    } catch (error) {
      return fail(t('음성 엔진을 켜지 못했어요. ({0})', reasonOf(error)))
    }
    this.child = child
    this.base = base
    this.writePid(child.pid)
    let isGone = false
    const forget = (): void => {
      isGone = true
      if (this.child !== child) return
      this.child = null
      this.ready = null
      this.clearIdle()
      this.writePid(undefined)
    }
    child.once('exit', forget)
    child.once('error', forget)
    if (await this.waitUntilReady(base, () => isGone)) return { ok: true, data: null }
    if (!isGone) child.kill()
    forget()
    return fail(t('음성 엔진을 켜지 못했어요. 잠시 뒤 다시 눌러 주세요.'))
  }

  /** 엔진 번호를 적어 두거나(켤 때) 지운다(꺼질 때). 적지 못해도 받아쓰기는 그대로 한다. */
  private writePid(pid: number | undefined): void {
    const file = this.options.pidFile
    if (!file) return
    try {
      if (pid) writeFileSync(file, String(pid))
      else rmSync(file, { force: true })
    } catch {
      // 남은 엔진 정리를 못 할 뿐이다
    }
  }

  private async waitUntilReady(base: string, isGone: () => boolean): Promise<boolean> {
    const deadline = Date.now() + (this.options.readyTimeoutMs ?? READY_TIMEOUT_MS)
    while (!isGone() && !this.isClosed && Date.now() < deadline) {
      try {
        const response = await this.request(`${base}/`, { signal: AbortSignal.timeout(1_000) })
        // 빈 포트를 찾은 뒤 다른 프로그램이 그 포트를 먼저 차지했으면, 그쪽에 녹음을 보내지 않는다.
        if (response.ok && response.headers.get('server') === 'whisper.cpp') return true
      } catch {
        // 아직 모델을 올리는 중
      }
      await sleep(READY_POLL_MS)
    }
    return false
  }

  /** 쓸 때마다 "안 쓰면 끄기" 시계를 다시 맞춘다. */
  private touch(): void {
    this.clearIdle()
    this.idleTimer = setTimeout(() => this.stop(), this.options.idleMs ?? IDLE_MS)
    this.idleTimer.unref?.()
  }

  private clearIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  private stop(): void {
    this.clearIdle()
    const child = this.child
    this.child = null
    this.ready = null
    if (child) this.writePid(undefined)
    child?.kill()
  }
}
