// 어느 화면이 어느 셸의 주인인지 기억하고, 화면이 사라지면 그 셸들을 정리한다.
import type { WebContents } from 'electron'

const RELOAD_COOLDOWN_MS = 30_000

export class PtyOwnership {
  private lastReload = 0
  private readonly ownerOf = new Map<string, WebContents>()
  private readonly ptysOf = new Map<WebContents, Set<string>>()
  private readonly watched = new WeakSet<WebContents>()
  // 새로 고침할 때마다 1씩 오른다. 만드는 도중에 새로 고침되었는지 알아내는 데 쓴다.
  private readonly generations = new WeakMap<WebContents, number>()

  constructor(private readonly kill: (id: string) => void) {}

  generationOf(contents: WebContents): number {
    return this.generations.get(contents) ?? 0
  }

  owner(id: string): WebContents | undefined {
    return this.ownerOf.get(id)
  }

  track(contents: WebContents, id: string): void {
    this.watch(contents)
    this.ownerOf.set(id, contents)
    const owned = this.ptysOf.get(contents) ?? new Set<string>()
    owned.add(id)
    this.ptysOf.set(contents, owned)
  }

  release(id: string): void {
    const owner = this.ownerOf.get(id)
    this.ownerOf.delete(id)
    if (owner) this.ptysOf.get(owner)?.delete(id)
  }

  private releaseAll(contents: WebContents): void {
    this.generations.set(contents, this.generationOf(contents) + 1)
    for (const id of [...(this.ptysOf.get(contents) ?? [])]) {
      this.kill(id)
      this.ownerOf.delete(id)
    }
    this.ptysOf.delete(contents)
  }

  /** 화면마다 한 번만 정리 신호를 연결한다. (셸마다 연결하면 리스너가 계속 쌓인다) */
  private watch(contents: WebContents): void {
    if (this.watched.has(contents)) return
    this.watched.add(contents)
    contents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) this.releaseAll(contents)
    })
    contents.on('render-process-gone', (_event, details) => {
      this.releaseAll(contents)
      // 화면이 죽으면 빈 창만 남지 않도록 다시 불러온다. (계속 죽는 경우를 막기 위해 30초에 한 번만)
      const now = Date.now()
      if (details.reason !== 'clean-exit' && now - this.lastReload > RELOAD_COOLDOWN_MS && !contents.isDestroyed()) {
        this.lastReload = now
        contents.reload()
      }
    })
    contents.once('destroyed', () => this.releaseAll(contents))
  }
}
