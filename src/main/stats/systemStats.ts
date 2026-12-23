// 컴퓨터 전체의 CPU·메모리 사용량을 잰다.
import { cpus, freemem, totalmem } from 'node:os'
import type { SystemStats } from '../../shared/stats'

export interface CpuTimes {
  idle: number
  total: number
}

export function readCpuTimes(): CpuTimes[] {
  return cpus().map(({ times }) => ({
    idle: times.idle,
    total: times.user + times.nice + times.sys + times.idle + times.irq
  }))
}

/** 두 시점 사이에 CPU가 쉬지 않은 시간의 비율(0~100 정수) */
export function cpuPercentBetween(before: CpuTimes[], after: CpuTimes[]): number {
  if (before.length === 0 || before.length !== after.length) return 0
  let idle = 0
  let total = 0
  for (let i = 0; i < before.length; i++) {
    idle += after[i].idle - before[i].idle
    total += after[i].total - before[i].total
  }
  if (total <= 0) return 0
  return Math.min(100, Math.max(0, Math.round((1 - idle / total) * 100)))
}

/** 일정 간격으로 사용량을 재서 알려 준다. */
export class SystemStatsSampler {
  private timer: ReturnType<typeof setInterval> | null = null
  private previous = readCpuTimes()

  constructor(
    private readonly intervalMs: number,
    private readonly onSample: (stats: SystemStats) => void
  ) {}

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.sample(), this.intervalMs)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private sample(): void {
    const current = readCpuTimes()
    const totalMemBytes = totalmem()
    this.onSample({
      cpuPercent: cpuPercentBetween(this.previous, current),
      usedMemBytes: totalMemBytes - freemem(),
      totalMemBytes
    })
    this.previous = current
  }
}
