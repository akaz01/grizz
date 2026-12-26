// 오른쪽 Orchestrator 아래 입력 영역: 글칸(5줄 고정) · AI 마크·이름·모델·[변경] · 보내기 / 대화·Terminal 전환 · 멈추기
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { CHAT_MODELS, chatModelLabel, type ChatModel, type ChatStatus } from '../../../shared/chat'
import { useChat } from '../state/chatStore'
import { useDrafts } from '../state/draftStore'
import { appendMention, mayTakeFocus, onDictation, pastedImageOf } from '../state/inputBridge'
import { mentionPastedImage } from '../state/pastedImage'
import { appendRequest, focusAtEnd } from '../state/savedRequests'
import { recallOnArrow, rememberSent } from '../state/sentHistory'
import { useDictation } from '../speech/dictation'
import { CHAT_TAB_ATTRIBUTE } from '../speech/dictationTarget'
import { useWorkspace } from '../state/workspaceStore'
import { AutoAcceptChip } from './AutoAcceptChip'
import { SavedRequests } from './SavedRequests'
import { AiMark, ChatIcon, CheckIcon, ChevronIcon, PowerIcon, TerminalIcon } from './icons'
import { t, type TextKey } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/** 모델마다 쉬운 한마디와 빠름·똑똑함 정도 (메뉴와 아래 줄에 보여 줌) */
interface ModelInfo {
  hint: TextKey
  word: TextKey
  speed: number
  smart: number
}

const MODEL_INFO: Record<ChatModel, ModelInfo> = {
  default: { hint: '일에 맞춰 알아서 골라요', word: '자동', speed: 0, smart: 0 },
  fable: { hint: '가장 어려운 일 · 가장 느려요', word: '가장 똑똑함', speed: 1, smart: 4 },
  opus: { hint: '어려운 일 · 조금 느려요', word: '똑똑함', speed: 2, smart: 3 },
  sonnet: { hint: '대부분의 일 · 빨라요', word: '균형', speed: 3, smart: 2 },
  haiku: { hint: '간단한 일 · 가장 빨라요', word: '빠름', speed: 4, smart: 1 }
}

const LEVELS = [1, 2, 3, 4]

interface ComposerProps {
  tabId: string
  /** 붙여넣은 그림을 저장할 프로젝트 */
  projectId: string
  status: ChatStatus
  /** 보냈으면 true (false면 쓴 글을 남겨 둔다) */
  onSend: (text: string) => boolean
  onStop: () => void
  onRestart: () => void
  onShowTerminal: () => void
}

export function OrchestratorComposer({ tabId, projectId, status, onSend, onStop, onRestart, onShowTerminal }: ComposerProps) {
  useLanguage()
  // 쓰던 글은 아래 입력칸처럼 탭마다 따로 둔다. (패널을 닫거나 다른 프로젝트로 갔다 와도 남게)
  const text = useDrafts((state) => state.drafts[tabId] ?? '')
  const setDraft = useDrafts((state) => state.setDraft)
  const tab = useWorkspace((state) => state.workspace?.tabs.find((candidate) => candidate.id === tabId))
  const setText = (next: string | ((current: string) => string)): void => setDraft(tabId, next)
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  const isOff = status === 'off' || status === 'exited' || status === 'error'
  const isBusy = status === 'busy' || status === 'starting'
  const canSend = !isOff && text.trim() !== ''
  // 받아쓴 글을 받을 때 쓰는 최신 값 (구독은 탭이 바뀔 때만 다시 하므로 ref로 읽는다)
  const textRef = useRef(text)
  const onSendRef = useRef(onSend)
  const isOffRef = useRef(isOff)
  useLayoutEffect(() => {
    textRef.current = text
    onSendRef.current = onSend
    isOffRef.current = isOff
  })
  // 음성 받아쓰기(F2): 이 입력칸에 커서를 두고 말하면 여기로 온다. 쓰던 글 뒤에 붙이고 끝에 커서를 둔다.
  useEffect(
    () =>
      onDictation(
        (place) => place.kind === 'orchestrator' && place.tabId === tabId,
        (spoken, send) => {
          const current = textRef.current
          const next = current.trim() ? `${current.trimEnd()} ${spoken}` : spoken
          // 설정 "받아쓴 뒤 바로 보내기": 보내면 비우고, 보내지 못하면(꺼져 있음 등) 입력칸에 남긴다.
          // 지휘자가 꺼져 있으면 보내지 않는다. (보내기가 거절되면 받아쓴 글과 쓰던 글이 함께 사라진다)
          const isSent = send && !isOffRef.current && onSendRef.current(next)
          if (isSent) rememberSent(tabId, next)
          setDraft(tabId, isSent ? '' : next)
          requestAnimationFrame(() => {
            const field = fieldRef.current
            if (!field || !mayTakeFocus(field)) return
            field.focus()
            field.setSelectionRange(field.value.length, field.value.length)
          })
        }
      ),
    [tabId, setDraft]
  )
  const dictationPhase = useDictation((state) => (state.target?.kind === 'orchestrator' && state.target.tabId === tabId ? state.phase : 'idle'))

  function submit(): void {
    if (!canSend) return
    if (onSend(text)) {
      rememberSent(tabId, text)
      setText('')
    }
    fieldRef.current?.focus()
  }

  /** 그림 붙여넣기(Ctrl+V): 파일로 저장하고 쓰던 글 뒤에 "@경로"를 붙인다. */
  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>): void {
    const image = pastedImageOf(event.clipboardData)
    if (!image) return
    event.preventDefault()
    void mentionPastedImage(image, { projectId, kind: 'orchestrator' }).then((mention) => {
      if (mention) setText((current) => appendMention(current, mention))
    })
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    // 한글 조합 중의 Enter는 글자 확정용이므로 보내지 않는다.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      submit()
      return
    }
    // 빈 칸에서 ↑·↓: 이 지휘 탭에 보낸 말 다시 부르기
    recallOnArrow(event, tabId, setText)
  }

  const placeholder = isOff
    ? t('Orchestrator가 꺼져 있어요.\n오른쪽 아래 [다시 켜기]를 누르면 이어서 말할 수 있어요.\n지난 대화는 그대로 남아 있어요.')
    : isBusy
      ? t('일하는 동안에도 더 말할 수 있어요.\n보낸 말은 지금 일에 이어서 전해져요.')
      : t('Orchestrator에게 할 일을 말해요.\n예) 장바구니 버그 고치고, 테스트까지 돌려 줘')

  return (
    <div className="composer">
      <div
        className={`composer__card${isOff ? ' composer__card--off' : ''}${dictationPhase === 'idle' ? '' : ` composer__card--${dictationPhase}`}`}
        // 커서가 이 안(글칸·모델 단추 등)에 있을 때 F2를 누르면 받아쓴 글이 이 Orchestrator로 온다.
        {...{ [CHAT_TAB_ATTRIBUTE]: tabId }}
      >
        <textarea
          ref={fieldRef}
          className="composer__field"
          aria-label={t('Orchestrator에게 보낼 글')}
          placeholder={placeholder}
          value={text}
          disabled={isOff}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
        />
        <div className="composer__bar">
          <ModelPicker tabId={tabId} />
          {tab && <AutoAcceptChip tab={tab} />}
          <span className="composer__spacer" />
          <SavedRequests
            draft={text}
            isDisabled={isOff}
            onPick={(request) => {
              setText((current) => appendRequest(current, request))
              focusAtEnd(fieldRef.current)
            }}
          />
          {isOff ? (
            <button type="button" className="composer__restart" onClick={onRestart}>
              <PowerIcon size={14} />
              {t('다시 켜기')}
            </button>
          ) : (
            <button
              type="button"
              className={`composer__send${canSend ? ' composer__send--ready' : ''}`}
              disabled={!canSend}
              title={t('보내기 (Enter)')}
              onClick={submit}
            >
              {t('보내기')}{' '}<span aria-hidden="true">↵</span>
            </button>
          )}
        </div>
      </div>
      <div className="composer__foot">
        <ViewSwitch view="chat" onTerminal={onShowTerminal} />
        <span className="composer__spacer" />
        {isBusy ? (
          <>
            <Elapsed />
            {/* 멈추기는 보내기와 다른 자리: 더 말하려다 실수로 멈추지 않게 */}
            <button type="button" className="composer__stop" title={t('하던 답을 멈춰요 (대화는 남아요)')} onClick={onStop}>
              <span className="composer__stop-mark" aria-hidden="true" />
              {t('멈추기')}
            </button>
          </>
        ) : isOff ? (
          <span className="composer__note">{t('꺼져 있음')}</span>
        ) : (
          <span className="composer__note composer__keys">
            {t('줄바꿈')}{' '}<kbd>Shift</kbd>+<kbd>Enter</kbd>
          </span>
        )}
      </div>
    </div>
  )
}

/** 일을 시작한 뒤 지난 시간 (일하는 동안만 1초마다 다시 그린다) */
function Elapsed() {
  useLanguage()
  const [startedAt] = useState(() => Date.now())
  const [now, setNow] = useState(startedAt)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const seconds = Math.floor((now - startedAt) / 1000)
  const minutes = Math.floor(seconds / 60)
  return (
    <span className="composer__elapsed" title={t('Orchestrator가 지금 일하는 중이에요')}>
      <span className="composer__elapsed-dot" aria-hidden="true" />
      {minutes > 0 ? t('{0}분 {1}초', minutes, seconds % 60) : t('{0}초', seconds)}
    </span>
  )
}

/** AI 마크 · Claude · 모델 · 한마디 · [변경] (누르면 모델 목록이 위로 펼쳐진다. 다음 답부터 적용) */
function ModelPicker({ tabId }: { tabId: string }) {
  useLanguage()
  const chosen = useChat((store) => store.models[tabId] ?? 'default')
  const chooseModel = useChat((store) => store.chooseModel)
  const [isOpen, setOpen] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!isOpen) return
    const onMouseDown = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [isOpen])

  async function choose(value: ChatModel): Promise<void> {
    setOpen(false)
    const error = await chooseModel(tabId, value)
    if (!error) return
    setHint(t('모델을 바꾸지 못했어요: {0}', error))
    window.setTimeout(() => setHint(null), 4000)
  }

  const label = chatModelLabel(chosen)
  const info = MODEL_INFO[chosen as ChatModel] ?? MODEL_INFO.default
  return (
    <div className="modelpick" ref={rootRef}>
      {hint && (
        <span className="modelpick__hint" role="status">
          {hint}
        </span>
      )}
      <AiMark />
      <b className="modelpick__name">Claude</b>
      <span className="modelpick__model">{label}</span>
      <span className="modelpick__word">· {t(info.word)}</span>
      <button
        type="button"
        className="modelpick__change"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={t('모델: {0} 바꾸기', label)}
        title={t('Orchestrator(Claude)의 모델 바꾸기 — 다음 답부터 적용돼요')}
        onClick={() => setOpen((open) => !open)}
      >
        {t('변경')}
        <ChevronIcon size={12} className="modelpick__chev" />
      </button>
      {isOpen && (
        <div className="modelpick__menu" role="menu" aria-label={t('모델 고르기')}>
          <div className="modelpick__menu-head">
            {t('모델 고르기')}{' '}<span>{t('Orchestrator가 생각할 때 쓰는 AI')}</span>
          </div>
          {CHAT_MODELS.map((model) => {
            const item = MODEL_INFO[model.value]
            const isChosen = model.value === chosen
            return (
              <button
                key={model.value}
                type="button"
                role="menuitemradio"
                aria-checked={isChosen}
                className={`modelpick__item${isChosen ? ' modelpick__item--on' : ''}`}
                onClick={() => void choose(model.value)}
              >
                <span className="modelpick__item-name">{chatModelLabel(model.value)}</span>
                <span className="modelpick__item-body">
                  {model.value === 'default' ? (
                    <>
                      <span className="modelpick__item-main">{t('처음이라면 이것 (추천)')}</span>
                      <span className="modelpick__item-sub">{t(item.hint)}</span>
                    </>
                  ) : (
                    <>
                      <span className="modelpick__item-main">{t(item.hint)}</span>
                      <span className="modelpick__item-sub">
                        {t('빠름')}{' '}<Level value={item.speed} />{' '}{t('똑똑함')}{' '}<Level value={item.smart} />
                      </span>
                    </>
                  )}
                </span>
                {isChosen && <CheckIcon size={14} className="modelpick__check" />}
              </button>
            )
          })}
          <div className="modelpick__menu-foot">{t('바꾸면 다음에 보내는 말부터 적용돼요. 지금 하는 일은 그대로예요.')}</div>
        </div>
      )}
    </div>
  )
}

function Level({ value }: { value: number }) {
  return (
    <span className="level" aria-label={`${value}/4`}>
      {LEVELS.map((step) => (
        <i key={step} className={step <= value ? 'level__on' : undefined} />
      ))}
    </span>
  )
}

/** [대화 | Terminal]: 같은 대화를 오른쪽 채팅으로 볼지 가운데 터미널 탭으로 볼지 */
export function ViewSwitch({ view, onChat, onTerminal }: { view: 'chat' | 'terminal'; onChat?: () => void; onTerminal?: () => void }) {
  useLanguage()
  return (
    <div className="viewswitch" role="group" aria-label={t('대화로 볼지 터미널로 볼지')}>
      <button
        type="button"
        className={`viewswitch__btn${view === 'chat' ? ' viewswitch__btn--on' : ''}`}
        aria-pressed={view === 'chat'}
        aria-label={view === 'chat' ? t('대화로 보는 중') : t('채팅으로 보기')}
        title={view === 'chat' ? t('지금 대화로 보고 있어요') : t('오른쪽 채팅창으로 봐요 (대화는 그대로 이어져요)')}
        onClick={view === 'chat' ? undefined : onChat}
      >
        <ChatIcon size={14} />
        {t('대화')}
      </button>
      <button
        type="button"
        className={`viewswitch__btn${view === 'terminal' ? ' viewswitch__btn--on' : ''}`}
        aria-pressed={view === 'terminal'}
        aria-label={view === 'terminal' ? t('터미널로 보는 중') : t('터미널로 보기')}
        title={view === 'terminal' ? t('지금 터미널로 보고 있어요') : t('같은 대화를 가운데 터미널 탭으로 봐요')}
        onClick={view === 'terminal' ? undefined : onTerminal}
      >
        <TerminalIcon size={14} />
        {t('터미널')}
      </button>
    </div>
  )
}
