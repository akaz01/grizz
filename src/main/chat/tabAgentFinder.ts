// 터미널에서 사용자가 직접 켠 AI를 알아본다. 화면 글자로 짐작하지 않고, 그 터미널의 콘솔에 붙어 있는 프로그램으로 확인한다.
import type { AgentKind } from '../../shared/settings'
import { liveClaudes, type LiveClaude } from './claudeFiles'

export type FoundAgent = { kind: 'claude'; pid: number; sessionId: string; cwd: string | null } | { kind: CliKind; pid: number; sessionId?: string }

/** 켜져 있는지를 프로그램 이름으로 아는 AI (Claude는 스스로 적어 둔 파일로 안다) */
export type CliKind = Exclude<AgentKind, 'claude'>

export interface CliRun {
  /** 사람과 대화하는 것인지 (codex exec, agy -p 처럼 한 번 일하고 끝나는 것이 아닌지) */
  isChat: boolean
  /** codex resume <번호>, agy --conversation <번호> 로 이어 연 대화 */
  sessionId?: string
}

export interface AgentLook {
  agent: FoundAgent | null
  /** 셸만 있고 아무 프로그램도 돌지 않는다 */
  isIdle: boolean
}

export interface ProcessView {
  /** 그 탭의 콘솔에 붙은 프로그램 번호들 (셸은 뺀다). 알 수 없으면 null */
  consolePids(tabId: string): Promise<readonly number[] | null>
  /** 이 컴퓨터에서 도는 Codex·agy들. 알 수 없으면 null */
  cliPids(): Promise<ReadonlyMap<number, CliKind> | null>
  /** 그 AI가 무엇을 하는지. 알 수 없으면 null */
  cliRunOf(pid: number, kind: CliKind): Promise<CliRun | null>
  isAlive(pid: number): boolean
}

export class TabAgentFinder {
  private readonly known = new Map<string, FoundAgent>()
  /** 탭의 셸이 바뀔 때마다 하나씩 는다: 보는 사이에 바뀌었으면 옛 셸을 본 결과를 버린다 */
  private readonly shells = new Map<string, number>()
  /** AI가 아니라고 확인한 프로그램들: 오래 도는 개발 서버 때문에 매번 다시 묻지 않게 */
  private readonly notAgent = new Map<string, ReadonlySet<number>>()

  constructor(
    private readonly view: ProcessView,
    private readonly home: string
  ) {}

  forget(tabId: string): void {
    this.known.delete(tabId)
    this.notAgent.delete(tabId)
    this.shells.set(tabId, this.shellOf(tabId) + 1)
  }

  private shellOf(tabId: string): number {
    return this.shells.get(tabId) ?? 0
  }

  pidOf(tabId: string): number | undefined {
    return this.known.get(tabId)?.pid
  }

  /** 지금 그 탭에서 도는 AI. 알 수 없으면 null. isSure면 앞서 본 것을 믿지 않고 콘솔을 다시 본다. */
  async look(tabId: string, isSure = false): Promise<AgentLook | null> {
    const shell = this.shellOf(tabId)
    const look = await this.lookNow(tabId, isSure)
    if (!look || shell !== this.shellOf(tabId)) return null
    if (look.agent) this.known.set(tabId, look.agent)
    else this.known.delete(tabId)
    return look
  }

  private async lookNow(tabId: string, isSure: boolean): Promise<AgentLook | null> {
    const claudes = await liveClaudes(this.home, (pid) => this.view.isAlive(pid))
    const quick = isSure ? null : this.stillThere(tabId, claudes)
    if (quick) return { agent: quick, isIdle: false }
    const pids = await this.view.consolePids(tabId)
    if (!pids) return null
    const before = this.known.get(tabId)
    if (before && before.kind !== 'claude' && pids.includes(before.pid)) return { agent: before, isIdle: false }
    const claude = claudes.find(({ pid }) => pids.includes(pid))
    if (claude) return { agent: { kind: 'claude', ...claude }, isIdle: false }
    const cli = await this.cliAmong(tabId, pids)
    if (cli === null) return null
    return { agent: cli ?? null, isIdle: pids.length === 0 }
  }

  /** 앞서 확인한 AI가 아직 켜져 있으면 콘솔을 다시 보지 않는다. */
  private stillThere(tabId: string, claudes: readonly LiveClaude[]): FoundAgent | null {
    const known = this.known.get(tabId)
    if (known && known.kind !== 'claude') return this.view.isAlive(known.pid) ? known : null
    const claude = known && claudes.find(({ pid }) => pid === known.pid)
    return claude ? { kind: 'claude', ...claude } : null
  }

  /** 없으면 undefined, 알 수 없으면 null */
  private async cliAmong(tabId: string, pids: readonly number[]): Promise<FoundAgent | undefined | null> {
    const checked = this.notAgent.get(tabId)
    const fresh = pids.filter((pid) => !checked?.has(pid))
    if (pids.length === 0) this.notAgent.delete(tabId) // 끝난 프로그램의 번호는 다른 프로그램이 다시 쓸 수 있다.
    if (fresh.length === 0) return undefined
    const clis = await this.view.cliPids()
    if (!clis) return null
    const others = new Set(pids.filter((pid) => checked?.has(pid) || !clis.has(pid)))
    // 콘솔 목록은 나중에 켠 것이 앞에 온다. AI가 스스로 띄운 것보다 먼저 켜진 것을 고른다.
    for (const pid of [...fresh].reverse()) {
      const kind = clis.get(pid)
      if (!kind) continue
      const run = await this.view.cliRunOf(pid, kind)
      if (!run) return null
      if (run.isChat) return { kind, pid, ...(run.sessionId ? { sessionId: run.sessionId } : {}) }
      others.add(pid)
    }
    this.notAgent.set(tabId, others)
    return undefined
  }
}
