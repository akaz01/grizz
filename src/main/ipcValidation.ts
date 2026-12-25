// 화면에서 들어온 값은 믿지 않고, 메인에서 한 번 더 모양을 확인한다.
import type { PtyCreateRequest, Result, WorkspaceCommand } from '../shared/ipc'
import { TAB_KINDS, type TabKind } from '../shared/workspace'
import { isAutoAcceptMode } from '../shared/autoAccept'
import { t } from '../shared/i18n'

const MAX_DIMENSION = 1000
const MAX_PATH_LENGTH = 1024
const MAX_TEXT_LENGTH = 200
const MAX_LIST_LENGTH = 500
const MAX_URL_LENGTH = 2048
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

type Fields = Record<string, unknown>

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isDimension(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_DIMENSION
}

const isId = (value: unknown): value is string => typeof value === 'string' && ID_PATTERN.test(value)
/** 프로젝트·탭 번호 형식인지 확인한다. */
export const isEntityId = isId
const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max
const isIdList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= MAX_LIST_LENGTH && value.every(isId)

export function isTerminalSize(cols: unknown, rows: unknown): boolean {
  return isDimension(cols) && isDimension(rows)
}

export function isPtyId(value: unknown): value is string {
  return typeof value === 'string' && /^pty-\d+$/.test(value)
}

/** 기본 브라우저로 열어도 되는 주소인지 확인한다. (http/https만 허용) */
export function isExternalUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_URL_LENGTH) return false
  try {
    const { protocol } = new URL(value)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

export function parseCreateRequest(input: unknown): Result<PtyCreateRequest> {
  if (!isRecord(input) || !isId(input.tabId) || !isTerminalSize(input.cols, input.rows)) {
    return { ok: false, error: t('터미널을 만드는 요청이 올바르지 않아요.') }
  }
  return { ok: true, data: { tabId: input.tabId, cols: input.cols as number, rows: input.rows as number } }
}

/** 요청 종류마다 필요한 값만 골라 새 객체로 만든다. 모양이 틀리면 null. */
function pickCommand(input: Fields): WorkspaceCommand | null {
  switch (input.type) {
    case 'addProject':
      return isText(input.path, MAX_PATH_LENGTH) ? { type: 'addProject', path: input.path } : null
    case 'renameProject':
      return isId(input.projectId) && isText(input.name, MAX_TEXT_LENGTH)
        ? { type: 'renameProject', projectId: input.projectId, name: input.name }
        : null
    case 'removeProject':
      return isId(input.projectId) ? { type: 'removeProject', projectId: input.projectId } : null
    case 'reorderProjects':
      return isIdList(input.projectIds) ? { type: 'reorderProjects', projectIds: input.projectIds } : null
    case 'createTab':
      return isId(input.projectId) && TAB_KINDS.includes(input.kind as TabKind)
        ? { type: 'createTab', projectId: input.projectId, kind: input.kind as TabKind }
        : null
    case 'closeTab':
      return isId(input.tabId) ? { type: 'closeTab', tabId: input.tabId } : null
    case 'renameTab':
      return isId(input.tabId) && isText(input.title, MAX_TEXT_LENGTH)
        ? { type: 'renameTab', tabId: input.tabId, title: input.title }
        : null
    case 'reorderTabs':
      return isId(input.projectId) && isIdList(input.tabIds)
        ? { type: 'reorderTabs', projectId: input.projectId, tabIds: input.tabIds }
        : null
    case 'startOrchestrator':
      return isId(input.projectId) ? { type: 'startOrchestrator', projectId: input.projectId } : null
    case 'setAutoAccept':
      if (!isId(input.tabId) || !isAutoAcceptMode(input.mode) || !['undefined', 'boolean'].includes(typeof input.isKept)) return null
      return { type: 'setAutoAccept', tabId: input.tabId, mode: input.mode, ...(typeof input.isKept === 'boolean' ? { isKept: input.isKept } : {}) }
    case 'setActive':
      return isId(input.projectId) && (input.tabId === null || isId(input.tabId))
        ? { type: 'setActive', projectId: input.projectId, tabId: input.tabId }
        : null
    default:
      return null
  }
}

export function parseWorkspaceCommand(input: unknown): Result<WorkspaceCommand> {
  const command = isRecord(input) ? pickCommand(input) : null
  return command ? { ok: true, data: command } : { ok: false, error: t('요청이 올바르지 않아요.') }
}
