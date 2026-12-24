// 파일을 보고 있는 동안만 그 프로젝트 폴더를 지켜보다가, 바뀐 파일을 화면에 알린다. (AI가 만든 결과를 바로 보게)
// Windows가 바뀐 순간에만 알려 주므로 가만히 있을 때는 드는 일이 없다. 한꺼번에 많이 바뀌면 모아서 한 번만 알린다.
import { realpathSync, statSync, watch, type FSWatcher } from 'node:fs'

/** 이만큼 조용해지면 알린다 (저장하는 도중의 반쪽 파일을 읽지 않게) */
export const QUIET_MS = 500
/** 계속 바뀌고 있어도 이만큼 지나면 한 번 알린다 (개발 서버가 기록을 끝없이 쓰는 폴더 등) */
export const LONGEST_WAIT_MS = 3000
/** 하나하나 적어 보내는 최대 수. 넘으면 null(많이 바뀜) */
const MAX_PATHS = 200
/** 사람이 볼 일이 없고 끊임없이 바뀌는 폴더 */
const IGNORED = /(^|\/)(node_modules|\.git|\.multiterm|__pycache__|\.venv|\.next|\.cache|target)(\/|$)/

/** onEnd: 폴더가 지워지거나 연결이 끊겨 더 지켜볼 수 없게 됐을 때 */
export type Watch = (root: string, onChange: (path: string | null) => void, onEnd: () => void) => Pick<FSWatcher, 'close'>

/** 같은 폴더인지 견줄 번호 (이름을 바꾸고 같은 이름으로 새로 만들면 달라진다) */
function folderId(root: string): string | null {
  try {
    const { dev, ino } = statSync(root, { bigint: true })
    return `${dev}:${ino}`
  } catch {
    return null
  }
}

/** 실제로 지켜보기. 짧은 이름(8.3)이 섞인 경로를 지켜보면 프로그램이 죽을 수 있어 긴 실제 경로로 바꾼다. */
const watchFolder: Watch = (root, onChange, onEnd) => {
  const watcher = watch(realpathSync.native(root), { recursive: true, persistent: false }, (_event, name) => onChange(name))
  watcher.on('error', onEnd)
  return watcher
}

export class FolderWatch {
  private current: { root: string; id: string | null; watcher: Pick<FSWatcher, 'close'> } | null = null
  private changed: Set<string> | null = new Set()
  private timer: ReturnType<typeof setTimeout> | null = null
  private firstAt = 0

  constructor(
    private readonly onTouched: (root: string, paths: string[] | null) => void,
    private readonly start: Watch = watchFolder,
    private readonly idOf: (root: string) => string | null = folderId
  ) {}

  /** 이 폴더를 지켜본다. null이면 그만둔다. 한 번에 하나만 (화면에 보이는 프로젝트는 하나다) */
  follow(root: string | null): void {
    const id = root === null ? null : this.idOf(root)
    if (this.current?.root === root && this.current?.id === id) return
    this.stop()
    if (root === null) return
    try {
      this.current = { root, id, watcher: this.start(root, (path) => this.note(path), () => this.stop()) }
    } catch {
      // 지켜볼 수 없는 폴더(권한, 네트워크 드라이브 등): 창으로 돌아올 때 새로 읽는 것으로 충분하다
      this.current = null
    }
  }

  stop(): void {
    this.current?.watcher.close()
    this.current = null
    this.clear()
  }

  private clear(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.changed = new Set()
  }

  private note(raw: string | null): void {
    const path = raw?.replaceAll('\\', '/') ?? null
    if (path !== null && IGNORED.test(path)) return
    if (path === null) this.changed = null
    this.changed?.add(path as string)
    if (this.changed && this.changed.size > MAX_PATHS) this.changed = null
    const now = Date.now()
    if (!this.timer) this.firstAt = now
    else clearTimeout(this.timer)
    this.timer = setTimeout(() => this.report(), Math.max(0, Math.min(QUIET_MS, this.firstAt + LONGEST_WAIT_MS - now)))
  }

  private report(): void {
    const paths = this.changed && [...this.changed]
    this.clear()
    if (this.current) this.onTouched(this.current.root, paths)
  }
}
