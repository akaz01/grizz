// Claude Code 하나를 대화 방식으로 켜 두고 주고받는다. (허락 요청은 사용자가 화면에서 누른 대로만 답한다)
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import type { ChatDecision, ChatEvent, ChatModel, ChatResult, ChatStatus } from '../../shared/chat'
import {
  allowLine,
  cleanText,
  controlRequestLine,
  denyLine,
  describeTool,
  needsLogin,
  parseClaudeLine,
  sessionOnlySuggestions,
  unsupportedLine,
  userMessageLine,
  type ParsedLine
} from './chatProtocol'
import { t } from '../../shared/i18n'

/** 켜진 Claude 프로세스 (시험에서는 가짜를 넣는다) */
export interface ChatChild {
  stdin: Writable
  stdout: Readable
  stderr: Readable
  on(event: 'exit', listener: (code: number | null) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  kill(): void
}

/** 자동 수락의 판정. concern: 수락할 수 있는 모양이지만 물어야 하는 까닭 */
export interface AcceptVerdict {
  isAccepted: boolean
  concern?: {
    reason: string
    /** "이 대화 동안 허용"을 골랐다 */
    allowForChat(): void
  }
}

export interface ClaudeChatOptions {
  spawn(): ChatChild
  onEvent(event: ChatEvent): void
  /** 설정 요청(모델 바꾸기 등)의 답을 기다리는 시간 */
  controlTimeoutMs?: number
  /**
   * 사용자에게 묻지 않고 앱이 바로 허락해도 되는 요청인지. (지휘 채팅: 엄격한 모양의 mterm 명령만)
   * 바로 허락할 때도 입력은 바꾸지 않고, "이번 대화 동안 허락" 같은 규칙도 남기지 않는다. 없으면 늘 사용자에게 묻는다.
   */
  autoAllow?(toolName: string, input: unknown): boolean
  /** 사용자가 고른 자동 수락에 드는 요청인지. autoAllow와 달리 대화에 한 줄 남긴다. 없으면 자동으로 수락하지 않는다. */
  autoAccept?(toolName: string, input: unknown): AcceptVerdict | Promise<AcceptVerdict>
  /** 자동으로든 사용자가 눌러서든, 도구를 허락했다 (셸이 어디로 옮겨 가는지 따라간다) */
  onAllowed?(toolName: string, input: unknown): void
  /** Claude가 셸을 이 폴더로 되돌려 놓았다 */
  onShellFolder?(folder: string): void
  /** "이번 대화 동안 허락"으로 바꿀 수 있는 권한 모드. 없으면 Claude가 제안한 모드를 그대로 둔다. */
  allowedSessionModes?: readonly string[]
}

const DEFAULT_CONTROL_TIMEOUT_MS = 30_000
/** 끈 프로세스가 끝나기를 기다리는 최대 시간 (멈춘 프로세스 때문에 앱이 기다리기만 하지 않게) */
const EXIT_WAIT_MS = 5000
const STDERR_KEEP_CHARS = 4000
const DENIED_MESSAGE = 'The user denied this action in Grizz.'
const STOPPED_MESSAGE = 'Grizz closed the chat before the user answered.'

type PermissionLine = Extract<ParsedLine, { kind: 'permission' }>

interface PendingPermission {
  toolName: string
  input: unknown
  suggestions: unknown[]
  allowForChat?(): void
}

interface Waiting {
  resolve(answer: { isOk: boolean; response: unknown; error: string }): void
  timer: ReturnType<typeof setTimeout>
}

export class ClaudeChat {
  private child: ChatChild | null = null
  private status: ChatStatus = 'off'
  private pendingTurns = 0
  private stderrTail = ''
  private isStopping = false
  private hasReady = false
  private readonly permissions = new Map<string, PendingPermission>()
  /** 자동 수락할지 알아보는 중인 요청 */
  private readonly deciding = new Map<string, ParsedLine>()
  private readonly waiting = new Map<string, Waiting>()
  private exitWaiters: (() => void)[] = []

  constructor(private readonly options: ClaudeChatOptions) {}

  get currentStatus(): ChatStatus {
    return this.status
  }

  /** Claude가 대화 번호를 알려 줬는지 (재개 실패를 가려낼 때 쓴다) */
  get isReady(): boolean {
    return this.hasReady
  }

  /** 사용자의 답을 기다리는 요청들 */
  get waitingRequests(): readonly { toolName: string; input: unknown }[] {
    return [...this.permissions.values()]
  }

  /** 켜져 있고, 끄는 중도 아닌지 */
  get isRunning(): boolean {
    return this.child !== null && !this.isStopping
  }

  /** 프로세스가 실제로 끝날 때까지 기다린다. (같은 대화의 Claude가 잠깐이라도 둘 돌지 않게) */
  whenExited(timeoutMs = EXIT_WAIT_MS): Promise<void> {
    if (!this.child) return Promise.resolve()
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs)
      this.exitWaiters.push(() => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  start(): ChatResult {
    if (this.child) return { ok: true }
    let child: ChatChild
    try {
      child = this.options.spawn()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.setStatus('error', t('Claude를 켜지 못했어요: {0}', cleanText(message, 300)))
      return { ok: false, error: t('Claude를 켜지 못했어요.') }
    }
    this.child = child
    this.isStopping = false
    this.setStatus('starting')
    createInterface({ input: child.stdout }).on('line', (line) => this.handleLine(parseClaudeLine(line)))
    child.stderr.on('data', (chunk: Buffer | string) => {
      this.stderrTail = (this.stderrTail + String(chunk)).slice(-STDERR_KEEP_CHARS)
    })
    // 꺼지는 중에 쓰면 나는 오류(EPIPE)는 무시한다. 꺼진 것은 exit에서 처리한다.
    child.stdin.on('error', () => {})
    child.on('error', (error) => this.finish(child, null, error.message))
    child.on('exit', (code) => this.finish(child, code))
    void this.control({ subtype: 'initialize', hooks: null }).then(() => {
      if (this.child === child && this.status === 'starting') this.setStatus(this.pendingTurns > 0 ? 'busy' : 'idle')
    })
    return { ok: true }
  }

  send(text: string): ChatResult {
    return this.begin(text, { type: 'user', text })
  }

  /** 앱이 쉬고 있는 지휘자를 깨운다. (사용자가 쓴 글로 보이지 않게 따로 알린다) */
  wake(text: string): ChatResult {
    return this.begin(text, { type: 'wake' })
  }

  private begin(text: string, event: ChatEvent): ChatResult {
    if (!this.isRunning) return { ok: false, error: t('지휘자가 꺼져 있어요. 다시 켜 주세요.') }
    this.write(userMessageLine(text))
    this.options.onEvent(event)
    this.pendingTurns++
    if (this.status !== 'starting') this.setStatus('busy')
    return { ok: true }
  }

  /** 사용자가 누른 허락 버튼대로 답한다. */
  decide(requestId: string, decision: ChatDecision): void {
    const pending = this.permissions.get(requestId)
    if (!pending) return
    this.permissions.delete(requestId)
    if (decision !== 'deny') this.options.onAllowed?.(pending.toolName, pending.input)
    if (decision === 'deny') this.write(denyLine(requestId, DENIED_MESSAGE))
    else if (decision === 'allow-always' && pending.allowForChat) {
      pending.allowForChat()
      this.write(allowLine(requestId, pending.input))
    } else this.write(allowLine(requestId, pending.input, decision === 'allow-always' ? pending.suggestions : undefined))
    this.options.onEvent({ type: 'permission-done', requestId, decision })
  }

  async setModel(model: ChatModel): Promise<ChatResult> {
    if (!this.isRunning) return { ok: false, error: t('지휘자가 꺼져 있어요.') }
    const answer = await this.control(model === 'default' ? { subtype: 'set_model' } : { subtype: 'set_model', model })
    if (!answer.isOk) return { ok: false, error: answer.error || t('모델을 바꾸지 못했어요.') }
    const response = answer.response as { model?: unknown } | undefined
    this.options.onEvent({ type: 'model', model: typeof response?.model === 'string' ? response.model : model })
    return { ok: true }
  }

  /** 하던 답을 멈춘다. (대화는 그대로 남는다) */
  interrupt(): void {
    if (this.child) void this.control({ subtype: 'interrupt' })
  }

  stop(): void {
    if (!this.child || this.isStopping) return
    this.isStopping = true
    this.child.kill()
  }

  private write(text: string): void {
    const stdin = this.child?.stdin
    if (stdin && !stdin.destroyed && stdin.writable) stdin.write(text)
  }

  private setStatus(status: ChatStatus, message?: string, isLoginProblem?: boolean): void {
    this.status = status
    this.options.onEvent({ type: 'status', status, ...(message ? { message } : {}), ...(isLoginProblem ? { needsLogin: true } : {}) })
  }

  private control(request: Record<string, unknown>): Promise<{ isOk: boolean; response: unknown; error: string }> {
    const requestId = `mt-${randomUUID()}`
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(requestId)
        resolve({ isOk: false, response: null, error: t('답이 없어요.') })
      }, this.options.controlTimeoutMs ?? DEFAULT_CONTROL_TIMEOUT_MS)
      this.waiting.set(requestId, { resolve, timer })
      this.write(controlRequestLine(requestId, request))
    })
  }

  private handleLine(parsed: ParsedLine): void {
    switch (parsed.kind) {
      case 'events':
        if (parsed.shellFolder) this.options.onShellFolder?.(parsed.shellFolder)
        for (const event of parsed.events) this.handleEvent(event)
        return
      case 'permission': {
        if (this.options.autoAllow?.(parsed.toolName, parsed.input)) {
          this.write(allowLine(parsed.requestId, parsed.input))
          return
        }
        const verdict = this.options.autoAccept?.(parsed.toolName, parsed.input) ?? { isAccepted: false }
        if (!(verdict instanceof Promise)) {
          this.settlePermission(parsed, verdict)
          return
        }
        this.deciding.set(parsed.requestId, parsed)
        void verdict
          .catch((): AcceptVerdict => ({ isAccepted: false }))
          // 알아보는 사이에 Claude가 거둬들였거나 꺼졌으면 답하지 않는다
          .then((settled) => {
            if (this.deciding.get(parsed.requestId) !== parsed) return
            this.deciding.delete(parsed.requestId)
            this.settlePermission(parsed, settled)
          })
        return
      }
      case 'cancel-request':
        this.deciding.delete(parsed.requestId)
        // Claude가 허락 요청을 거둬들였다. (멈추기 등) 카드를 닫고, 나중에 눌러도 답하지 않는다.
        if (this.permissions.delete(parsed.requestId)) {
          this.options.onEvent({ type: 'permission-done', requestId: parsed.requestId, decision: 'cancelled' })
        }
        return
      case 'unknown-request':
        this.write(unsupportedLine(parsed.requestId))
        return
      case 'control-response': {
        const waiting = this.waiting.get(parsed.requestId)
        if (!waiting) return
        clearTimeout(waiting.timer)
        this.waiting.delete(parsed.requestId)
        waiting.resolve({ isOk: parsed.isOk, response: parsed.response, error: parsed.error })
        return
      }
      case 'ignore':
        return
    }
  }

  /** 자동으로 수락하거나, 사용자에게 묻는 카드를 띄운다. */
  private settlePermission(request: PermissionLine, { isAccepted, concern }: AcceptVerdict): void {
    const { requestId, toolName, input } = request
    const { summary, detail, isDetailImportant } = describeTool(toolName, input)
    if (isAccepted) {
      this.options.onAllowed?.(toolName, input)
      this.write(allowLine(requestId, input))
      this.options.onEvent({ type: 'auto-accepted', summary })
      return
    }
    // "이번 대화 동안 허락"은 이 대화에만 적용한다. (사용자 설정 파일에 영구히 저장되지 않게)
    const suggestions = sessionOnlySuggestions(request.suggestions, this.options.allowedSessionModes)
    this.permissions.set(requestId, { toolName, input, suggestions, ...(concern ? { allowForChat: concern.allowForChat } : {}) })
    this.options.onEvent({
      type: 'permission',
      permission: {
        requestId,
        toolName,
        summary,
        detail,
        canAllowAlways: !!concern || suggestions.length > 0,
        isDetailImportant,
        ...(concern ? { concern: concern.reason } : {})
      }
    })
  }

  private handleEvent(event: ChatEvent): void {
    if (event.type === 'ready') this.hasReady = true
    // 켜지는 중에 보낸 글의 답이 켜졌다는 소식과 한꺼번에 올 수 있다. 일하는 중을 거쳐야 화면이 답이 끝난 것을 알아채고 알린다.
    if (event.type === 'turn-end' && this.status === 'starting' && this.pendingTurns > 0) this.setStatus('busy')
    this.options.onEvent(event)
    if (event.type !== 'turn-end') return
    this.pendingTurns = Math.max(0, this.pendingTurns - 1)
    if (this.pendingTurns === 0 && this.status === 'busy') this.setStatus('idle')
  }

  private finish(child: ChatChild, code: number | null, errorMessage?: string): void {
    if (this.child !== child) return
    this.child = null
    this.pendingTurns = 0
    const waiters = this.exitWaiters
    this.exitWaiters = []
    for (const wake of waiters) wake()
    for (const requestId of this.permissions.keys()) {
      this.options.onEvent({ type: 'permission-done', requestId, decision: 'cancelled' })
    }
    this.permissions.clear()
    this.deciding.clear()
    for (const waiting of this.waiting.values()) {
      clearTimeout(waiting.timer)
      waiting.resolve({ isOk: false, response: null, error: STOPPED_MESSAGE })
    }
    this.waiting.clear()
    if (this.isStopping || (code === 0 && !errorMessage)) {
      this.setStatus('exited')
      return
    }
    const reason = errorMessage ?? this.stderrTail.trim().split(/\r?\n/).slice(-3).join(' / ')
    const message = reason ? t('지휘자가 멈췄어요: {0}', cleanText(reason, 400)) : t('지휘자가 멈췄어요. (코드 {0})', code ?? '?')
    this.setStatus('error', message, needsLogin(reason))
  }
}

/** 재개 실패(대화 기록 없음)로 끝났는지: 오류 문장으로 가려낸다. */
export function looksLikeMissingSession(message: string | undefined): boolean {
  return !!message && /no conversation found|session.*not found|could not find.*session|--resume/i.test(message)
}
