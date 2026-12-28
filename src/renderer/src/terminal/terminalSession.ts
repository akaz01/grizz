// 터미널 하나(화면의 xterm + 메인의 셸)를 묶어 관리한다.
// 화면 요소(host)를 한 번만 만들고 필요한 곳에 옮겨 붙이므로,
// 탭 보기 ↔ 전체 보기를 오가도 내용이 사라지지 않는다.
import { IS_MAC } from '../../../shared/platform'
import { Terminal, type IMarker } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebglAddon } from '@xterm/addon-webgl'
import { buildPastePayload, sanitizeInput, submitDelayFor } from './inputPayload'
import { TERMINAL_FONT_FAMILY, TERMINAL_COLORS, TERMINAL_FONT_SIZE, type TerminalColors } from './terminalAppearance'
import { openOnClick, watchPresses } from './linkClick'
import { TerminalLinkProvider, type FileLinks } from './terminalLinks'
import { TerminalSearch, type FindResult } from './terminalSearch'
import { acquireWebgl, forget, releaseHiddenLater, type WebglHolder } from './webglPool'
import { attentionAfterWork, detectApproval, isAskingUser, QUIET_AFTER_MS, type Attention } from './attention'
import { backgroundStartAction } from './backgroundStart'
import { TAB_BUSY } from '../../../shared/ipc'
import { isArrowKey, isLineBreak, isUserHold } from './userHold'
import { findLocalUrl, hasPendingInput, mayHaveLocalUrl, readWorkReport, shouldMakeCard, type WorkReport } from './workReport'
import { cleanTerminalTitle } from './terminalTitle'
import { getTheme } from '../state/theme'
import type { TabKind } from '../../../shared/workspace'
import { t } from '../../../shared/i18n'

const ACK_BATCH_CHARS = 32 * 1024
// 화면에 붙이기 전에 켜는 터미널의 크기
const BACKGROUND_COLS = 120
const BACKGROUND_ROWS = 32
const ACK_DELAY_MS = 25
// 주소가 두 출력 조각에 걸쳐 와도 찾도록 앞 조각의 끝을 이만큼 기억한다
const OUTPUT_TAIL = 200
// 알림에 쓸 허락 질문을 읽는 줄 수 (여러 줄 명령 위의 제목까지)
const APPROVAL_LINES = 20
// 이 시간 안에 다시 온 멈추기는 Esc를 또 보내지 않는다
const INTERRUPT_REPEAT_MS = 1500

export type SessionStatus = 'idle' | 'starting' | 'running' | 'exited' | 'error'

export interface SessionSnapshot {
  status: SessionStatus
  message: string | null
  /** 출력이 계속 나오는 중인지 */
  activity: 'busy' | 'quiet'
  /** 사용자가 확인해야 하는지 (안 보는 사이 일이 끝났거나 허락을 기다림) */
  attention: Attention
  /** 화면 마지막 줄에 허락·선택을 묻는 문구가 있는지 (보고 있는지와 상관없이) */
  isAwaitingApproval: boolean
  /** AI 탭이 오래 일하고 막 끝낸 일 ("끝난 일" 카드). 확인했거나 새로 시키면 null */
  lastWork: WorkReport | null
  /** Claude·Codex가 정한 터미널 이름 (다듬은 것). 없거나 쓸 만하지 않으면 null */
  autoTitle: string | null
  /** held: 사용자가 글을 쓰는 중이거나 멈춰 두었다 · sent: 새로 시켰다 · null: 켠 뒤 아직 아무것도 하지 않았다 */
  userTurn: 'held' | 'sent' | null
}

/** 상태가 바뀔 때 알림을 받을 곳 (App: 일꾼 탭이면 메인에 알린다) */
type StateReporter = (tabId: string, snapshot: SessionSnapshot) => void
let stateReporter: StateReporter | null = null

export function setStateReporter(reporter: StateReporter | null): void {
  stateReporter = reporter
}

/** 터미널이 일을 멈춘 순간 */
export interface QuietMoment {
  /** none: 보고 있거나 잠깐만 일했다 */
  attention: Attention
  /** 이미 "확인 필요"로 표시해 둔 것과 다른지 */
  isNew: boolean
}

type QuietListener = (tabId: string, moment: QuietMoment) => void
let quietListener: QuietListener | null = null

/** 터미널이 멈출 때마다 알림을 띄울지 정하는 곳(state/alerts)을 등록한다. */
export function setQuietListener(listener: QuietListener | null): void {
  quietListener = listener
}

let fileLinks: FileLinks | null = null

/** 터미널에 나온 파일 이름을 확인하고 여는 곳(App)을 등록한다. */
export function setFileLinks(links: FileLinks | null): void {
  fileLinks = links
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

// 모든 셸의 출력을 한 번만 받아서 해당 터미널에 나눠 준다.
const sessionsByPtyId = new Map<string, TerminalSession>()
const allSessions = new Set<TerminalSession>()
let routingInstalled = false

function installRouting(): void {
  if (routingInstalled) return
  routingInstalled = true
  window.multiterm.pty.onData(({ id, data }) => sessionsByPtyId.get(id)?.receive(data))
  window.multiterm.pty.onExit(({ id, exitCode }) => sessionsByPtyId.get(id)?.markExited(exitCode))
  // 창으로 돌아오면, 화면에 보이는 터미널의 "확인 필요" 표시를 지운다.
  window.addEventListener('focus', () => {
    for (const session of allSessions) if (session.isAttached) session.markSeen()
  })
}

/** 자동 테스트용: 모든 터미널 화면의 글자를 읽는다. */
export function readAllScreens(): string[] {
  return [...allSessions].map((session) => {
    const buffer = session.term.buffer.active
    const lines: string[] = []
    for (let i = 0; i < buffer.length; i++) {
      lines.push(buffer.getLine(i)?.translateToString(true) ?? '')
    }
    return lines.join('\n')
  })
}

export class TerminalSession implements WebglHolder {
  readonly host: HTMLDivElement
  readonly term: Terminal
  private readonly fitAddon = new FitAddon()
  private ptyId: string | null = null
  private opened = false
  private disposed = false
  private lastSentSize = ''
  // 하단 입력창 전송을 한 번에 하나씩 차례대로 처리한다.
  private sendQueue: Promise<void> = Promise.resolve()
  // 지휘자가 멈추면 올리는 번호 (그 전에 맡긴 지시의 Enter를 취소한다)
  private orchestratorGeneration = 0
  private lastInterruptAt = 0
  /** 바로 앞에 들어온 입력 (줄바꿈과 보내기를 가리려고) */
  private lastInput = ''
  private snapshot: SessionSnapshot = {
    status: 'idle',
    message: null,
    activity: 'quiet',
    attention: 'none',
    isAwaitingApproval: false,
    lastWork: null,
    autoTitle: null,
    userTurn: null
  }
  private busySince = 0
  /**
   * 마지막으로 새로 시킨(Enter) 줄의 표시와 시각. 일이 끝나면 그 뒤의 글만 읽어 "끝난 일" 카드를 만든다.
   * (줄 번호 대신 표시를 쓰면 오래된 줄이 잘려 나가도 같은 줄을 따라간다. 새로 시킨 적이 없으면 카드를 만들지 않는다)
   */
  private workMarker: IMarker | null = null
  private sentAt = 0
  /** 이 터미널에 나온 마지막 개발 서버 주소 (화면에서 확인하기) */
  private lastLocalUrl: string | null = null
  /** 앞 출력의 끝 (주소가 두 조각으로 나뉘어 와도 찾게) */
  private outputTail = ''
  /** 몇 번째 시작인지 (stop으로 취소된 시작을 알아보기 위해) */
  private startAttempt = 0
  private quietTimer: ReturnType<typeof setTimeout> | null = null
  private readonly listeners = new Set<() => void>()
  private webgl: WebglAddon | null = null
  private search: TerminalSearch | null = null
  // 다 그린 출력 양을 모았다가 한 번에 알린다.
  private pendingAck = 0
  private ackTimer: ReturnType<typeof setTimeout> | null = null

  /** @param tabId 이 터미널이 속한 탭. 실제 폴더와 명령은 메인이 탭 정보로 찾는다. */
  constructor(
    readonly tabId: string,
    private kind: TabKind = 'shell',
    fontSize: number = TERMINAL_FONT_SIZE
  ) {
    installRouting()
    watchPresses()
    allSessions.add(this)
    this.host = document.createElement('div')
    this.host.className = 'terminal-host'
    this.term = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      fontFamily: TERMINAL_FONT_FAMILY,
      fontSize,
      scrollback: 5000,
      ...TERMINAL_COLORS[getTheme()],
      // Claude 등이 출력하는 링크를 누르면 기본 브라우저로 연다. (http/https만)
      linkHandler: {
        activate: (event, uri) => openOnClick(event, this.term, () => window.multiterm.shell.openExternal(uri)),
        allowNonHttpProtocols: false
      }
    })
    this.term.loadAddon(this.fitAddon)
    this.term.loadAddon(new Unicode11Addon())
    this.term.unicode.activeVersion = '11' // 한글을 두 칸 폭으로 올바르게 계산
    this.term.onData((data) => {
      const isWritingOn = this.kind !== 'shell' && isLineBreak(data, this.lastInput)
      this.lastInput = data
      if (isWritingOn) this.patchSnapshot({ userTurn: 'held' })
      else this.noteUserInput(data)
      // 사용자가 이 탭에 새로 시키면(Enter) 그 줄을 표시하고 "끝난 일" 카드는 내린다. (붙여넣기 묶음 안의 줄바꿈은 빼고)
      if (!isWritingOn && data.includes('\r') && !data.startsWith('\x1b[200~')) this.markSent()
      this.write(data)
    })
    this.term.registerLinkProvider(new TerminalLinkProvider(this.term, tabId, () => fileLinks))
    this.term.attachCustomKeyEventHandler((event) => this.handleKey(event))
    // Claude·Codex가 터미널 이름을 정하면 받아 둔다. (회전 표시만 바뀌는 제목은 같은 이름이라 다시 그리지 않는다)
    this.term.onTitleChange((raw) => {
      const autoTitle = cleanTerminalTitle(raw)
      if (autoTitle !== this.snapshot.autoTitle) this.patchSnapshot({ autoTitle })
    })
  }

  // --- React에서 상태를 구독하기 위한 부분 ---
  getSnapshot = (): SessionSnapshot => this.snapshot

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * 켜짐·꺼짐이 바뀌면 지난 "끝난 일" 카드와 시킨 줄 표시는 버린다. (다시 켠 AI에게 지난 일을 묻지 않게)
   * 처음 상태로 돌아가면(다시 시작·끄기) 지난 터미널 이름도 버린다. (끝난 터미널은 마지막 이름을 그대로 둔다)
   */
  private setSnapshot(status: SessionStatus, message: string | null = null): void {
    this.workMarker?.dispose()
    this.workMarker = null
    this.patchSnapshot({ status, message, lastWork: null, userTurn: null, ...(status === 'idle' ? { autoTitle: null } : {}) })
  }

  private patchSnapshot(patch: Partial<SessionSnapshot>): void {
    if (this.disposed) return
    const previous = this.snapshot
    this.snapshot = { ...previous, ...patch }
    this.listeners.forEach((listener) => listener())
    const isReportable =
      previous.status !== this.snapshot.status ||
      previous.activity !== this.snapshot.activity ||
      previous.isAwaitingApproval !== this.snapshot.isAwaitingApproval ||
      previous.userTurn !== this.snapshot.userTurn
    if (isReportable) stateReporter?.(this.tabId, this.snapshot)
  }

  // --- 작업 중 / 멈춤 / 확인 필요 ---
  /** 출력이 오면 "작업 중"으로, 한동안 없으면 "멈춤"으로 바꾼다. (바뀔 때만 화면을 다시 그린다) */
  private noteOutput(): void {
    if (this.snapshot.activity !== 'busy') {
      this.busySince = Date.now()
      this.patchSnapshot({ activity: 'busy', isAwaitingApproval: false })
    }
    if (this.quietTimer) clearTimeout(this.quietTimer)
    this.quietTimer = setTimeout(() => this.becomeQuiet(), QUIET_AFTER_MS)
  }

  private becomeQuiet(): void {
    this.quietTimer = null
    const isAwaitingApproval = detectApproval(this.lastLines(12))
    const busyMs = Date.now() - this.busySince - QUIET_AFTER_MS
    const attention = attentionAfterWork({
      kind: this.kind,
      busyMs,
      isApproval: isAwaitingApproval,
      isVisible: this.isAttached && document.hasFocus()
    })
    const isNew = attention !== 'none' && attention !== this.snapshot.attention
    // 새로 시킨 뒤 오래 일하고 끝냈으면, 시킨 줄 뒤의 글에서 정리 글·고친 파일을 읽어 "끝난 일" 카드를 만든다.
    const marker = this.workMarker
    const workMs = Date.now() - this.sentAt - QUIET_AFTER_MS
    const canCard = marker !== null && !marker.isDisposed && shouldMakeCard(this.kind, workMs, isAwaitingApproval)
    const lastWork = canCard ? { endedAt: Date.now(), busyMs: workMs, ...readWorkReport(this.linesFrom(marker.line), this.kind) } : this.snapshot.lastWork
    if (canCard) {
      marker.dispose()
      this.workMarker = null
    }
    this.patchSnapshot({
      activity: 'quiet',
      isAwaitingApproval,
      attention: attention === 'none' ? this.snapshot.attention : attention,
      lastWork
    })
    quietListener?.(this.tabId, { attention, isNew })
  }

  /** 이번에 시킨 일에 대해 AI가 마지막에 쓴 정리 글 (알림용. 짧게 끝나 카드가 없으면 화면에서 읽는다) */
  readWorkSummary(): string | null {
    if (this.snapshot.lastWork) return this.snapshot.lastWork.summary
    const marker = this.workMarker
    if (this.kind === 'shell' || !marker || marker.isDisposed) return null
    return readWorkReport(this.linesFrom(marker.line), this.kind).summary
  }

  /** 화면 끝의 허락 질문이 있는 줄들 (알림용) */
  readApprovalLines(): string[] {
    return this.lastLines(APPROVAL_LINES)
  }

  /** 지금 화면 끝에 허락 질문이나 고르는 메뉴가 떠 있는지 (여기서 Enter를 누르면 대신 답하게 된다) */
  isAskingNow(): boolean {
    return isAskingUser(this.lastLines(12))
  }

  /** 사용자가 이 터미널을 봤으면 "확인 필요" 표시를 지운다. */
  markSeen(): void {
    if (this.snapshot.attention !== 'none') this.patchSnapshot({ attention: 'none' })
  }

  /** 사용자가 글을 쓰기 시작했거나 멈췄으면 적어 둔다. (다시 Enter로 시킬 때까지 앱이 지휘자를 깨우지 않게) */
  private noteUserInput(data: string): void {
    if (this.snapshot.userTurn === 'held') return
    // 화면 전체를 쓰는 프로그램에서는 마우스 휠도 화살표로 온다
    if (this.term.buffer.active.type === 'alternate' && isArrowKey(data)) return
    if (isUserHold(data, () => isAskingUser(this.lastLines(12)))) this.patchSnapshot({ userTurn: 'held' })
  }

  /** 사용자(또는 지휘자)가 이 탭에 새로 시킨 때: 그 줄을 표시해 두고 카드는 내린다. */
  private markSent(): void {
    if (this.snapshot.userTurn !== 'sent') this.patchSnapshot({ userTurn: 'sent' })
    this.dismissWork()
    // 허락 질문에 Enter로 답한 것은 새로 시킨 것이 아니다. (시킨 때·표시는 그대로 둔다)
    if (this.snapshot.isAwaitingApproval && this.workMarker && !this.workMarker.isDisposed) return
    this.workMarker?.dispose()
    this.workMarker = this.term.registerMarker(0) ?? null
    this.sentAt = Date.now()
  }

  /**
   * 카드 단추([시험 돌려 보기]·[더 쉽게 설명해 줘])가 그 AI에게 부탁 글을 넣는다. 누르는 순간에 다시 확인한다:
   * AI가 켜져 있고, 조용하고, 허락을 기다리지 않고, AI 프로그램이 떠 있고(셸 프롬프트가 아니고), 입력칸이 비어 있을 때만.
   */
  askFromCard(text: string): { ok: true } | { ok: false; reason: string } {
    if (this.snapshot.status !== 'running' || !this.ptyId) return { ok: false, reason: t('AI가 꺼져 있어요.') }
    if (this.snapshot.activity !== 'quiet') return { ok: false, reason: t('AI가 아직 일하는 중이에요. 끝나면 눌러 주세요.') }
    const lines = this.lastLines(12)
    if (detectApproval(lines)) return { ok: false, reason: t('AI가 허락을 기다려요. 먼저 그 질문에 답해 주세요.') }
    if (!this.term.modes.bracketedPasteMode) return { ok: false, reason: t('AI 프로그램이 꺼진 것 같아요. 다시 켠 뒤에 눌러 주세요.') }
    if (hasPendingInput(lines)) return { ok: false, reason: t('입력칸에 쓰던 글이 있어요. 먼저 보내거나 지워 주세요.') }
    const clean = sanitizeInput(text)
    // Enter를 누르기 직전에 허락 질문이 떴으면 누르지 않는다.
    this.sendQueue = this.sendQueue.then(async () => void (await this.sendNow(clean, () => !detectApproval(this.lastLines(12)))))
    return { ok: true }
  }

  /** 끝난 일 카드를 내린다. (확인했어요 · 새로 시킴) */
  dismissWork(): void {
    if (this.snapshot.lastWork) this.patchSnapshot({ lastWork: null })
  }

  /** 자동 테스트에서만: 끝난 일 카드를 띄워 본다. */
  showWorkReport(report: WorkReport): void {
    this.patchSnapshot({ lastWork: report })
  }

  /** 이 터미널에 나온 마지막 개발 서버 주소 (예: http://localhost:3000) */
  get localUrl(): string | null {
    return this.lastLocalUrl
  }

  /** start 줄부터 끝까지 (너무 길면 마지막 3000줄만) */
  private linesFrom(start: number): string[] {
    const buffer = this.term.buffer.active
    const lines: string[] = []
    for (let i = Math.max(start, buffer.length - 3000, 0); i < buffer.length; i++) {
      lines.push(buffer.getLine(i)?.translateToString(true) ?? '')
    }
    return lines
  }

  /** 화면 끝의 줄들. 아래쪽 빈 줄은 뺀다. (화면을 다 채우지 않는 AI는 질문 아래가 비어 있다) */
  private lastLines(count: number): string[] {
    const buffer = this.term.buffer.active
    const textOf = (index: number): string => buffer.getLine(index)?.translateToString(true) ?? ''
    let end = buffer.length
    while (end > 0 && textOf(end - 1).trim() === '') end--
    const start = Math.max(0, end - count)
    return Array.from({ length: end - start }, (_, offset) => textOf(start + offset))
  }

  // --- 화면에 붙이기 / 떼기 ---
  /** @param autoStart false면 아직 시작 안 한 셸을 켜지 않는다. (격자에서 여러 개가 한꺼번에 켜지는 것 방지) */
  attach(container: HTMLElement, autoStart = true): void {
    if (this.disposed) return
    container.appendChild(this.host)
    if (!this.opened) {
      this.term.open(this.host)
      this.opened = true
      // 터미널을 눌러 입력하기 시작하면 "확인 필요" 표시를 지운다.
      this.term.textarea?.addEventListener('focus', () => this.markSeen())
    }
    acquireWebgl(this)
    this.markSeen()
    this.fit()
    if (autoStart) void this.start()
  }

  /** 터미널에서 AI를 켜거나 끄면 바뀐다. 그 전에 시킨 줄과 "끝난 일" 카드는 버린다. (하지 않은 일의 카드가 뜨지 않게) */
  setKind(kind: TabKind): void {
    if (kind === this.kind) return
    this.kind = kind
    this.workMarker?.dispose()
    this.workMarker = null
    if (this.snapshot.lastWork) this.patchSnapshot({ lastWork: null })
  }

  get isAttached(): boolean {
    return this.host.isConnected
  }

  detach(): void {
    this.host.remove()
    releaseHiddenLater()
  }

  fit(): void {
    if (this.disposed || !this.host.isConnected || this.host.clientWidth === 0 || this.host.clientHeight === 0) {
      return
    }
    this.fitAddon.fit()
    this.sendSize()
  }

  focus(): void {
    if (!this.disposed) this.term.focus()
  }

  /** 글자 찾기를 시작한다. 다 쓰면 돌려받은 것의 close()를 부른다. */
  openSearch(onResult: (result: FindResult) => void): TerminalSearch {
    this.search = new TerminalSearch(this.term, onResult, () => !this.disposed)
    return this.search
  }

  setColors({ theme, minimumContrastRatio }: TerminalColors): void {
    if (this.disposed) return
    this.term.options.theme = theme
    this.term.options.minimumContrastRatio = minimumContrastRatio
    this.search?.clearMarks()
  }

  setFontSize(size: number): void {
    if (this.disposed || this.term.options.fontSize === size) return
    this.term.options.fontSize = size
    this.fit()
  }

  // --- 입력 ---
  write(data: string): void {
    if (this.ptyId) window.multiterm.pty.write(this.ptyId, data)
  }

  /** 하단 입력창의 글을 보내고 Enter를 누른다. 실행 중이 아니면 false를 돌려준다. */
  /** 지휘자가 보는 일꾼 화면: 마지막 몇 줄 (끝의 빈 줄은 뺀다) */
  peekLines(count: number): string[] {
    const lines = this.lastLines(count + this.term.rows)
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
    return lines.slice(-count)
  }

  /**
   * 지휘자가 보낸 글을 입력한다. 안전할 때만:
   * 셸이 돌고, 조용하고, 허락을 기다리지 않고, 프로그램이 붙여넣기 보호(bracketed paste)를 켰을 때.
   * (보호가 꺼진 셸 프롬프트에 보내면 줄바꿈이 Enter가 되어 명령으로 실행될 수 있다)
   */
  submitFromOrchestrator(text: string): { ok: true } | { ok: false; error: string } {
    if (this.snapshot.status !== 'running' || !this.ptyId) return { ok: false, error: 'the worker is not running' }
    if (this.snapshot.activity !== 'quiet') return { ok: false, error: 'the worker is busy; wait until it is idle' }
    if (detectApproval(this.lastLines(12))) {
      return { ok: false, error: 'the worker is waiting for the user to approve something; only the user can answer that' }
    }
    if (!this.term.modes.bracketedPasteMode) {
      return { ok: false, error: 'the worker is at a plain shell prompt (no agent running), so text was not sent' }
    }
    // 첫 글자가 /, !, # 이면 AI 프로그램이 대화가 아니라 명령(슬래시 명령·셸 모드 등)으로 받을 수 있다.
    if (/^[/!#]/.test(text.trimStart())) {
      return { ok: false, error: 'messages must not start with /, ! or # (they could run as commands)' }
    }
    const clean = sanitizeInput(text)
    // 멈추기(interrupt)가 오면 세대가 바뀐다: 아직 붙여 넣지 않았거나 Enter를 누르지 않은 지시는 버린다.
    const generation = this.orchestratorGeneration
    // 그사이 AI가 끝나 붙여넣기 보호가 꺼졌어도 버린다. (셸에 들어가면 명령으로 실행된다)
    const stillWanted = (): boolean => generation === this.orchestratorGeneration && this.term.modes.bracketedPasteMode
    // Enter를 누르기 직전에 허락 질문이 떴으면 누르지 않는다. (기본 선택 "Yes"를 대신 누르지 않게)
    this.sendQueue = this.sendQueue.then(async () => {
      if (stillWanted()) await this.sendNow(clean, () => stillWanted() && !detectApproval(this.lastLines(12)))
    })
    return { ok: true }
  }

  /**
   * 지휘자가 작업을 멈출 때: 지금 하던 응답만 멈춘다. (Claude Code·Codex 모두 Esc 한 번. 허락 질문에는 "아니요"가 된다)
   * 기다리던 지시의 Enter도 취소한다. 짧은 시간에 두 번 오면 한 번만 보낸다. (Esc 두 번은 되감기 메뉴를 열 수 있다)
   */
  interruptFromOrchestrator(): { ok: true } | { ok: false; error: string } {
    if (this.snapshot.status !== 'running' || !this.ptyId) return { ok: false, error: 'the worker is not running' }
    this.orchestratorGeneration += 1
    const now = Date.now()
    if (now - this.lastInterruptAt < INTERRUPT_REPEAT_MS) return { ok: true }
    this.lastInterruptAt = now
    this.write('\x1b')
    return { ok: true }
  }

  /**
   * 쉬고 있는 지휘자에게 일꾼 소식이 있다고 알린다. 사용자가 글을 쓰는 중이거나 하던 일을 멈춰 두었으면 넣지 않는다.
   * 일하는 중이면 busy: 그 일이 끝난 뒤에 메인이 다시 부탁한다. 정말 Enter까지 눌렀을 때만 ok.
   */
  async wakeFromGrizz(text: string): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.snapshot.status !== 'running' || !this.ptyId) return { ok: false, error: 'the orchestrator is not running' }
    if (this.snapshot.activity !== 'quiet') return { ok: false, error: TAB_BUSY }
    const canType = (): boolean =>
      this.snapshot.userTurn !== 'held' && this.term.modes.bracketedPasteMode && !isAskingUser(this.lastLines(12))
    const sent = this.sendQueue.then(() => (canType() ? this.sendNow(sanitizeInput(text), canType) : false))
    this.sendQueue = sent.then(() => undefined)
    return (await sent) ? { ok: true } : { ok: false, error: 'it is the turn of the user, or no agent is running' }
  }

  submitText(text: string): boolean {
    if (!this.ptyId) return false
    const clean = sanitizeInput(text)
    this.sendQueue = this.sendQueue.then(async () => void (await this.sendNow(clean)))
    return true
  }

  /** Enter까지 눌렀는지 돌려준다 */
  private async sendNow(text: string, canPressEnter: () => boolean = () => true): Promise<boolean> {
    if (!this.ptyId) return false
    if (text.length > 0) {
      this.write(buildPastePayload(text, this.term.modes.bracketedPasteMode))
      await wait(submitDelayFor(text))
    }
    if (!canPressEnter()) return false
    this.markSent()
    this.write('\r')
    return true
  }

  // --- 메인에서 온 이벤트 ---
  receive(data: string): void {
    if (this.disposed) return
    this.noteOutput()
    if (mayHaveLocalUrl(data)) this.lastLocalUrl = findLocalUrl(this.outputTail + data) ?? this.lastLocalUrl
    this.outputTail = data.length >= OUTPUT_TAIL ? data.slice(-OUTPUT_TAIL) : (this.outputTail + data).slice(-OUTPUT_TAIL)
    // 다 그렸다는 알림을 메인에 보내야, 출력이 너무 많을 때 메인이 셸을 잠깐 멈출 수 있다.
    this.term.write(data, () => this.ackLater(data.length))
  }

  private ackLater(chars: number): void {
    this.pendingAck += chars
    if (this.pendingAck >= ACK_BATCH_CHARS) {
      this.flushAck()
    } else if (!this.ackTimer) {
      this.ackTimer = setTimeout(() => this.flushAck(), ACK_DELAY_MS)
    }
  }

  private flushAck(): void {
    if (this.ackTimer) clearTimeout(this.ackTimer)
    this.ackTimer = null
    if (this.ptyId && this.pendingAck > 0) window.multiterm.pty.ack(this.ptyId, this.pendingAck)
    this.pendingAck = 0
  }

  markExited(exitCode: number): void {
    if (this.ptyId) sessionsByPtyId.delete(this.ptyId)
    this.ptyId = null
    if (this.disposed) return
    this.term.write(t('\r\n\x1b[90m[터미널이 종료되었어요. 종료 코드: {0}]\x1b[0m\r\n', exitCode))
    this.setSnapshot('exited', t('종료됨 (코드 {0})', exitCode))
  }

  /** 끝난(또는 실행 중인) 터미널을 처음부터 다시 시작한다. */
  restart(): void {
    if (this.disposed || this.snapshot.status === 'starting') return
    if (this.ptyId) {
      window.multiterm.pty.kill(this.ptyId)
      sessionsByPtyId.delete(this.ptyId)
      this.ptyId = null
    }
    this.term.reset()
    this.lastSentSize = ''
    this.setSnapshot('idle')
    if (this.host.isConnected) void this.start()
  }

  /** 셸을 끄고 처음 상태로 둔다. (다시 보일 때 새로 켜진다: 지휘 탭을 채팅창으로 바꿀 때) */
  stop(): void {
    if (this.disposed) return
    // 켜는 중이면 그 시작을 취소한다. (셸이 다 만들어지면 바로 끈다)
    this.startAttempt++
    if (this.ptyId) {
      window.multiterm.pty.kill(this.ptyId)
      sessionsByPtyId.delete(this.ptyId)
      this.ptyId = null
    }
    this.term.reset()
    this.lastSentSize = ''
    this.setSnapshot('idle')
  }

  dispose(): void {
    if (this.disposed) return
    if (this.ptyId) {
      window.multiterm.pty.kill(this.ptyId)
      sessionsByPtyId.delete(this.ptyId)
      this.ptyId = null
    }
    this.disposed = true
    allSessions.delete(this)
    if (this.ackTimer) clearTimeout(this.ackTimer)
    if (this.quietTimer) clearTimeout(this.quietTimer)
    forget(this)
    this.webgl = null
    this.releaseGraphics(() => this.term.dispose()) // 붙어 있던 WebGL 등 부가 기능도 함께 정리된다.
    this.host.remove()
    this.listeners.clear()
  }

  /**
   * 화면에 붙이지 않은 채 셸을 켠다. (지휘자가 뒤에서 연 일꾼 탭·보조 터미널)
   * 아직 화면 크기를 모르므로 넉넉한 크기로 시작하고, 나중에 탭을 보면 크기를 맞춘다.
   * 보조 터미널(isHelperTab)이 이미 끝났거나 돌던 중이면(지휘자가 사용자 확인을 받아 다시 켬) 화면을 비우고 새로 켠다.
   * (메인이 앞 셸을 이미 껐으므로 끝났다는 알림이 오기 전일 수도 있다) 다른 탭은 돌던 셸을 끄지 않는다.
   */
  startInBackground(isHelperTab: boolean): void {
    if (this.disposed) return
    const action = backgroundStartAction(this.snapshot.status, isHelperTab)
    if (action === 'skip') return
    if (action === 'restart') this.stop()
    if (!this.opened) this.term.resize(BACKGROUND_COLS, BACKGROUND_ROWS)
    void this.start()
  }

  /** 셸을 켠 횟수 (켤 때 정해지는 설정이 지금 도는 셸에 적용됐는지 견주는 데 쓴다) */
  startCount = 0

  /** 아직 시작하지 않은 셸을 시작한다. (이미 시작했으면 아무것도 하지 않는다) */
  async start(): Promise<void> {
    if (this.disposed || this.snapshot.status !== 'idle') return
    const attempt = ++this.startAttempt
    this.startCount++
    this.setSnapshot('starting')
    // 만드는 사이에 격자에 붙거나 창이 좁아질 수 있으므로, 실제로 보낸 크기를 따로 들고 있는다
    const { cols, rows } = this.term
    try {
      const result = await window.multiterm.pty.create({ tabId: this.tabId, cols, rows })
      if (!result.ok) {
        if (attempt === this.startAttempt) this.showError(result.error)
        return
      }
      // 기다리는 사이에 이 터미널이 닫혔거나 꺼졌으면(stop) 방금 만든 셸도 바로 끝낸다.
      if (this.disposed || attempt !== this.startAttempt) {
        window.multiterm.pty.kill(result.data.id)
        return
      }
      this.ptyId = result.data.id
      sessionsByPtyId.set(this.ptyId, this)
      this.lastSentSize = `${cols}x${rows}`
      this.setSnapshot('running')
      this.fit()
      this.sendSize() // 그 사이에 화면에서 떼어져 fit이 건너뛰어도, 바뀐 크기는 알린다
    } catch {
      this.showError(t('터미널을 시작하지 못했어요. 탭을 닫고 다시 열어 주세요.'))
    }
  }

  private showError(message: string): void {
    if (this.disposed) return
    this.term.write(`\x1b[31m${message}\x1b[0m\r\n`)
    this.setSnapshot('error', message)
  }

  /** 크기가 실제로 바뀌었을 때만 셸에 알린다. (같은 크기를 또 보내면 화면이 다시 그려져 깜빡인다) */
  private sendSize(): void {
    if (!this.ptyId) return
    const size = `${this.term.cols}x${this.term.rows}`
    if (size === this.lastSentSize) return
    this.lastSentSize = size
    window.multiterm.pty.resize(this.ptyId, this.term.cols, this.term.rows)
  }

  // --- 그래픽 가속(WebGL): webglPool이 개수를 관리한다 ---
  hasWebgl(): boolean {
    return this.webgl !== null
  }

  loadWebgl(): void {
    // 성능 비교 시험용: 테스트 모드에서 renderer=dom 이면 WebGL을 쓰지 않는다.
    if (this.disposed || this.webgl || new URLSearchParams(window.location.search).get('renderer') === 'dom') return
    try {
      const webgl = new WebglAddon()
      webgl.onContextLoss(() => this.unloadWebgl())
      this.term.loadAddon(webgl)
      this.webgl = webgl
      this.fit() // 기본 방식과 글자 폭이 조금 달라 줄·칸 수를 다시 맞춘다.
    } catch {
      // WebGL을 못 쓰는 PC에서는 기본 방식으로 그린다.
    }
  }

  unloadWebgl(): void {
    const webgl = this.webgl
    if (!webgl) return
    this.webgl = null
    this.releaseGraphics(() => webgl.dispose())
  }

  /** 부가 기능을 정리해도 그래픽 메모리는 한참 남아 있으므로, 정리한 뒤 바로 돌려준다. */
  private releaseGraphics(cleanUp: () => void): void {
    const canvases = [...this.host.querySelectorAll('canvas')]
    cleanUp()
    for (const canvas of canvases) canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext()
  }

  /** 맥: ⌘C만 복사로 쓰고, Ctrl+C·Ctrl+V 등은 모두 터미널 속 프로그램에 넘긴다. (⌘V는 브라우저의 붙여넣기 동작이 한다) */
  private handleMacKey(event: KeyboardEvent): boolean {
    const isCopy = event.type === 'keydown' && event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.code === 'KeyC'
    if (!isCopy || !this.term.hasSelection()) return true
    event.preventDefault()
    void navigator.clipboard.writeText(this.term.getSelection())
    return false
  }

  /** Windows Terminal처럼: 선택된 글이 있으면 Ctrl+C는 복사, Ctrl+V는 붙여넣기 */
  private handleKey(event: KeyboardEvent): boolean {
    if (IS_MAC) return this.handleMacKey(event)
    if (event.type !== 'keydown' || !event.ctrlKey || event.altKey) return true
    const key = event.key.toLowerCase()
    if (key === 'c' && !event.shiftKey && this.term.hasSelection() && !this.search?.ownsSelection) {
      void navigator.clipboard.writeText(this.term.getSelection())
      this.term.clearSelection()
      return false
    }
    if (key === 'v') {
      // xterm이 ^V를 보내지 않게 하고, 브라우저의 붙여넣기 동작에 맡긴다.
      return false
    }
    return true
  }
}
