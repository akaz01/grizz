// 연결은 살아 있는데 답이 오지 않는 일을 끊는다. 전체 시간이 아니라 "마지막 소식 뒤로 지난 시간"을 본다. (느린 인터넷에서도 끝까지 받게)

export interface StallGuard {
  /** 소식이 왔다: 기다리는 시간을 처음부터 다시 센다 */
  alive: () => void
  /** 일이 끝날 때까지 지켜본다. 소식이 끊기면 onStall을 부르고 실패로 끝낸다 */
  watch<T>(work: Promise<T>): Promise<T>
}

export function stallGuard(limitMs: number, onStall: () => void): StallGuard {
  let timer: ReturnType<typeof setTimeout> | null = null
  let fail: (error: Error) => void = () => {}
  const start = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      onStall()
      fail(new Error('the update stalled'))
    }, limitMs)
  }
  return {
    alive: () => {
      if (timer) start()
    },
    watch: async (work) => {
      const stalled = new Promise<never>((_resolve, reject) => (fail = reject))
      start()
      try {
        return await Promise.race([work, stalled])
      } finally {
        if (timer) clearTimeout(timer)
        timer = null
      }
    }
  }
}
