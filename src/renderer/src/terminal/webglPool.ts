// 그래픽 가속(WebGL)을 쓰는 터미널 수를 관리한다.
// 브라우저는 한 화면에서 WebGL을 약 16개까지만 쓸 수 있어서, 넘치면 오래된 것이 갑자기 끊긴다.
// 그래픽 메모리도 많이 쓰므로, 화면에 보이는 터미널만 가속을 쓰고 안 보이게 되면 잠시 뒤 내려놓는다.

export interface WebglHolder {
  /** 지금 화면에 붙어 있는지 (붙어 있는 터미널의 가속은 빼앗지 않는다) */
  readonly isAttached: boolean
  hasWebgl(): boolean
  loadWebgl(): void
  unloadWebgl(): void
}

/** 브라우저 한도보다 넉넉히 낮게 잡는다. */
export const MAX_WEBGL_TERMINALS = 12
/** 탭을 옮기고 이만큼 지나면 안 보이는 터미널의 가속을 내려놓는다. (빠르게 오갈 때 끄고 켜기를 되풀이하지 않게) */
const RELEASE_DELAY_MS = 1500

// 최근에 화면에 붙은 순서 (끝이 가장 최근)
const recent: WebglHolder[] = []
let releaseTimer: ReturnType<typeof setTimeout> | undefined

/** 화면에 붙을 때 부른다. 필요하면 다른 터미널의 가속을 내려놓고 이 터미널에 가속을 켠다. */
export function acquireWebgl(holder: WebglHolder): void {
  forget(holder)
  recent.push(holder)
  releaseHiddenLater()
  if (holder.hasWebgl()) return
  const inUse = recent.filter((candidate) => candidate.hasWebgl())
  if (inUse.length >= MAX_WEBGL_TERMINALS) {
    const victim = inUse.find((candidate) => !candidate.isAttached)
    if (!victim) return // 모두 화면에 있으면 이 터미널은 기본 방식으로 그린다.
    victim.unloadWebgl()
  }
  holder.loadWebgl()
}

/** 화면에서 떼어질 때도 부른다. (채팅창처럼 터미널이 없는 화면으로 옮길 때) */
export function releaseHiddenLater(): void {
  clearTimeout(releaseTimer)
  releaseTimer = setTimeout(releaseHidden, RELEASE_DELAY_MS)
}

/** 안 보이는 터미널의 가속을 내려놓는다. (하나가 그래픽 메모리를 약 30~50MB 쓴다) 다시 보이면 그때 켠다.
 * 한도가 차서 가속을 못 받은 보이는 터미널이 있으면 난 자리를 준다. (격자에서 다른 칸을 닫았을 때) */
function releaseHidden(): void {
  for (const holder of recent) if (holder.hasWebgl() && !holder.isAttached) holder.unloadWebgl()
  const free = MAX_WEBGL_TERMINALS - recent.filter((holder) => holder.hasWebgl()).length
  const waiting = recent.filter((holder) => holder.isAttached && !holder.hasWebgl())
  for (const holder of waiting.slice(0, free)) holder.loadWebgl()
}

/** 터미널을 없앨 때나 가속이 끊겼을 때 부른다. */
export function forget(holder: WebglHolder): void {
  const index = recent.indexOf(holder)
  if (index >= 0) recent.splice(index, 1)
}
