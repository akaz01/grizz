// 작업판 저장: 짧게 묶어 저장하고, 실패하면 버리지 않고 다시 저장한다. (끝난 일이 다시 켠 뒤 "멈춤"으로 돌아가지 않게)
const SAVE_DELAY_MS = 300

export class RunSaver {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** 저장하지 못한 지휘 (다음 변경·정기 확인·앱을 끌 때 다시 저장한다) */
  private readonly unsaved = new Set<string>()
  /** 지휘마다 저장을 한 번에 하나씩 (같은 파일을 겹쳐 쓰지 않게) */
  private readonly saving = new Map<string, Promise<void>>()

  /** write: 그 지휘의 지금 모습을 파일에 쓴다. 못 쓰면 오류를 던진다 */
  constructor(private readonly write: (runId: string) => Promise<void>) {}

  schedule(runId: string): void {
    if (this.timers.has(runId)) return
    const timer = setTimeout(() => {
      this.timers.delete(runId)
      void this.save(runId)
    }, SAVE_DELAY_MS)
    timer.unref?.()
    this.timers.set(runId, timer)
  }

  /** 저장하지 못한 것이 있으면 다시 저장한다. */
  retry(): void {
    for (const runId of this.unsaved) void this.save(runId)
  }

  /** 예약한 저장·못 한 저장을 바로 하고, 쓰는 중인 것까지 끝날 때까지 기다린다. */
  async flush(): Promise<void> {
    const pending = new Set([...this.timers.keys(), ...this.unsaved])
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    for (const runId of pending) void this.save(runId)
    await Promise.all(this.saving.values())
  }

  private save(runId: string): Promise<void> {
    const next = (this.saving.get(runId) ?? Promise.resolve()).then(async () => {
      try {
        await this.write(runId)
        this.unsaved.delete(runId)
      } catch {
        this.unsaved.add(runId)
      }
    })
    this.saving.set(runId, next)
    return next
  }
}
