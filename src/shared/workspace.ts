// 프로젝트(폴더)와 터미널 탭의 구조. 메인이 저장·관리하고 화면은 보여 주기만 한다.
import type { AutoAcceptMode } from './autoAccept'
import { AGENT_KINDS, type AgentKind } from './settings'

/** 탭 종류: 일반 셸, 또는 AI (Claude Code · Codex · agy(Gemini)) */
export type TabKind = 'shell' | AgentKind

export const TAB_KINDS: readonly TabKind[] = ['shell', ...AGENT_KINDS]

export interface Project {
  id: string
  name: string
  /** 프로젝트 폴더의 전체 경로 */
  path: string
}

/**
 * 지휘 기능에서 맡은 역할: 지휘자(일을 나눔), 일꾼(작업 하나를 함),
 * 보조 터미널(지휘자가 사용자 확인을 받아 명령 하나를 돌리는 셸 탭. 저장 파일에서 되살리지 않음). 보통 탭은 없음.
 */
export type TabRole = 'orchestrator' | 'worker' | 'helper'

export interface TerminalTab {
  id: string
  projectId: string
  title: string
  kind: TabKind
  role?: TabRole
  /** 지휘 번호 (지휘자·일꾼 탭) */
  runId?: string
  /** 맡은 작업 이름 (일꾼 탭) */
  taskId?: string
  /** 프로젝트 폴더 대신 이 폴더에서 시작한다. (격리 일꾼: git 별도 작업 폴더, 절대 경로) */
  workdir?: string
  /** 지휘 채팅의 Claude 대화 번호 (다시 켜거나 터미널 보기로 바꿔도 같은 대화를 이어 간다) */
  chatSessionId?: string
  /** 지휘자 탭만: 사용자가 고른 자동 수락 (없으면 매번 묻는다) */
  autoAccept?: Exclude<AutoAcceptMode, 'ask'>
  /** 모두 자동 수락을 켜기 전의 방식. isKept가 아니면 앱을 다시 켤 때 이것으로 돌아간다 */
  acceptBefore?: Exclude<AutoAcceptMode, 'all'>
  /** 모두 자동 수락을 앱을 다시 켜도 유지한다 (acceptBefore가 없으면 이 칸이 생기기 전에 고른 것이라 유지한다) */
  isAcceptKept?: boolean
  /** 보통 AI 탭의 대화 번호 (앱을 다시 켜거나 탭을 다시 시작해도 하던 대화를 이어 간다) */
  agentSessionId?: string
  /** 터미널에서 사용자가 직접 켠 AI를 앱이 알아본 탭 (AI가 끝나면 다시 보통 터미널이 된다) */
  isDetected?: boolean
  /** 알아본 AI가 프로젝트 폴더가 아닌 곳에서 돈다 (그 대화는 프로젝트 폴더에서 이어 갈 수 없다) */
  isElsewhere?: boolean
  /** 사용자가 직접 연 탭을 지휘자에게 잠시 맡긴 것 (일이 끝나면 닫지 않고 보통 탭으로 돌려준다. 저장하지 않음) */
  isAdopted?: boolean
  /** 사용자가 이름을 직접 바꾼 탭 (Claude·Codex가 정한 터미널 이름으로 덮지 않는다) */
  isRenamed?: boolean
}

export interface WorkspaceState {
  version: 1
  projects: Project[]
  tabs: TerminalTab[]
  activeProjectId: string | null
  /** 프로젝트마다 마지막으로 보던 탭 */
  activeTabIds: Record<string, string>
}

export const EMPTY_WORKSPACE: WorkspaceState = {
  version: 1,
  projects: [],
  tabs: [],
  activeProjectId: null,
  activeTabIds: {}
}
