// 새 버전 확인: 앱을 켤 때 한 번, 그 뒤로는 창을 다시 볼 때 하루에 두 번까지만. (계속 도는 타이머를 두지 않는다)
// 새 버전은 뒤에서 받아 두기만 하고, 바꾸는 것은 사용자가 눌렀을 때만 한다.
import type { UpdateState } from '../../shared/update'

export const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000
/** 확인하지 못했으면(켜자마자 인터넷이 아직 없음 등) 이만큼 뒤부터 다시 본다 */
export const RETRY_INTERVAL_MS = 30 * 60 * 1000

export interface Updater {
  /** 새 버전이 있으면 그 번호, 없으면 null */
  check(): Promise<string | null>
  /** 방금 찾은 새 버전을 받는다 (파일이 맞는지 확인까지) */
  download(): Promise<void>
  /** 받아 둔 설치 파일이 아직 있는지 (며칠 뒤에 누르면 백신이나 정리 프로그램이 지웠을 수 있다) */
  isDownloaded(): boolean
  /** 앱을 끄고, 받아 둔 버전을 설치한 뒤 다시 켠다 */
  install(): void
}

export interface UpdateManagerDeps {
  version: string
  /** 없으면 업데이트하지 않는다 (개발 중) */
  updater: Updater | null
  onChange(state: UpdateState): void
  /** 앱을 끈다 (저장과 정리를 거쳐 finishQuit이 불린다) */
  quit(): void
  now?(): number
}

export class UpdateManager {
  private state: UpdateState
  private nextCheckAt = Number.NEGATIVE_INFINITY
  private isInstalling = false

  constructor(private readonly deps: UpdateManagerDeps) {
    this.state = { status: deps.updater ? 'idle' : 'off', version: deps.version }
  }

  get(): UpdateState {
    return this.state
  }

  /** 본 지 오래됐을 때만 본다. (창을 볼 때마다 불러도 된다) */
  checkIfDue(): void {
    if (this.now() >= this.nextCheckAt) void this.check()
  }

  async check(): Promise<void> {
    const { updater } = this.deps
    if (!updater || ['checking', 'downloading', 'ready'].includes(this.state.status)) return
    this.nextCheckAt = this.now() + CHECK_INTERVAL_MS
    this.set({ status: 'checking' })
    try {
      const next = await updater.check()
      if (next === null) return this.set({ status: 'latest' })
      this.set({ status: 'downloading', next })
      await updater.download()
      this.set({ status: 'ready', next })
    } catch {
      // 인터넷이 끊긴 것이 대부분이라 따로 알리지 않는다. 설정 창에서만 보인다.
      this.fail()
    }
  }

  install(): void {
    if (this.state.status !== 'ready' || this.isInstalling) return
    // 끄기 전에 본다: 설치 파일이 없으면 앱만 꺼지고 다시 켜지지 않는다.
    if (!this.deps.updater?.isDownloaded()) return this.fail()
    this.isInstalling = true
    this.deps.quit()
  }

  /** 저장과 정리가 끝나 앱이 꺼질 차례에 부른다. 바꾸기로 했으면 설치하고(참), 아니면 아무것도 하지 않는다(거짓). */
  finishQuit(): boolean {
    if (!this.isInstalling || !this.deps.updater) return false
    this.deps.updater.install()
    return true
  }

  private fail(): void {
    this.nextCheckAt = this.now() + RETRY_INTERVAL_MS
    this.set({ status: 'failed' })
  }

  private set(change: Omit<UpdateState, 'version'>): void {
    this.state = { version: this.deps.version, ...change }
    this.deps.onChange(this.state)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}
