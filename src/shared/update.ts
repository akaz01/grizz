// 자동 업데이트의 상태 (메인이 알려 주고 화면은 보여 주기만 한다)

/**
 * off: 업데이트하지 않는 실행(개발 중) · idle: 아직 보지 않음 · checking: 새 버전이 있는지 보는 중 · latest: 최신
 * downloading: 받는 중 · ready: 다 받음(다시 켜면 바뀐다) · failed: 보거나 받지 못함
 */
export type UpdateStatus = 'off' | 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'failed'

export interface UpdateState {
  status: UpdateStatus
  /** 지금 버전 */
  version: string
  /** 받는 중이거나 받아 둔 새 버전 */
  next?: string
}

export interface UpdateApi {
  get(): Promise<UpdateState | null>
  /** 새 버전이 있는지 지금 본다. 있으면 받는다. */
  check(): void
  /** 받아 둔 새 버전으로 바꾸고 다시 켠다. (저장과 정리를 마친 뒤) */
  install(): void
  onChanged(listener: (state: UpdateState) => void): () => void
}
