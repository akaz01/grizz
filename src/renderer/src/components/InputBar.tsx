import { IS_MAC } from '../../../shared/platform'
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { useDrafts } from '../state/draftStore'
import { mentionOf } from '../state/fileViewModel'
import { appendMention, mayTakeFocus, onDictation, onInsertIntoInputBar, pastedImageOf } from '../state/inputBridge'
import { mentionPastedImage, type PasteTarget } from '../state/pastedImage'
import { isPushedChange } from '../state/pushedChange'
import { appendRequest, focusAtEnd } from '../state/savedRequests'
import { recallOnArrow, rememberSent } from '../state/sentHistory'
import { dismissDictationNotice, useDictation } from '../speech/dictation'
import { useSettings } from '../state/settingsStore'
import { SendIcon } from './icons'
import { SavedRequests } from './SavedRequests'
import { SpeechModelOffer, useIsModelBubbleShown } from './SpeechModelOffer'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../state/language'

/** 글이 들어갈 터미널 */
export interface InputTarget {
  name: string
  kind: string
  /** 프로젝트 이름 (PowerShell처럼 프로젝트와 상관없는 탭이면 없음) */
  project?: string
}

interface InputBarProps {
  /** 글이 갈 탭의 번호 (쓰던 글을 탭마다 따로 둔다). 열린 탭이 없으면 빈 글 */
  tabId: string
  isDisabled: boolean
  /** 그림을 붙여넣으면 저장할 프로젝트와 경로를 적는 방법 */
  pasteTarget: PasteTarget
  /** 보냈으면 true. false면 입력한 글을 지우지 않고 남겨 둔다. */
  onSubmit: (text: string) => boolean
  /** 입력 단추 옆에 붙일 작은 것 (지휘자를 터미널로 볼 때의 모델 칩) */
  accessory?: ReactNode
  /** 글이 갈 곳 (빈 입력칸에 "배송비 고치기에 보내기"처럼 보여 준다) */
  target?: InputTarget
}

function placeholderOf(target: InputTarget | undefined, isDisabled: boolean): string {
  if (isDisabled || !target) return t('터미널이 실행 중일 때 쓸 수 있어요')
  return t('{0}에 보내기', target.name)
}

/** 마우스를 올리면 보이는 쓰는 법 */
function fieldHint(target: InputTarget | undefined, talkKey: string): string {
  const place = [target?.project, target?.name].filter(Boolean).join(' › ')
  return t('{0}\nEnter 보내기 · Shift+Enter 줄바꿈 · {1} 누른 채로 말하기', place, IS_MAC && talkKey === 'F2' ? 'fn+F2' : talkKey)
}

/** Windows 마이크 설정을 열고 안내를 닫는다. */
function openMicSettings(): void {
  window.multiterm.speech.openMicSettings()
  dismissDictationNotice()
}

/** 입력줄 위에 잠깐 띄우는 받아쓰기 상태 (새 줄을 만들지 않고 겹쳐 띄운다) */
function speechStatusOf(phase: string, notice: string | null, targetLabel: string | undefined, talkKey: string): string | null {
  if (notice) return notice
  const to = targetLabel ? ` → ${targetLabel}` : ''
  if (phase === 'recording') return t('듣고 있어요{0} · 다 말하면 {1}에서 손을 떼세요', to, talkKey)
  if (phase === 'transcribing') return t('받아쓰는 중…{0}', to)
  return null
}

/**
 * 가운데 아래 입력줄: 가운데에 보이는 터미널 탭에 키보드로 친 것처럼 글을 넣는다. (한글을 편하게 쓰고 Enter)
 * 어디로 가는지는 빈 칸의 안내 글이 알려 준다.
 */
export function InputBar({ tabId, isDisabled, pasteTarget, onSubmit, accessory, target }: InputBarProps) {
  useLanguage()
  const text = useDrafts((state) => state.drafts[tabId] ?? '')
  const setDraft = useDrafts((state) => state.setDraft)
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  // 받아쓴 글을 받을 때 쓰는 최신 값 (구독은 한 번만 하므로 ref로 읽는다)
  // 그린 직후 바로 바꿔 둔다. (탭을 바꾼 뒤 옛 탭으로 보내는 틈을 줄인다)
  const tabIdRef = useRef(tabId)
  const onSubmitRef = useRef(onSubmit)
  const isDisabledRef = useRef(isDisabled)
  const pasteTargetRef = useRef(pasteTarget)
  useLayoutEffect(() => {
    tabIdRef.current = tabId
    onSubmitRef.current = onSubmit
    isDisabledRef.current = isDisabled
    pasteTargetRef.current = pasteTarget
  })

  // 글을 치는 사이 앱이 탭을 닫아 다른 터미널이 보이면 입력을 멈춘다. (이어 친 글과 Enter가 그 터미널로 가지 않게)
  useLayoutEffect(() => {
    if (isPushedChange() && document.activeElement === fieldRef.current) fieldRef.current?.blur()
  }, [tabId])

  // 보이는 탭이 없을 때 받아쓴 글은 처음 보이는 탭으로 옮긴다.
  const claimHomeless = useDrafts((state) => state.claimHomeless)
  useEffect(() => claimHomeless(tabId), [claimHomeless, tabId])

  // 전문가형 "AI에게 이 파일 말하기": 쓰던 글 뒤에 @경로를 붙이고 이어서 쓰게 한다.
  // 대상 탭 종류는 바뀔 수 있으니 ref로 읽는다. (구독을 매번 다시 하지 않게)
  const targetKindRef = useRef(target?.kind)
  useEffect(() => {
    targetKindRef.current = target?.kind
  }, [target?.kind])
  useEffect(
    () =>
      onInsertIntoInputBar((path) => {
        const mention = mentionOf(path, targetKindRef.current)
        if (!mention) return
        setDraft(tabIdRef.current, (current) => appendMention(current, mention))
        fieldRef.current?.focus()
      }),
    [setDraft]
  )

  // 그림 붙여넣기(Ctrl+V): 이 입력칸에서도, 터미널을 누른 채로도 된다. (터미널은 그림을 받지 못하므로 여기로 가져온다)
  // 저장하는 사이에 탭을 옮겨도 붙여넣은 그 탭의 글에 들어간다.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      const from = event.target
      const isOurs = from === fieldRef.current || (from instanceof Element && from.classList.contains('xterm-helper-textarea'))
      const image = isOurs && !isDisabledRef.current ? pastedImageOf(event.clipboardData) : null
      if (!image) return
      event.preventDefault()
      event.stopPropagation()
      const pastedTabId = tabIdRef.current
      void mentionPastedImage(image, pasteTargetRef.current).then((mention) => {
        if (!mention) return
        setDraft(pastedTabId, (current) => appendMention(current, mention))
        const field = fieldRef.current
        if (field && tabIdRef.current === pastedTabId && mayTakeFocus(field)) field.focus()
      })
    }
    window.addEventListener('paste', onPaste, true)
    return () => window.removeEventListener('paste', onPaste, true)
  }, [setDraft])

  // 음성 받아쓰기(F2): 쓰던 글 뒤에 이어 붙이고, 고칠 수 있게 입력칸 끝에 커서를 둔다. (설정에 따라 바로 보낼 수 있다)
  useEffect(
    () =>
      onDictation((place) => place.kind === 'terminal', (spoken, send, place) => {
        // 다른 화면에서 막 돌아왔으면 이 입력칸은 아직 앞 탭을 가리킨다. 그래서 글은 말할 때 고른 탭에 넣고, 보내기는 지금 그 탭일 때만 한다.
        const toTabId = (place.kind === 'terminal' ? place.tabId : undefined) ?? tabIdRef.current
        const current = useDrafts.getState().drafts[toTabId] ?? ''
        const next = current.trim() ? `${current.trimEnd()} ${spoken}` : spoken
        // 설정 "받아쓴 뒤 바로 보내기": 보내면 비우고, 보내지 못하면(터미널이 꺼짐 등) 입력칸에 남긴다.
        const canSend = send && toTabId === tabIdRef.current && !isDisabledRef.current
        const isSent = canSend && onSubmitRef.current(next)
        if (isSent) rememberSent(toTabId, next)
        setDraft(toTabId, isSent ? '' : next)
        requestAnimationFrame(() => {
          const field = fieldRef.current
          if (!field) return
          // 입력칸은 한 줄 높이로 고정이라, 긴 글은 칸 안에서 넘긴다: 방금 받아쓴 끝부분이 보이게.
          field.scrollTop = field.scrollHeight
          if (!mayTakeFocus(field)) return
          field.focus()
          field.setSelectionRange(field.value.length, field.value.length)
        })
      }),
    [setDraft]
  )
  const phase = useDictation((state) => state.phase)
  const dictationTarget = useDictation((state) => state.target)
  const talkKey = useSettings((state) => state.settings.speechKey)
  const speechStatus = speechStatusOf(phase, useDictation((state) => state.notice), dictationTarget?.label, talkKey)
  const isModelBubbleShown = useIsModelBubbleShown()
  const noticeAction = useDictation((state) => state.noticeAction)
  // 녹음 중 테두리 빛은 글이 갈 입력칸에만 (Orchestrator로 가면 오른쪽 입력칸이 빛난다)
  const isListeningHere = phase !== 'idle' && dictationTarget?.kind !== 'orchestrator'

  function send(): void {
    if (!onSubmit(text)) return
    rememberSent(tabId, text)
    setDraft(tabId, '')
  }

  function submit(): void {
    if (isDisabled || text.trim() === '') return
    send()
    fieldRef.current?.focus()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    // 한글 조합 중의 Enter는 글자 확정용이므로 보내지 않는다.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      send()
      return
    }
    // 빈 칸에서 ↑·↓: 이 탭에 보낸 말 다시 부르기
    recallOnArrow(event, tabId, (sent) => setDraft(tabId, sent))
  }

  // 칸은 한 줄 높이라 여러 줄은 다 보이지 않는다. 모르고 여러 줄을 보내지 않게 단추에 줄 수를 보여 준다.
  const lineCount = text.trim().split('\n').length
  return (
    <div className={`input-bar${isListeningHere ? ` input-bar--${phase}` : ''}`}>
      <SpeechModelOffer />
      {speechStatus && !isModelBubbleShown && noticeAction === 'mic-settings' && (
        <div className="input-bar__speech input-bar__offer" role="group" aria-label={t('마이크 사용 안내')}>
          <span role="status">{speechStatus}</span>
          <button type="button" className="input-bar__offer-primary" onClick={openMicSettings}>
            {IS_MAC ? t('마이크 설정 열기') : t('Windows 마이크 설정 열기')}
          </button>
        </div>
      )}
      {speechStatus && !isModelBubbleShown && noticeAction === null && (
        <div className={`input-bar__speech${phase === 'idle' ? ' input-bar__speech--notice' : ''}`} role="status">
          {speechStatus}
        </div>
      )}
      <div className="input-bar__box">
        <textarea
          ref={fieldRef}
          className="input-bar__field"
          aria-label={t('터미널에 보낼 글')}
          placeholder={placeholderOf(target, isDisabled)}
          title={text === '' && !isDisabled ? fieldHint(target, talkKey) : undefined}
          value={text}
          disabled={isDisabled}
          rows={1}
          onChange={(event) => setDraft(tabId, event.target.value)}
          onKeyDown={handleKeyDown}
        />
        {accessory}
        <SavedRequests
          key={`saved-${tabId}`} // 모델 칩(accessory)의 key도 탭 번호라 겹치지 않게 한다. 탭을 옮기면 목록은 닫힌다.
          draft={text}
          isDisabled={isDisabled}
          onPick={(request) => {
            setDraft(tabId, (current) => appendRequest(current, request))
            focusAtEnd(fieldRef.current)
          }}
        />
        <button
          type="button"
          className="input-bar__send"
          disabled={isDisabled || text.trim() === ''}
          onClick={submit}
          aria-label={lineCount > 1 ? t('터미널에 {0}줄 보내기', lineCount) : t('터미널에 보내기')}
          title={t('보내기 (Enter)')}
        >
          {lineCount > 1 && <span>{t('{0}줄', lineCount)}</span>}
          <SendIcon />
        </button>
      </div>
    </div>
  )
}
