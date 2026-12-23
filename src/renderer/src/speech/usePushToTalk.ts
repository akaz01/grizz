// F2 누르고 말하기의 연결: 창 전체에서 F2를 지켜보고, 진짜 마이크·받아쓰기 엔진·입력칸을 상태 흐름(dictation.ts)에 잇는다.
import { useEffect } from 'react'
import { insertDictation } from '../state/inputBridge'
import { GLOBAL_SHELL_ID } from '../../../shared/ipc'
import { useSettings } from '../state/settingsStore'
import { existingGlobalShell, existingSession } from '../terminal/sessionRegistry'
import { createPushToTalk } from './dictation'
import { currentTarget, returnTo } from './dictationTarget'
import { MicRecorder } from './micRecorder'
import { installSpeechModelListener, offerModelDownload } from './speechModel'

/** 입력칸 테두리의 빛 세기. 1초에 8번 바뀌므로 React를 거치지 않고 바로 바꾼다. (아래 입력줄·Orchestrator 입력칸) */
function showLevel(level: number): void {
  for (const element of document.querySelectorAll<HTMLElement>('.input-bar, .composer__card')) {
    element.style.setProperty('--mic-level', level.toFixed(2))
  }
}

/** 창 전체에서 F2를 지켜본다. (터미널이 F2를 받지 않게 가장 먼저 가로챈다) */
export function usePushToTalk(): void {
  useEffect(() => {
    const talk = createPushToTalk({
      makeRecorder: (events) => new MicRecorder(events, useSettings.getState().settings.speechMicId),
      warm: () => window.multiterm.speech.warm(),
      transcribe: (samples) => window.multiterm.speech.transcribe(samples),
      insert: insertDictation,
      autoSend: () => useSettings.getState().settings.speechAutoSend,
      isAwaitingApproval: (target) => {
        if (target.kind !== 'terminal') return false
        const session = target.tabId === GLOBAL_SHELL_ID ? existingGlobalShell() : existingSession(target.tabId)
        // 탭의 "확인 필요" 표시는 안 보는 탭에만 붙으므로, 지금 화면의 글을 직접 본다.
        return session?.isAskingNow() ?? false
      },
      talkKey: () => useSettings.getState().settings.speechKey,
      pickTarget: currentTarget,
      returnTo,
      onModelMissing: offerModelDownload,
      showLevel,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    })
    // 설정에서 키를 바꿔도 다시 붙이지 않고, 누를 때마다 지금 설정을 본다.
    const isTalkKey = (event: KeyboardEvent): boolean => event.code === useSettings.getState().settings.speechKey
    /** 녹음을 시작한 키 (녹음 중에 설정에서 키를 바꿔도 이 키를 떼면 끝난다) */
    let heldCode: string | null = null
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!isTalkKey(event)) return
      // Ctrl·Alt 등과 함께 누른 키는 건드리지 않는다. (F4를 골라도 Alt+F4로 창을 닫을 수 있게)
      if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return
      event.preventDefault()
      event.stopPropagation() // 터미널(xterm)이 이 키를 받지 않게
      if (event.repeat) return
      heldCode = event.code
      talk.begin()
    }
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.code !== heldCode && !isTalkKey(event)) return
      event.preventDefault()
      event.stopPropagation()
      heldCode = null
      void talk.finish()
    }
    // 누른 채로 다른 창으로 가면 손을 떼는 것을 못 받으므로, 거기서 녹음을 끝낸다.
    const onBlur = (): void => {
      heldCode = null
      void talk.finish()
    }

    // 모델 내려받기 진행률 (받는 동안 입력줄 위에 보여 준다)
    const stopModelListener = installSpeechModelListener()
    window.addEventListener('keydown', onKeyDown, { capture: true })
    window.addEventListener('keyup', onKeyUp, { capture: true })
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true })
      window.removeEventListener('keyup', onKeyUp, { capture: true })
      window.removeEventListener('blur', onBlur)
      talk.dispose()
      stopModelListener()
    }
  }, [])
}
