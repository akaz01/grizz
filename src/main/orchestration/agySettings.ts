// agy(Gemini) 지휘자·일꾼 탭에 거는 권한 설정을 만든다. 사용자의 agy 설정 파일은 읽지도 고치지도 않는다:
// 앱이 userData에 따로 만든 설정을 그 실행에만 `--settings`로 준다.
// 아래 규칙은 모두 진짜 agy 1.6.2로 확인했다. (2026-12-23)
// - agentMode "" + toolPermission "request-review": 고치기와 명령을 모두 사용자에게 묻는다. (사용자가 자동 모드를 기본으로 두었어도)
// - 우선순위는 deny > ask > allow: ask에 적으면 사용자가 전에 넓게 허락해 둔 것도 다시 묻는다.
// - 한계: 파일 쓰기 규칙에는 "~만 빼고"가 없다. 사용자가 agy에 프로젝트 폴더 쓰기를 늘 허락해 두었다면 지휘자도 묻지 않고 쓴다. (일꾼은 묻는다)
// - 프로젝트 폴더를 믿을지는 agy가 처음에 사용자에게 직접 묻는다. (앱이 대신 믿는다고 하면 프로젝트에 든 hook이 묻지 않고 돈다)
import { mkdir, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Result } from '../../shared/ipc'
import { CLI_NAME } from '../../shared/control'
import { CONTROL_LINE_BODY } from '../../shared/controlCommandLine'
import { t, type TextKey } from '../../shared/i18n'
import { writeIfChanged } from '../control/cliInstall'
import { AGY_CONFIG_FOLDERS } from './agyProject'

export type AgyRole = 'orchestrator' | 'worker'

export const AGY_SETTINGS_NAME: Record<AgyRole, string> = {
  orchestrator: 'agy-orchestrator-settings.json',
  worker: 'agy-worker-settings.json'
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

/** 명령·파일 쓰기 규칙이 닿지 않는 것: 사용자가 전에 허락해 둔 MCP 도구와 브라우저 */
const OTHER_TOOLS = ['mcp(*)', 'execute_url(*)'] as const

/**
 * 그 역할의 `--settings` 내용.
 * agy는 Windows 임시 폴더 안이면 묻지 않고 쓰므로 다시 묻게 한다. (일꾼은 모든 쓰기를, 지휘자는 임시 폴더를)
 */
export function agySettings(role: AgyRole, tempDirs: readonly string[]): string {
  const isOrchestrator = role === 'orchestrator'
  const askWrites = isOrchestrator ? ['.git', ...AGY_CONFIG_FOLDERS, ...tempDirs] : ['*']
  const settings = {
    agentMode: '',
    toolPermission: 'request-review',
    allowNonWorkspaceAccess: false,
    permissions: {
      // 지휘자는 지시문·전달 글을 쓰는 폴더 하나만 묻지 않고 쓴다.
      allow: [`command(regex:${toGoPattern(CONTROL_LINE_BODY)})`, ...(isOrchestrator ? ['write_file(.multiterm/runs)'] : [])],
      ask: [`command(regex:${OTHER_COMMAND})`, ...askWrites.map((path) => `write_file(${path})`), ...OTHER_TOOLS],
      deny: []
    }
  }
  return `${JSON.stringify(settings, null, 2)}\n`
}

const NOT_WRITTEN: TextKey = 'Gemini(agy)의 명령 확인 설정 파일을 만들지 못해 띄우지 않았어요. 앱을 다시 켜 주세요.'

/** 탭을 띄우기 직전에 부른다: 그 사이 누가 고쳤더라도 늘 앱이 정한 내용으로 다시 쓴다. 실패하면 띄우지 않는다. */
export async function prepareAgySettings(dir: string, role: AgyRole): Promise<Result<string>> {
  const path = join(dir, AGY_SETTINGS_NAME[role])
  try {
    await mkdir(dir, { recursive: true })
    // 프로그램마다 TEMP와 TMP 중 먼저 보는 것이 다르다. 짧은 이름(8.3)과 실제 이름을 모두 적는다.
    const temps = [tmpdir(), process.env.TEMP, process.env.TMP].filter((temp) => temp !== undefined && temp !== '') as string[]
    const tempDirs = [...new Set([...temps, ...(await Promise.all(temps.map((temp) => realpath(temp).catch(() => temp))))])]
    await writeIfChanged(path, agySettings(role, tempDirs))
    return { ok: true, data: path }
  } catch {
    return { ok: false, error: t(NOT_WRITTEN) }
  }
}
