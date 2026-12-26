// 받아쓰기 모델(약 574MB)을 처음 쓸 때 내려받는다. (설치 파일에는 넣지 않는다)
// - 끊기면 받은 데까지 .part로 남겨 두고, 다음에 이어받는다.
// - 다 받으면 크기와 지문(SHA256)이 맞는지 확인한 뒤에야 모델 자리로 옮긴다. (깨진·바뀐 파일은 쓰지 않는다)
// - 어떤 실패에도 멈춰 있지 않고 결과(쉬운 안내)를 돌려준다.
import { IS_MAC } from '../../shared/platform'
import { createHash, type Hash } from 'node:crypto'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { mkdir, open, rename, rm, statfs } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Result } from '../../shared/ipc'
import type { SpeechModelProgress } from '../../shared/speech'
import { t } from '../../shared/i18n'

/** whisper.cpp 공식 모델 저장소의 large-v3-turbo q5_0 (7-1단계에서 이 파일로 비교·확인했다) */
export const MODEL_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin'
export const MODEL_SHA256 = '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2'
export const MODEL_BYTES = 574_041_195
/** 디스크에 모델 말고도 이만큼은 남겨 둔다 */
const SPARE_BYTES = 200 * 1024 * 1024
/** 진행률을 알리는 간격 */
const PROGRESS_MS = 250
/** 이만큼 동안 데이터가 한 조각도 오지 않으면 멈춘다 (연결만 살아 있고 멈춘 경우) */
const STALL_MS = 30_000
/** 모델 자리로 옮기기를 다시 해 보는 횟수·간격 (백신이 막 받은 파일을 검사하느라 붙잡고 있을 수 있다) */
const INSTALL_TRIES = 3
const INSTALL_RETRY_MS = 1_000

export interface ModelSource {
  url: string
  sha256: string
  bytes: number
}

export interface ModelDownloaderOptions {
  modelPath: string
  /** 진행률 (받는 중 250ms마다, 끝나면 null) */
  onProgress: (progress: SpeechModelProgress | null) => void
  source?: ModelSource
  /** 시험·Electron net.fetch(프록시 설정을 따름)로 바꿔 끼운다 */
  request?: typeof fetch
  /** 그 폴더가 있는 디스크의 남은 공간 (바이트) */
  freeBytes?: (dir: string) => Promise<number>
  /** 시험용 시간 */
  stallMs?: number
  installRetryMs?: number
}

type Failure = { ok: false; error: string }
const fail = (error: string): Failure => ({ ok: false, error })
const mb = (bytes: number): number => Math.round(bytes / 1024 / 1024)
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** 파일·디스크 오류 코드 (네트워크 오류와 구분해 알맞은 안내를 하려고) */
const FILE_ERROR_CODES = new Set(['ENOSPC', 'EPERM', 'EACCES', 'EBUSY', 'EROFS', 'ENOENT', 'EMFILE', 'EISDIR', 'ENOTDIR', 'EEXIST'])

function fileErrorCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && FILE_ERROR_CODES.has(code) ? code : null
}

/** 사용자에게는 우리말로만 알린다. (영어 오류 코드는 보여 주지 않는다) */
function fileErrorText(code: string): string {
  if (code === 'ENOSPC') return t('디스크 공간이 모자라서 멈췄어요. 공간을 비운 뒤 다시 누르면 이어서 받아요.')
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
    return IS_MAC ? t('모델 파일에 쓸 수 없어요. 잠시 뒤 다시 눌러 주세요.') : t('모델 파일에 쓸 수 없어요. 백신 프로그램이 막고 있지 않은지 확인하고 다시 눌러 주세요.')
  }
  return t('모델 파일을 저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.')
}

async function diskFreeBytes(dir: string): Promise<number> {
  const stats = await statfs(dir)
  return stats.bavail * stats.bsize
}

function sizeOf(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

async function hashFile(path: string, hash: Hash = createHash('sha256')): Promise<Hash> {
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash
}

export class ModelDownloader {
  private running: Promise<Result<null>> | null = null
  private abort: AbortController | null = null
  private progress: SpeechModelProgress | null = null
  private readonly source: ModelSource
  private readonly request: typeof fetch
  private readonly freeBytes: (dir: string) => Promise<number>

  constructor(private readonly options: ModelDownloaderOptions) {
    this.source = options.source ?? { url: MODEL_URL, sha256: MODEL_SHA256, bytes: MODEL_BYTES }
    this.request = options.request ?? fetch
    this.freeBytes = options.freeBytes ?? diskFreeBytes
  }

  get partPath(): string {
    return `${this.options.modelPath}.part`
  }

  /** 모델이 제자리에 있는지 (크기까지 맞아야 한다) */
  isInstalled(): boolean {
    return existsSync(this.options.modelPath) && sizeOf(this.options.modelPath) === this.source.bytes
  }

  /** 받는 중이면 진행률 */
  currentProgress(): SpeechModelProgress | null {
    return this.progress
  }

  /** 내려받기를 시작한다. 이미 받는 중이면 그 결과를 함께 기다린다. */
  download(): Promise<Result<null>> {
    if (this.isInstalled()) return Promise.resolve({ ok: true, data: null })
    if (!this.running) {
      const abort = new AbortController()
      this.abort = abort
      this.running = this.run(abort)
        .catch((error: unknown): Failure => {
          const code = fileErrorCode(error)
          return fail(code ? fileErrorText(code) : t('모델을 내려받지 못했어요. 잠시 뒤 다시 눌러 주세요.'))
        })
        .finally(() => {
          // 어떤 길로 끝나도 남은 네트워크 연결을 정리한다. (성공한 뒤에 불러도 해가 없다)
          abort.abort()
          this.running = null
          this.abort = null
          this.setProgress(null)
        })
    }
    return this.running
  }

  /** 멈춘다. 받은 데까지는 남겨 두어 다음에 이어받는다. */
  cancel(): void {
    this.abort?.abort()
  }

  private setProgress(progress: SpeechModelProgress | null): void {
    this.progress = progress
    this.options.onProgress(progress)
  }

  private async run(abort: AbortController): Promise<Result<null>> {
    const { bytes } = this.source
    await mkdir(dirname(this.options.modelPath), { recursive: true })
    let have = sizeOf(this.partPath)
    if (have > bytes) {
      await rm(this.partPath, { force: true })
      have = 0
    }
    // 누르자마자 진행 표시를 띄운다. (연결을 기다리는 동안에도 멈출 수 있게)
    this.setProgress({ received: have, total: bytes })
    // 지난번에 다 받고 옮기지 못한 조각이면, 받지 않고 확인만 한다.
    if (have === bytes) {
      if ((await hashFile(this.partPath)).digest('hex') === this.source.sha256) return this.install()
      await rm(this.partPath, { force: true })
      have = 0
    }
    const short = await this.lackOfSpace(bytes - have)
    if (short) return short
    // 이어받기가 맞지 않으면(416·다른 시작점) 조각을 지우고 처음부터 한 번 더 받는다.
    const first = await this.fetchFrom(have, abort)
    if (first !== 'restart') return first
    await rm(this.partPath, { force: true })
    const shortAgain = await this.lackOfSpace(bytes)
    if (shortAgain) return shortAgain
    const second = await this.fetchFrom(0, abort)
    return second === 'restart' ? fail(t('모델을 내려받지 못했어요. (서버가 이어받기를 받아 주지 않아요)')) : second
  }

  /** 앞으로 받을 양만큼 디스크 공간이 없으면 그 안내 (있으면 null) */
  private async lackOfSpace(remaining: number): Promise<Failure | null> {
    const free = await this.freeBytes(dirname(this.options.modelPath)).catch(() => Number.POSITIVE_INFINITY)
    if (free >= remaining + SPARE_BYTES) return null
    return fail(t('디스크 공간이 모자라요. {0}MB가 필요한데 {1}MB 남았어요.', mb(remaining + SPARE_BYTES), mb(free)))
  }

  /** have 바이트 다음부터 받는다. 이어받기가 맞지 않으면 'restart'. */
  private async fetchFrom(have: number, abort: AbortController): Promise<Result<null> | 'restart'> {
    const { bytes, sha256, url } = this.source
    let response: Response
    try {
      response = await this.request(url, { headers: have > 0 ? { Range: `bytes=${have}-` } : {}, signal: abort.signal })
    } catch {
      return fail(abort.signal.aborted ? t('내려받기를 멈췄어요. 다시 누르면 이어서 받아요.') : t('인터넷에 연결하지 못했어요. 연결을 확인하고 다시 눌러 주세요.'))
    }
    let start = have
    if (response.status === 200) {
      start = 0
      // 이어받기 대신 처음부터 보내면, 전체를 받을 공간이 있는지 다시 본다.
      const short = have > 0 ? await this.lackOfSpace(bytes) : null
      if (short) {
        await response.body?.cancel().catch(() => undefined)
        return short
      }
    } else if (response.status === 416 && have > 0) return 'restart'
    else if (response.status !== 206) return fail(t('모델을 내려받지 못했어요. (서버 응답 {0})', response.status))
    // 206인데 다른 곳부터 보내면 이어 붙이지 않는다.
    if (response.status === 206 && !response.headers.get('content-range')?.startsWith(`bytes ${have}-`)) {
      await response.body?.cancel().catch(() => undefined)
      return have > 0 ? 'restart' : fail(t('모델을 내려받지 못했어요. (서버 응답이 이상해요)'))
    }
    if (!response.body) return fail(t('모델을 내려받지 못했어요. (내용이 비어 있어요)'))

    const hash = start > 0 ? await hashFile(this.partPath) : createHash('sha256')
    const file = await open(this.partPath, start > 0 ? 'a' : 'w')
    let received = start
    let lastReport = 0
    let isStalled = false
    let stallTimer: ReturnType<typeof setTimeout> | null = null
    const watchStall = (): void => {
      if (stallTimer) clearTimeout(stallTimer)
      stallTimer = setTimeout(() => {
        isStalled = true
        abort.abort()
      }, this.options.stallMs ?? STALL_MS)
    }
    this.setProgress({ received, total: bytes })
    try {
      watchStall()
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        watchStall()
        received += chunk.length
        if (received > bytes) throw new Error('too-big')
        hash.update(chunk)
        await file.write(chunk)
        if (Date.now() - lastReport >= PROGRESS_MS) {
          lastReport = Date.now()
          this.setProgress({ received, total: bytes })
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'too-big') {
        await file.close()
        await rm(this.partPath, { force: true })
        return fail(t('내려받은 파일이 예상보다 커요. 다시 내려받아 주세요.'))
      }
      const code = fileErrorCode(error)
      if (code) return fail(fileErrorText(code))
      // 받은 데까지는 남겨 둔다. (다음에 이어받기)
      if (isStalled) return fail(t('인터넷 응답이 없어서 멈췄어요. 다시 누르면 이어서 받아요.'))
      return fail(abort.signal.aborted ? t('내려받기를 멈췄어요. 다시 누르면 이어서 받아요.') : t('연결이 끊겨서 멈췄어요. 다시 누르면 이어서 받아요.'))
    } finally {
      if (stallTimer) clearTimeout(stallTimer)
      await file.close().catch(() => undefined)
    }
    // 서버가 일찍 끝냈으면 받은 데까지 남겨 두고 이어받게 한다.
    if (received < bytes) return fail(t('연결이 끊겨서 멈췄어요. 다시 누르면 이어서 받아요.'))
    if (hash.digest('hex') !== sha256) {
      await rm(this.partPath, { force: true })
      return fail(t('내려받은 파일이 손상됐어요. 다시 내려받아 주세요.'))
    }
    return this.install()
  }

  /** 확인이 끝난 조각을 모델 자리로 옮긴다. */
  private async install(): Promise<Result<null>> {
    for (let attempt = 1; ; attempt++) {
      try {
        await rename(this.partPath, this.options.modelPath)
        return { ok: true, data: null }
      } catch (error) {
        if (attempt >= INSTALL_TRIES) {
          const code = fileErrorCode(error)
          return fail(
            code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
              ? IS_MAC ? t('모델 파일에 쓸 수 없어요. 잠시 뒤 다시 눌러 주세요.') : t('받은 모델을 제자리에 두지 못했어요. 백신 프로그램이 검사 중일 수 있어요. 잠시 뒤 다시 눌러 주세요.')
              : t('받은 모델을 제자리에 두지 못했어요. 잠시 뒤 다시 눌러 주세요.')
          )
        }
        await sleep(this.options.installRetryMs ?? INSTALL_RETRY_MS)
      }
    }
  }
}
