// 허락 요청을 쉬운 말로: "무엇을 해도 될까요?" 한 문장과 위험 정도. (화면과 무관한 계산)
import { t, type TextKey } from '../../../shared/i18n'
import { toProjectRelative } from './fileViewModel'

export type PermissionRisk = 'read' | 'change' | 'run' | 'other'

export interface PermissionText {
  /** 사용자에게 묻는 한 문장 */
  question: string
  risk: PermissionRisk
  riskLabel: string
  /** 한 줄 요약(명령·검색어)을 질문 아래에 따로 보여 줄지 (파일 경로는 질문에 이미 들어 있다) */
  showsSummary: boolean
}

const RISK_LABEL: Record<PermissionRisk, TextKey> = {
  read: '읽기만 해요',
  change: '파일을 바꿔요',
  run: '명령을 실행해요',
  other: '확인이 필요해요'
}

const READ_FILE = new Set(['Read', 'NotebookRead'])
const SEARCH = new Set(['Glob', 'Grep', 'LS'])
const WEB = new Set(['WebFetch', 'WebSearch'])
const CHANGE_FILE = new Set(['Edit', 'MultiEdit', 'NotebookEdit'])
const RUN = new Set(['Bash', 'PowerShell'])
const DELEGATE = new Set(['Task', 'Agent'])

function make(question: string, risk: PermissionRisk, showsSummary: boolean): PermissionText {
  return { question, risk, riskLabel: t(RISK_LABEL[risk]), showsSummary }
}

/** 프로젝트 안의 파일이면 앞의 긴 폴더 경로를 뺀다. (밖의 파일은 어디인지 알 수 있게 전체 경로 그대로) */
export function inProject(summary: string, projectPath: string): string {
  return /^[A-Za-z]:[\\/]/.test(summary) ? (toProjectRelative(projectPath, summary) ?? summary) : summary
}

export function permissionText(toolName: string, summary: string): PermissionText {
  if (toolName === 'Write') return make(t('{0} 파일을 만들거나 바꿔도 될까요?', summary), 'change', false)
  if (CHANGE_FILE.has(toolName)) return make(t('{0} 파일을 고쳐도 될까요?', summary), 'change', false)
  if (READ_FILE.has(toolName)) return make(t('{0} 파일을 읽어도 될까요?', summary), 'read', false)
  if (SEARCH.has(toolName)) return make(t('프로젝트에서 파일을 찾아봐도 될까요?'), 'read', true)
  if (WEB.has(toolName)) return make(t('웹에서 찾아봐도 될까요?'), 'read', true)
  if (RUN.has(toolName)) return make(t('이 명령을 실행해도 될까요?'), 'run', true)
  if (DELEGATE.has(toolName)) return make(t('하위 작업을 맡겨도 될까요?'), 'other', true)
  return make(t('{0} 기능을 써도 될까요?', toolName), 'other', true)
}
