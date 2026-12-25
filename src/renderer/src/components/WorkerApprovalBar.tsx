import { useEffect, useState, type ReactNode } from 'react'
import {
  GIT_RISK_NOT_INSPECTED,
  type ApprovalPrompt,
  type ApprovalReply,
  type CommandApprovalPrompt,
  type LimitApprovalPrompt,
  type RelayApprovalPrompt,
  type WorkerApprovalPrompt
} from '../../../shared/ipc'
import { AGENT_LABEL, shellLabel } from '../../../shared/settings'
import { WarnIcon } from './icons'
import { alertPrompt } from '../state/alerts'
import { parseApprovalPrompt } from '../state/approvalPrompt'
import { t } from '../../../shared/i18n'
import { boldText, useLanguage } from '../state/language'

/**
 * 새 질문이 뜬 뒤 이 시간 동안은 단추를 누를 수 없다.
 * (앞 질문에 답하려던 클릭·Enter가 막 바뀐 다음 질문에 답하지 않게)
 */
const ARM_DELAY_MS = 800

/** 질문이 뜨고 잠시 뒤에 true (질문마다 key로 새로 만들어지므로 처음부터 다시 센다) */
function useArmed(): boolean {
  const [isArmed, setArmed] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), ARM_DELAY_MS)
    return () => clearTimeout(timer)
  }, [])
  return isArmed
}

/** 프로젝트 git에 명령을 실행하는 설정이 있을 때 붙이는 한 줄 (남에게 받은 프로젝트일 수 있으니) */
function GitRiskNote({ risks }: { risks: readonly string[] | undefined }) {
  useLanguage()
  if (!risks || risks.length === 0) return null
  const found = risks.filter((risk) => risk !== GIT_RISK_NOT_INSPECTED)
  const what =
    found.length > 0
      ? t('이 프로젝트의 git에 스스로 명령을 실행하는 설정이 있어요({0})', found.join(', '))
      : t('이 프로젝트의 git 설정을 확인하지 못했어요')
  return (
    <div className="askcard__warn">
      {what}. {t('직접 만들었거나 믿을 수 있는 프로젝트일 때만 허용하세요.')}
    </div>
  )
}

interface AskCardProps {
  requestId: string
  /** 읽어 주는 이름 */
  label: string
  /** 묻는 한 문장 */
  title: ReactNode
  /** 제목 옆의 작은 글 (프로젝트 이름) */
  place: string
  children: ReactNode
  /** 허용 단추의 글 */
  action: string
  /** 거절 단추의 글 (없으면 "거절") */
  refusal?: string
  /** "이 대화 동안 허용"도 보여 줄지 */
  canAllowAlways?: boolean
  answer(reply: ApprovalReply): void
}

/**
 * 확인 카드: 묻는 말 → 내용 → 오른쪽 아래에 단추. (대화창의 허락 카드와 같은 모양)
 * 질문이 뜬 직후에는 단추가 잠시 눌리지 않고, 저절로 초점을 받지 않는다.
 */
function AskCard({ requestId, label, title, place, children, action, refusal, canAllowAlways, answer }: AskCardProps) {
  useLanguage()
  const isArmed = useArmed()
  const describedBy = `approval-${requestId}`
  return (
    <div className="askcard" role="alertdialog" aria-label={label} aria-describedby={describedBy}>
      <div id={describedBy} className="askcard__body">
        <div className="askcard__title">
          <WarnIcon size={14} />
          <span>{title}</span>
          <span className="askcard__place">{place}</span>
        </div>
        {children}
      </div>
      <div className="askcard__actions">
        <button type="button" className="askcard__deny" disabled={!isArmed} onClick={() => answer(false)}>
          {refusal ?? t('거절')}
        </button>
        {canAllowAlways && (
          <button type="button" disabled={!isArmed} title={t('이 대화가 끝날 때까지, 다시 고쳐도 이 스크립트는 묻지 않아요')} onClick={() => answer('always')}>
            {t('이 대화 동안 허용')}
          </button>
        )}
        <button type="button" className="askcard__allow" disabled={!isArmed} onClick={() => answer(true)}>
          {action}
        </button>
      </div>
    </div>
  )
}

/** 이유는 Orchestrator가 쓴 글이라 따로 둔다. (명령·폴더·셸 정보처럼 보이지 않게) */
function Why({ text }: { text: string }) {
  return text ? <div className="askcard__why">{t('(Orchestrator가 적은 이유: “{0}”)', text)}</div> : null
}

/**
 * Orchestrator가 터미널에서 명령을 실행하려 할 때 (매번 묻는다. 사용자는 명령을 고칠 수 없고 고르기만 한다)
 * 명령은 자르지 않고 고정폭 글꼴로 줄바꿈해서 모두 보여 준다.
 */
function CommandAsk({ prompt, answer }: { prompt: CommandApprovalPrompt; answer(reply: ApprovalReply): void }) {
  useLanguage()
  // 다시 실행: 그 터미널의 지금 셸을 끄고 이 명령을 다시 실행한다는 것을 드러낸다.
  const title = prompt.restartOf
    ? boldText('터미널 <b>‘{0}’</b>을 끄고 이 명령을 다시 실행할까요?', prompt.restartOf)
    : prompt.exec
      ? t('이 명령을 실행하고 결과를 Orchestrator에게 줄까요?')
      : t('이 명령을 실행해도 될까요?')
  return (
    <AskCard
      requestId={prompt.requestId}
      label={t('명령 실행 확인')}
      title={title}
      place={prompt.projectName}
      action={prompt.concern ? t('이번만') : t('실행')}
      canAllowAlways={prompt.concern !== undefined}
      answer={answer}
    >
      <code className="askcard__code">{prompt.command}</code>
      {prompt.concern && <div className="askcard__warn">{prompt.concern}</div>}
      <div className="askcard__meta">
        {t('폴더')} <code className="askcard__path">{prompt.cwd}</code> · {t('{0}에서 실행', shellLabel(prompt.shell))}
        {/* exec: 터미널 탭 없이 한 번 실행하고, 출력은 Orchestrator가 받는다. (Codex 보안 상자 밖, 사용자 권한으로 돈다) */}
        {prompt.exec && <> · {t('창 없이 최대 {0}초 · 보안 상자 없이 내 권한으로 실행돼요', prompt.exec.timeoutSeconds)}</>}
      </div>
      <Why text={prompt.why} />
    </AskCard>
  )
}

/** Orchestrator가 동시에 일하는 일꾼 수를 기본(5명)보다 늘리려 할 때 (이 지휘에만 적용) */
function LimitAsk({ prompt, answer }: { prompt: LimitApprovalPrompt; answer(reply: ApprovalReply): void }) {
  useLanguage()
  return (
    <AskCard
      requestId={prompt.requestId}
      label={t('일꾼 수 늘리기 확인')}
      title={t('동시에 일하는 일꾼을 {0}명까지 늘릴까요?', prompt.max)}
      place={prompt.projectName}
      action={t('허용')}
      answer={answer}
    >
      <div className="askcard__meta">{t('지금은 {0}명이에요. 일꾼이 많을수록 사용량이 그만큼 늘어요. 이 지휘에만 적용돼요.', prompt.current)}</div>
      <Why text={prompt.why} />
    </AskCard>
  )
}

/** 맡은 AI가 사용량 한도에 걸려 다른 AI가 이어받으려 할 때 (지휘마다 처음 한 번) */
function RelayAsk({ prompt, answer }: { prompt: RelayApprovalPrompt; answer(reply: ApprovalReply): void }) {
  useLanguage()
  return (
    <AskCard
      requestId={prompt.requestId}
      label={t('이어받기 확인')}
      title={t('{0}가 이어받을까요?', AGENT_LABEL[prompt.to])}
      place={prompt.projectName}
      action={t('이어서 하기')}
      refusal={t('기다리기')}
      answer={answer}
    >
      <div>
        {prompt.taskId} {prompt.taskTitle}
      </div>
      <div className="askcard__meta">{t('{0}가 사용량 한도에 걸렸어요. 이 지휘에서는 다음부터 묻지 않고 이어 갈게요.', AGENT_LABEL[prompt.from])}</div>
    </AskCard>
  )
}

/** 지휘자가 일꾼을 띄우거나(지휘마다 한 번) 사용자가 열어 둔 탭에 작업을 맡기려 할 때(탭마다 매번) */
function WorkerAsk({ prompt, answer }: { prompt: WorkerApprovalPrompt; answer(reply: ApprovalReply): void }) {
  useLanguage()
  const task = `${prompt.taskId} ${prompt.taskTitle}`
  if (prompt.tabTitle) {
    return (
      <AskCard
        requestId={prompt.requestId}
        label={t('탭 맡기기 허용')}
        title={boldText('<b>내가 열어 둔 ‘{0}’ 탭</b>에 작업을 맡길까요?', prompt.tabTitle)}
        place={prompt.projectName}
        action={t('맡기기')}
        answer={answer}
      >
        <div>{task}</div>
        <div className="askcard__meta">
          {t('맡기면 그 탭에 작업 지시가 입력되고, Orchestrator가 그 탭의 화면(지난 대화 포함)을 읽고 지시를 더 넣을 수 있어요. 끝나면 탭을 그대로 돌려받아요. 허락 없이 고치는 모드가 화면에 보이면 맡기지 않지만, 보이지 않는 설정까지는 알 수 없어요. 입력칸에 쓰던 글이 있으면 먼저 비워 주세요.')}
        </div>
        <GitRiskNote risks={prompt.gitRisks} />
      </AskCard>
    )
  }
  return (
    <AskCard requestId={prompt.requestId} label={t('일꾼 띄우기 허용')} title={t('일꾼을 띄울까요?')} place={prompt.projectName} action={t('허용')} answer={answer}>
      {/* 모델 배정은 같은 줄 안에 "T1 제목 · Claude Sonnet" 꼴로 */}
      <div>
        {task} · {prompt.model ?? AGENT_LABEL[prompt.agent]}
      </div>
      <div className="askcard__meta">{t('허용하면 이 지휘에서는 일꾼을 다시 묻지 않아요. 일꾼은 고칠 때마다 허락을 물어요.')}</div>
      <GitRiskNote risks={prompt.gitRisks} />
    </AskCard>
  )
}

/** 메인이 사용자에게 묻는 것을 카드로 하나씩 보여 준다. (모양이 틀린 질문은 띄우지 않는다) */
export function WorkerApprovalBar() {
  const [prompts, setPrompts] = useState<ApprovalPrompt[]>([])

  useEffect(() => {
    let isActive = true
    // 같은 질문이 두 번 오면(다시 받기와 겹칠 때) 한 번만 둔다.
    const add = (raw: unknown): void => {
      const prompt = parseApprovalPrompt(raw)
      if (!prompt || !isActive) return
      setPrompts((current) => (current.some((item) => item.requestId === prompt.requestId) ? current : [...current, prompt]))
    }
    const offRequest = window.multiterm.orchestration.onApprovalRequest((raw) => {
      add(raw)
      const prompt = parseApprovalPrompt(raw)
      if (prompt) alertPrompt(prompt)
    })
    // 화면을 새로 고쳤으면 메인이 지금 묻고 있는 질문을 다시 받아 온다.
    void window.multiterm.orchestration
      .getCurrentApproval()
      .then(add)
      .catch(() => undefined)
    // 답을 기다리다 시간이 다 된 질문은 거둔다.
    const offCancel = window.multiterm.orchestration.onApprovalCancel((requestId) =>
      setPrompts((current) => current.filter((prompt) => prompt.requestId !== requestId))
    )
    return () => {
      isActive = false
      offRequest()
      offCancel()
    }
  }, [])

  const prompt = prompts[0]
  if (!prompt) return null

  const answer = (reply: ApprovalReply): void => {
    window.multiterm.orchestration.replyApproval(prompt.requestId, reply)
    // 답한 그 질문만 지운다. (그사이 목록이 바뀌었어도 다른 질문을 지우지 않게)
    setPrompts((current) => current.filter((item) => item.requestId !== prompt.requestId))
  }

  // 질문마다 key를 달리 줘서 카드(단추·초점)를 다시 쓰지 않고 새로 만든다.
  if (prompt.kind === 'command') return <CommandAsk key={prompt.requestId} prompt={prompt} answer={answer} />
  if (prompt.kind === 'limit') return <LimitAsk key={prompt.requestId} prompt={prompt} answer={answer} />
  if (prompt.kind === 'relay') return <RelayAsk key={prompt.requestId} prompt={prompt} answer={answer} />
  return <WorkerAsk key={prompt.requestId} prompt={prompt} answer={answer} />
}
