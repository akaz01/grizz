// 설정 값 읽기·검사 규칙 (화면이 보낸 값은 믿지 않는다)
import type { Result } from '../../shared/ipc'
import { isSavedRequest, MAX_SAVED_REQUESTS } from '../../shared/savedRequests'
import {
  AGENT_KINDS,
  AUTO_JOBS,
  DEFAULT_SETTINGS,
  MAX_FONT_SIZE,
  MAX_MIC_ID_LENGTH,
  MIN_FONT_SIZE,
  SHELL_KINDS,
  SPEECH_KEYS,
  type AgentKind,
  type AutoJob,
  type Settings,
  type SpeechKey,
  type WorkerChoice
} from '../../shared/settings'
import type { ShellKind } from '../../shared/ipc'
import { isLanguage, t, type Language } from '../../shared/i18n'
import { isTheme } from '../../shared/theme'

type Fields = Record<string, unknown>

const isRecord = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const isAgent = (value: unknown): value is AgentKind => AGENT_KINDS.includes(value as AgentKind)
const isWorkerChoice = (value: unknown): value is WorkerChoice => value === 'auto' || isAgent(value)
/** 일마다 맡는 AI: 아는 칸만 읽고, 틀린 칸은 fallback으로 채운다 */
const readAutoAgents = (source: Fields, fallback: Settings['autoAgents']): Settings['autoAgents'] =>
  Object.fromEntries(AUTO_JOBS.map((job) => [job, isAgent(source[job]) ? source[job] : fallback[job]])) as Record<AutoJob, AgentKind>
const isShell = (value: unknown, shells: readonly ShellKind[]): value is ShellKind => shells.includes(value as ShellKind)
const isSpeechKey = (value: unknown): value is SpeechKey => SPEECH_KEYS.includes(value as SpeechKey)
const isMicId = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_MIC_ID_LENGTH
const isFontSize = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= MIN_FONT_SIZE && value <= MAX_FONT_SIZE

/** 저장 파일을 읽는다. 틀리거나 없는 항목은 기본값으로 채운다. (언어는 컴퓨터의 언어) */
export function parseSettings(raw: unknown, systemLanguage: Language = DEFAULT_SETTINGS.language, shells: readonly ShellKind[] = SHELL_KINDS): Settings {
  const source = isRecord(raw) ? raw : {}
  return {
    version: 1,
    defaultAgent: isWorkerChoice(source.defaultAgent) ? source.defaultAgent : DEFAULT_SETTINGS.defaultAgent,
    autoAgents: readAutoAgents(isRecord(source.autoAgents) ? source.autoAgents : {}, DEFAULT_SETTINGS.autoAgents),
    orchestratorAgent: isAgent(source.orchestratorAgent) ? source.orchestratorAgent : DEFAULT_SETTINGS.orchestratorAgent,
    defaultShell: isShell(source.defaultShell, shells) ? source.defaultShell : shells[0],
    fontSize: isFontSize(source.fontSize) ? source.fontSize : DEFAULT_SETTINGS.fontSize,
    notifyWhenDone: typeof source.notifyWhenDone === 'boolean' ? source.notifyWhenDone : DEFAULT_SETTINGS.notifyWhenDone,
    expertMode: typeof source.expertMode === 'boolean' ? source.expertMode : DEFAULT_SETTINGS.expertMode,
    speechKey: isSpeechKey(source.speechKey) ? source.speechKey : DEFAULT_SETTINGS.speechKey,
    speechMicId: isMicId(source.speechMicId) ? source.speechMicId : DEFAULT_SETTINGS.speechMicId,
    speechAutoSend: typeof source.speechAutoSend === 'boolean' ? source.speechAutoSend : DEFAULT_SETTINGS.speechAutoSend,
    savedRequests: Array.isArray(source.savedRequests)
      ? [...new Set(source.savedRequests.filter(isSavedRequest))].slice(0, MAX_SAVED_REQUESTS)
      : DEFAULT_SETTINGS.savedRequests,
    language: isLanguage(source.language) ? source.language : systemLanguage,
    theme: isTheme(source.theme) ? source.theme : DEFAULT_SETTINGS.theme,
    hasSeenAcceptAll: source.hasSeenAcceptAll === true
  }
}

/** 화면이 보낸 일부 변경을 검사해서 적용한 새 설정을 만든다. */
export function mergeSettings(current: Settings, patch: unknown, shells: readonly ShellKind[] = SHELL_KINDS): Result<Settings> {
  const invalid: Result<Settings> = { ok: false, error: t('설정 값이 올바르지 않아요.') }
  if (!isRecord(patch)) return invalid
  const next: Settings = { ...current }
  if ('defaultAgent' in patch) {
    if (!isWorkerChoice(patch.defaultAgent)) return invalid
    next.defaultAgent = patch.defaultAgent
  }
  if ('autoAgents' in patch) {
    const given = patch.autoAgents
    const changed = isRecord(given) ? AUTO_JOBS.filter((job) => job in given) : []
    if (!isRecord(given) || changed.length === 0 || !changed.every((job) => isAgent(given[job]))) return invalid
    next.autoAgents = readAutoAgents(given, current.autoAgents)
  }
  if ('orchestratorAgent' in patch) {
    if (!isAgent(patch.orchestratorAgent)) return invalid
    next.orchestratorAgent = patch.orchestratorAgent
  }
  if ('defaultShell' in patch) {
    if (!isShell(patch.defaultShell, shells)) return invalid
    next.defaultShell = patch.defaultShell
  }
  if ('notifyWhenDone' in patch) {
    if (typeof patch.notifyWhenDone !== 'boolean') return invalid
    next.notifyWhenDone = patch.notifyWhenDone
  }
  if ('expertMode' in patch) {
    if (typeof patch.expertMode !== 'boolean') return invalid
    next.expertMode = patch.expertMode
  }
  if ('speechKey' in patch) {
    if (!isSpeechKey(patch.speechKey)) return invalid
    next.speechKey = patch.speechKey
  }
  if ('speechMicId' in patch) {
    if (!isMicId(patch.speechMicId)) return invalid
    next.speechMicId = patch.speechMicId
  }
  if ('speechAutoSend' in patch) {
    if (typeof patch.speechAutoSend !== 'boolean') return invalid
    next.speechAutoSend = patch.speechAutoSend
  }
  if ('language' in patch) {
    if (!isLanguage(patch.language)) return invalid
    next.language = patch.language
  }
  if ('theme' in patch) {
    if (!isTheme(patch.theme)) return invalid
    next.theme = patch.theme
  }
  if ('hasSeenAcceptAll' in patch) {
    if (typeof patch.hasSeenAcceptAll !== 'boolean') return invalid
    next.hasSeenAcceptAll = patch.hasSeenAcceptAll
  }
  if ('fontSize' in patch) {
    if (typeof patch.fontSize !== 'number' || !Number.isFinite(patch.fontSize)) return invalid
    next.fontSize = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(patch.fontSize)))
  }
  return { ok: true, data: next }
}
