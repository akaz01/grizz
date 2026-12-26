// 사용자 설정의 모양과 기본값 (메인이 settings.json에 저장한다)
import type { ShellKind } from './ipc'
import { IS_MAC } from './platform'
import { type Language, t } from './i18n'
import { DEFAULT_THEME, type Theme } from './theme'

/** 맡길 수 있는 AI. agy는 Google Antigravity CLI(Gemini)의 명령 이름이다 */
export type AgentKind = 'claude' | 'codex' | 'agy'
/** 누른 채로 말하는 키 (F1 도움말·F5 새로 고침·F6 초점·F10 메뉴·F11 전체 화면·F12 개발 도구는 뺀다) */
export type SpeechKey = 'F2' | 'F3' | 'F4' | 'F7' | 'F8' | 'F9'

/** 작업하는 AI를 자동으로 고를 때 사용자가 AI를 정해 두는 일 (design은 계획도 맡는다) */
export const AUTO_JOBS = ['design', 'build', 'visual', 'research'] as const
export type AutoJob = (typeof AUTO_JOBS)[number]
/** 작업하는 AI: 하나로 정하거나, 일의 종류에 맞게 자동으로 */
export type WorkerChoice = AgentKind | 'auto'

export interface Settings {
  version: 1
  /** Orchestrator가 일을 나눠 맡길 때, 따로 말하지 않으면 여는 AI ('auto': 일마다 autoAgents에서) */
  defaultAgent: WorkerChoice
  /** 자동일 때 일마다 맡는 AI */
  autoAgents: Readonly<Record<AutoJob, AgentKind>>
  /** "+ 지휘"로 여는 Orchestrator(지휘자)의 종류. 나눠 맡을 AI와 따로 고른다. */
  orchestratorAgent: AgentKind
  /** 모든 탭(AI 탭 포함)이 이 셸 위에서 실행된다. */
  defaultShell: ShellKind
  fontSize: number
  /** 다른 창을 보는 동안 일이 끝나거나 허락을 기다리면 Windows 알림을 띄운다. */
  notifyWhenDone: boolean
  /** 전문가형: 바뀐 줄 보기 · 파일 찾기 · git 정보를 더한다. (끄면 기본형: 쉬운 말만) */
  expertMode: boolean
  /** 음성 입력: 누른 채로 말하는 키 */
  speechKey: SpeechKey
  /** 음성 입력: 쓸 마이크 (빈 글이면 Windows 기본 마이크) */
  speechMicId: string
  /** 음성 입력: 받아쓴 글을 고치지 않고 바로 보낸다 (기본은 입력칸에 넣기만) */
  speechAutoSend: boolean
  /** 자주 쓰는 부탁 (입력칸 옆 책갈피에서 골라 넣는 글, 새것이 앞) */
  savedRequests: readonly string[]
  /** 화면 글의 언어. 저장된 값이 없으면 컴퓨터의 언어를 따른다. */
  language: Language
  /** 화면 색 (터미널까지 모두) */
  theme: Theme
  /** 모두 자동 수락을 처음 켤 때의 안내를 봤다 (한 번만 보여 준다) */
  hasSeenAcceptAll: boolean
}

export const AGENT_KINDS: readonly AgentKind[] = ['claude', 'codex', 'agy']
export const WINDOWS_SHELL_KINDS: readonly ShellKind[] = ['powershell', 'cmd', 'gitbash']
export const MAC_SHELL_KINDS: readonly ShellKind[] = ['zsh']
/** 이 컴퓨터에서 고를 수 있는 셸 (맨 앞이 기본) */
export const SHELL_KINDS = IS_MAC ? MAC_SHELL_KINDS : WINDOWS_SHELL_KINDS
export const SPEECH_KEYS: readonly SpeechKey[] = ['F2', 'F3', 'F4', 'F7', 'F8', 'F9']
/** 마이크 번호의 최대 길이 (화면이 보낸 값을 믿지 않는다) */
export const MAX_MIC_ID_LENGTH = 512
export const MIN_FONT_SIZE = 11
export const MAX_FONT_SIZE = 20

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  defaultAgent: 'claude',
  // 그 일에 맞는 계열이 있는 쪽: 설계 Fable(어려운 판단), 만들기 Sol(일상 코딩),
  // 화면 Terra(화면 작업·눈으로 확인), 조사 Haiku(많은 양을 빠르게). 사용량이 한쪽에 몰리지 않게도 나눴다.
  autoAgents: { design: 'claude', build: 'codex', visual: 'codex', research: 'claude' },
  orchestratorAgent: 'claude',
  defaultShell: SHELL_KINDS[0],
  fontSize: 14,
  notifyWhenDone: true,
  expertMode: false,
  speechKey: 'F2',
  speechMicId: '',
  speechAutoSend: false,
  savedRequests: [],
  language: 'ko',
  theme: DEFAULT_THEME,
  hasSeenAcceptAll: false
}

/** 화면이 한 번에 바꿀 수 있는 항목. 자주 쓰는 부탁은 하나씩 따로 저장한다. */
export type SettingsPatch = Partial<Omit<Settings, 'version' | 'savedRequests' | 'autoAgents'>> & {
  /** 바뀐 칸만 보낸다 (잇달아 바꿀 때 앞에 바꾼 칸을 옛 값으로 덮지 않게) */
  autoAgents?: Partial<Settings['autoAgents']>
}

export function shellLabel(shell: ShellKind): string {
  if (shell === 'cmd') return t('명령 프롬프트 (cmd)')
  if (shell === 'zsh') return 'zsh'
  return shell === 'gitbash' ? 'Git Bash' : 'PowerShell'
}

/** 프로젝트와 상관없이 늘 있는 맨 앞 탭의 이름 */
export function globalShellName(): string {
  return IS_MAC ? t('터미널') : 'PowerShell'
}

export const AGENT_LABEL: Record<AgentKind, string> = { claude: 'Claude', codex: 'Codex', agy: 'Gemini (agy)' }

/** 이 컴퓨터에서 쓸 수 있는 셸 */
export type AvailableShells = Record<ShellKind, boolean>
