// 앱을 끌 때: 저장을 마치고 셸들이 실제로 끝날 때까지 잠깐 기다린 뒤 끈다. (자식 프로세스가 남지 않게)
// 정리 하나가 영영 끝나지 않아도 화면 없는 앱이 남지 않게, 기다리는 시간에 한도를 둔다.

/** 정리를 기다리는 한도. 보통은 2초 안에 끝난다. */
export const CLEANUP_LIMIT_MS = 10_000
/** 끄라고 한 뒤에도 이만큼 안 꺼지면(멈춘 화면이 닫히지 않는 등) 묻지 않고 끈다 */
export const FORCE_EXIT_AFTER_MS = 10_000

export interface QuittingApp {
  on(name: 'before-quit', listener: (event: { preventDefault(): void }) => void): unknown
  quit(): void
  exit(code: number): void
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * stops: 바로 끝나는 멈추기. 하나가 오류를 내도 나머지와 저장은 그대로 한다.
 * save: 저장처럼 기다려야 하는 일 (다 멈춘 뒤에 시작한다: 멈추면서 생긴 변경까지 저장하게)
 * finish: 정리가 끝난 뒤 실제로 끄는 일 (새 버전으로 바꾸기로 했으면 설치를 시작하고 끈다). 더 오래 걸리는 일이면 기다릴 한도(ms)를 돌려준다
 */
export function quitAfterCleanup(
  app: QuittingApp,
  stops: readonly (() => void)[],
  save: () => Promise<unknown>[],
  finish: () => number | void = () => app.quit()
): void {
  let isStarted = false
  let isCleanedUp = false
  async function run(): Promise<void> {
    try {
      for (const stop of stops) {
        try {
          stop()
        } catch {
          // 어차피 끄는 중이다. 저장까지 막지 않게 넘어간다.
        }
      }
      await Promise.race([Promise.allSettled(save()), wait(CLEANUP_LIMIT_MS)])
    } finally {
      isCleanedUp = true
      let limit = FORCE_EXIT_AFTER_MS
      try {
        limit = finish() ?? FORCE_EXIT_AFTER_MS
      } finally {
        // 마무리가 오류를 내거나 앱을 끄지 못해도 꺼지게 한다.
        setTimeout(() => app.exit(0), limit)
      }
    }
  }
  app.on('before-quit', (event) => {
    if (isCleanedUp) return
    event.preventDefault()
    if (isStarted) return
    isStarted = true
    // 정리를 시작하다 난 오류로 끄기가 막히지 않게 한다. (끄기는 finally에서 이미 했다)
    run().catch(() => {})
  })
}
