// agy(Gemini) 지휘자·일꾼 탭에 거는 권한 설정을 만든다. 사용자의 agy 설정 파일은 읽지도 고치지도 않는다:
// 앱이 userData에 따로 만든 설정을 그 실행에만 `--settings`로 준다.
// 아래 규칙은 모두 진짜 agy 1.6.2로 확인했다. (2026-12-23)
// - agentMode "" + toolPermission "request-review": 고치기와 명령을 모두 사용자에게 묻는다. (사용자가 자동 모드를 기본으로 두었어도)
// - 우선순위는 deny > ask > allow: ask에 적으면 사용자가 전에 넓게 허락해 둔 것도 다시 묻는다.
// - 한계: 파일 쓰기 규칙에는 "~만 빼고"가 없다. 사용자가 agy에 프로젝트 폴더 쓰기를 늘 허락해 두었다면 지휘자도 묻지 않고 쓴다. (일꾼은 묻는다)
// - 프로젝트 폴더를 믿을지는 agy가 처음에 사용자에게 직접 묻는다. (앱이 대신 믿는다고 하면 프로젝트에 든 hook이 묻지 않고 돈다)
import { createHash } from 'node:crypto'
import { mkdir, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { RISKY_COMMAND_BODY, type AutoAcceptMode } from '../../shared/autoAccept'
import { KNOWN_COMMAND_BODY_ANY_SHELL, SECRET_READ_BODY } from '../../shared/plainCommand'
import type { Result } from '../../shared/ipc'
import { CLI_NAME } from '../../shared/control'
import { CONTROL_LINE_BODY } from '../../shared/controlCommandLine'
import { t, type TextKey } from '../../shared/i18n'
import { writeIfChanged } from '../control/cliInstall'
import { AGY_CONFIG_FOLDERS } from './agyProject'
import { extraAutoLines, insideLine, outsideLine, type AgyProject } from './agyRules'
import { findNestedSettings } from './guardedSettings'
import { findOutsideLinks, isRepositoryAbove } from './projectPlace'
import { hasSecrets } from './secretView'

export type AgyRole = 'orchestrator' | 'worker'

export const AGY_SETTINGS_NAME: Record<AgyRole, string> = {
  orchestrator: 'agy-orchestrator-settings.json',
  worker: 'agy-worker-settings.json'
}

/**
 * 설정 파일 이름. 자동 수락마다, 프로젝트마다 따로 둔다: 규칙에 프로젝트에서 본 것이 들어가므로
 * 다른 프로젝트나 다르게 고른 두 지휘자가 서로의 설정을 덮어쓰지 않게
 */
export function agySettingsName(role: AgyRole, mode: AutoAcceptMode, projectPath?: string): string {
  if (role !== 'orchestrator' || mode === 'ask') return AGY_SETTINGS_NAME[role]
  const mark = projectPath === undefined ? '' : `-${createHash('sha256').update(projectPath.toLowerCase()).digest('hex').slice(0, 12)}`
  return `agy-orchestrator-${mode}${mark}-settings.json`
}

/** JavaScript 정규식을 agy(Go 정규식)가 읽는 모양으로: \uHHHH 를 \x{HHHH} 로 바꾼다. */
export const toGoPattern = (pattern: string): string => pattern.replace(/\\u([0-9A-F]{4})/g, String.raw`\x{$1}`)

/** 셸이 특별하게 읽는 글자 ($ % & ( ) ; < > ` { | } 와 줄바꿈) */
const SHELL_CHARS = String.raw`[\x24\x25\x26\x28\x29\x3B\x3C\x3E\x60\x7B\x7C\x7D\r\n]`

/**
 * "mterm 명령 하나"가 아닌 줄. Go 정규식에는 "~가 아닌"이 없어서 첫 글자부터 하나씩 갈라 적는다.
 * (mterm 으로 시작하지 않거나, 셸이 특별하게 읽는 글자가 하나라도 있으면 맞는다)
 */
export const OTHER_COMMAND = ((): string => {
  const start = `${CLI_NAME} `
  const differsAt = [...start].map((char, index) => `${start.slice(0, index)}(?:[^${char}].*)?`)
  return `(?s)(?:${differsAt.join('|')}|.*${SHELL_CHARS}.*)`
})()

/** 되돌리기 어려운 일이 하나라도 든 줄 (규칙은 줄 전체와 맞아야 하므로 앞뒤에 아무 글이나 둔다) */
export const RISKY_LINE = `(?is).*${toGoPattern(`(?:${RISKY_COMMAND_BODY}|${SECRET_READ_BODY})`)}.*`
/** 안전하다고 아는 명령만으로 된 줄 */
export const KNOWN_LINE = `(?i)${toGoPattern(KNOWN_COMMAND_BODY_ANY_SHELL)}`

/** 명령·파일 쓰기 규칙이 닿지 않는 것: 사용자가 전에 허락해 둔 MCP 도구와 브라우저 */
const OTHER_TOOLS = ['mcp(*)', 'execute_url(*)'] as const

/** 고치면 묻는 규칙이나 저절로 도는 명령이 바뀌는 곳 (guardedSettings.ts). 프로젝트에 쓰는 것을 허락해도 여기는 묻는다 */
const GUARDED_PLACES: readonly string[] = ['.git', '.claude', '.codex', '.gemini', '.mcp.json', '.npmrc', ...AGY_CONFIG_FOLDERS]

/** 이 폴더들을 읽을 때 묻는 규칙. agy는 임시 폴더를 묻지 않고 읽는다 (1.6.4에서 확인, 2026-12-26) */
const readRules = (folders: readonly string[]): string[] => folders.map((folder) => `read_file(${folder})`)

/**
 * 그 역할의 `--settings` 내용.
 * agy는 Windows 임시 폴더 안이면 묻지 않고 쓰므로 다시 묻게 한다. (일꾼은 모든 쓰기를, 지휘자는 임시 폴더를)
 */
export function agySettings(role: AgyRole, tempDirs: readonly string[], mode: AutoAcceptMode = 'ask', project?: AgyProject): string {
  const isOrchestrator = role === 'orchestrator'
  if (isOrchestrator && mode !== 'ask') return autoAcceptSettings(mode, tempDirs, project)
  const askWrites = isOrchestrator ? [...GUARDED_PLACES, ...tempDirs] : ['*']
  const settings = {
    agentMode: '',
    toolPermission: 'request-review',
    allowNonWorkspaceAccess: false,
    permissions: {
      // 지휘자는 지시문·전달 글을 쓰는 폴더 하나만 묻지 않고 쓴다.
      allow: [`command(regex:${toGoPattern(CONTROL_LINE_BODY)})`, ...(isOrchestrator ? ['write_file(.multiterm/runs)'] : [])],
      ask: [`command(regex:${OTHER_COMMAND})`, ...askWrites.map((path) => `write_file(${path})`), ...(isOrchestrator ? readRules(tempDirs) : []), ...OTHER_TOOLS],
      deny: []
    }
  }
  return `${JSON.stringify(settings, null, 2)}\n`
}

/**
 * 자동 수락을 고른 지휘자의 설정. 어느 규칙에도 맞지 않는 것은 agy가 묻는다(request-review).
 * auto: 안전하다고 아는 명령만 더 허락하고, 되돌리기 어려운 말이 들었으면 다시 묻는다(ask가 allow보다 먼저다).
 *       파일 쓰기는 매번 묻기와 같다: 규칙이 폴더 단위라 비밀·설정 파일을 하나하나 뺄 수 없다.
 * all: 프로젝트 안의 일이라고 글자만으로 알 수 있는 명령과, 프로젝트 폴더에 쓰는 것만 더 허락한다. (agyRules.ts)
 *      MCP 도구와 브라우저는 무엇을 여는지 규칙으로 볼 수 없어 묻는다.
 * project: 켤 때 본 프로젝트. 없으면 그 때문에 더 허락하는 것도 없다
 */
function autoAcceptSettings(mode: Exclude<AutoAcceptMode, 'ask'>, tempDirs: readonly string[], project?: AgyProject): string {
  const isAll = mode === 'all'
  // 링크를 다 찾지 못했으면 어느 이름이 밖으로 가는지 알 수 없다
  const canSee = project !== undefined && project.links !== null
  const command = (pattern: string): string => `command(regex:${toGoPattern(pattern)})`
  // 프로젝트 밖을 읽는 것은 agy가 스스로 묻는다. 묻지 않는 곳(임시 폴더, 링크 너머)만 더한다
  const linkedPlaces = (project?.links ?? []).map((link) => win32.join(project?.path ?? '', link))
  const guardedPlaces = [...GUARDED_PLACES, ...(project?.nested ?? []).map((place) => win32.join(project?.path ?? '', place))]
  const controlLine = `command(regex:${toGoPattern(CONTROL_LINE_BODY)})`
  const settings = {
    agentMode: '',
    toolPermission: 'request-review',
    allowNonWorkspaceAccess: false,
    permissions: {
      allow: isAll
        ? [controlLine, ...(canSee ? [`command(regex:${KNOWN_LINE})`, command(insideLine(project.path)), ...(project.nested === null ? [] : [`write_file(${project.path})`])] : []), 'write_file(.multiterm/runs)']
        : [controlLine, `command(regex:${KNOWN_LINE})`, 'write_file(.multiterm/runs)'],
      ask: isAll
        ? [...(project ? [command(outsideLine(project))] : []), ...[...guardedPlaces, ...linkedPlaces, ...tempDirs].map((path) => `write_file(${path})`), ...readRules([...linkedPlaces, ...tempDirs]), ...OTHER_TOOLS]
        : [
            `command(regex:${RISKY_LINE})`,
            ...(project ? extraAutoLines(project).map(command) : []),
            ...[...guardedPlaces, ...linkedPlaces, ...tempDirs].map((path) => `write_file(${path})`),
            ...readRules([...linkedPlaces, ...tempDirs]),
            ...OTHER_TOOLS
          ],
      deny: []
    }
  }
  return `${JSON.stringify(settings, null, 2)}\n`
}

/** 규칙에 넣을 것을 켤 때 한 번 본다. 비밀은 자동 수락만 본다 (모두 자동 수락은 프로젝트의 비밀을 묻지 않는다) */
async function lookAtProject(path: string, mode: AutoAcceptMode): Promise<AgyProject> {
  const [links, nested, isSecretThere] = await Promise.all([findOutsideLinks(path), findNestedSettings(path), mode === 'auto' ? hasSecrets(path) : false])
  return { path, links, nested, hasSecrets: isSecretThere, isRepositoryAbove: isRepositoryAbove(path, path) }
}

const NOT_WRITTEN: TextKey = 'Gemini(agy)의 명령 확인 설정 파일을 만들지 못해 띄우지 않았어요. 앱을 다시 켜 주세요.'

/** 탭을 띄우기 직전에 부른다: 그 사이 누가 고쳤더라도 늘 앱이 정한 내용으로 다시 쓴다. 실패하면 띄우지 않는다. */
export async function prepareAgySettings(dir: string, role: AgyRole, mode: AutoAcceptMode = 'ask', projectPath?: string): Promise<Result<string>> {
  const path = join(dir, agySettingsName(role, mode, projectPath))
  try {
    const isLooking = role === 'orchestrator' && mode !== 'ask' && projectPath !== undefined
    const project = isLooking ? await lookAtProject(projectPath, mode) : undefined
    await mkdir(dir, { recursive: true })
    // 프로그램마다 TEMP와 TMP 중 먼저 보는 것이 다르다. 짧은 이름(8.3)과 실제 이름을 모두 적는다.
    const temps = [tmpdir(), process.env.TEMP, process.env.TMP].filter((temp) => temp !== undefined && temp !== '') as string[]
    const tempDirs = [...new Set([...temps, ...(await Promise.all(temps.map((temp) => realpath(temp).catch(() => temp))))])]
    await writeIfChanged(path, agySettings(role, tempDirs, mode, project))
    return { ok: true, data: path }
  } catch {
    return { ok: false, error: t(NOT_WRITTEN) }
  }
}
