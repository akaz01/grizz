// 탭마다 비밀 토큰을 하나씩 만든다. `mterm` 명령은 이 토큰으로만 자신이 어느 탭인지 밝힌다.
// 토큰은 메모리에만 두고, 그 탭의 셸이 끝나면 바로 버린다.
import { randomBytes } from 'node:crypto'
import type { ControlRole } from '../../shared/control'

/** 토큰이 알려 주는 것: 어느 탭인지, 무슨 역할인지 (지휘자·일꾼이면 어느 지휘·작업인지) */
export interface ControlGrant {
  tabId: string
  role: ControlRole
  runId?: string
  taskId?: string
}

/** 지금 탭 상태로 역할을 다시 정한다. (사용자가 연 탭을 나중에 지휘자에게 맡기면, 이미 켜진 셸의 토큰도 일꾼 역할이 된다) */
export type GrantResolver = (issued: ControlGrant) => ControlGrant

export class ControlTokens {
  private readonly grants = new Map<string, ControlGrant>()
  private resolver: GrantResolver | null = null

  constructor(private readonly makeToken: () => string = () => randomBytes(32).toString('hex')) {}

  issue(grant: ControlGrant): string {
    const token = this.makeToken()
    this.grants.set(token, { ...grant })
    return token
  }

  revoke(token: string): void {
    this.grants.delete(token)
  }

  /** 보통 탭으로 발급된 토큰만 다시 정한다. (지휘자·일꾼으로 발급된 토큰은 그대로) */
  setResolver(resolver: GrantResolver | null): void {
    this.resolver = resolver
  }

  lookup(token: string): ControlGrant | undefined {
    const issued = this.grants.get(token)
    if (!issued || issued.role !== 'tab' || !this.resolver) return issued
    const resolved = this.resolver(issued)
    // 다른 탭의 역할로 바뀌는 일은 없게 한다.
    return resolved.tabId === issued.tabId ? resolved : issued
  }

  /** 이 탭에 발급된 토큰들 (우편함 서명 확인용) */
  tokensOfTab(tabId: string): string[] {
    return [...this.grants].filter(([, grant]) => grant.tabId === tabId).map(([token]) => token)
  }

  get size(): number {
    return this.grants.size
  }
}

/** 짧은 시간에 요청이 너무 많으면 거절한다. (탭 안의 프로그램이 폭주해도 앱이 버벅이지 않게) */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>()

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now
  ) {}

  allow(key: string): boolean {
    const now = this.now()
    this.pruneStale(now)
    const recent = (this.hits.get(key) ?? []).filter((time) => now - time < this.windowMs)
    if (recent.length >= this.limit) {
      this.hits.set(key, recent)
      return false
    }
    this.hits.set(key, [...recent, now])
    return true
  }

  get trackedKeys(): number {
    return this.hits.size
  }

  /** 시간이 지나 더는 의미 없는 기록은 지운다. (닫힌 탭의 기록이 쌓이지 않게) */
  private pruneStale(now: number): void {
    for (const [key, times] of this.hits) {
      if (times.every((time) => now - time >= this.windowMs)) this.hits.delete(key)
    }
  }
}
