// Codex 지휘자의 PreToolUse hook이 내리는 판정 (순수 함수에 가깝다: 실제 경로 찾기만 바깥에서 받는다). 실행 파일은 src/cli/codexHook.ts.
// - Bash(셸 명령): 엄격한 모양의 mterm 명령 하나나 읽기만 하는 명령일 때만 통과(판정을 내지 않아 Codex 규칙대로 진행), 그 밖은 막고(deny) `mterm exec`로 청하라고 알린다.
// - apply_patch(파일 고치기): 패치가 고치는 모든 파일이 프로젝트 안이고 막는 곳(.codex·.git·.multiterm 중 runs 밖)이 아니면 판정하지 않는다
//   (Codex 자신의 보안 상자·확인이 그대로 돈다). 하나라도 어긋나거나 읽을 수 없으면 막는다.
// - 그 밖의 도구: 모두 막는다. (Codex는 hook의 "ask"를 지원하지 않아 사용자 확인은 Grizz의 [실행] 막대가 맡는다)
// 프로젝트 폴더는 hook 입력의 cwd(명령이 돌 폴더)를 믿지 않고, Grizz가 탭 환경 변수로 정해 준 값만 쓴다.
import { posix, win32 } from 'node:path'
import { isGuardedEdit, SETTINGS_NAME } from '../../shared/autoAccept'
import { isControlCommandLine } from '../../shared/controlCommandLine'
import type { HostPlatform } from '../../shared/platform'
import { foldName, nameForm, nearestRealPath } from '../hostPath'
import { hasHiddenChars } from './helperModel'
import { isInsideOnMac, isMacFolder, isMacReadOnlyCommand } from './macReadOnly'
import { isDriveFolder, isGuardedInside, isReadOnlyCommand, isSafeSegment, isSameOrInside, type ReadContext } from './readOnlyCommand'

/** Codex가 셸 명령을 돌리는 도구 이름 (Windows에서도 Bash로 온다: 0.172.0에서 확인) */
export const CODEX_SHELL_TOOL = 'Bash'
/** 파일을 고치는 도구 이름 (입력: tool_input.command 에 패치 원문 전체. 0.172.0에서 확인) */
export const CODEX_PATCH_TOOL = 'apply_patch'
/** hook 입력의 최대 크기 (넘으면 막는다) */
export const MAX_HOOK_INPUT_BYTES = 1024 * 1024
/** Grizz가 Codex 지휘자 탭에 넣어 주는 프로젝트 폴더 (실제 경로) */
export const CODEX_ROOT_ENV = 'GRIZZ_CODEX_ROOT'

export const DENY_REASON =
  'Grizz blocks shell commands that the user has not confirmed. Write the command to a file in your run folder and run: ' +
  'mterm exec --cmd-file <file> (the user clicks run in Grizz; you get the output)'
const BROKEN_REASON = 'Grizz could not read this tool call, so it is blocked. ' + DENY_REASON
const ALLOW_REASON = 'Grizz: mterm or a read-only command'
const UNKNOWN_TOOL_REASON = 'Grizz does not allow this tool for the Codex orchestrator.'
const PATCH_REASON =
  'Grizz blocks this patch: the orchestrator may only edit files inside the project, not in .codex, .git or .multiterm ' +
  '(except .multiterm/runs), and every file header must be a plain path. AI instruction and settings files (AGENTS.md, CLAUDE.md, .claude, ' +
  '.vscode, .husky, .npmrc and the like) need the user: write the change as a command in your run folder and run mterm exec --cmd-file <file>.'

/** 패치 머리 줄: 파일 대상(줄 안에 어떤 글자가 있어도 놓치지 않게 . 대신 [^])과, 대상이 없는 알려진 줄 */
const PATCH_TARGET = /^\*\*\* (?:Add File|Update File|Delete File|Move to): ?([^]*)$/
const PATCH_MARKERS: readonly string[] = ['*** Begin Patch', '*** End Patch', '*** End of File']
/** 고칠 수 없는 이름 (프로젝트 안 어느 깊이든): 다른 AI나 git이 읽어 Codex의 보안 상자 밖에서 명령을 돌릴 수 있는 것 */
const isGuardedPath = (inside: readonly string[]): boolean => inside.some((name) => SETTINGS_NAME.test(name)) || isGuardedEdit(inside)

export interface CodexHookVerdict {
  decision: 'allow' | 'deny'
  reason: string
}

export interface HookContext {
  /** 어느 컴퓨터의 경로와 셸로 볼지 */
  platform: HostPlatform
  /** Grizz가 정한 프로젝트 폴더 (없거나 이상하면 읽기·고치기 모두 막는다) */
  root: string | undefined
  realPath?: ReadContext['realPath']
  hasRipgrepConfig?: boolean
}

/** 컴퓨터마다 다른 경로 규칙 */
const PLACES = {
  win32: { path: win32, isFolder: isDriveFolder, isInside: isSameOrInside, isReadOnly: isReadOnlyCommand },
  darwin: { path: posix, isFolder: isMacFolder, isInside: isInsideOnMac, isReadOnly: isMacReadOnlyCommand }
} as const

const deny = (reason: string = DENY_REASON): CodexHookVerdict => ({ decision: 'deny', reason })

/** 한 패치가 고치는 파일 수와 폴더 깊이 (맥) */
const MAX_TARGETS = 200
const MAX_DEPTH = 40

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 줄 앞뒤의 공백류를 뗀다 (Codex는 머리 줄을 그렇게 읽는다. U+0085는 JS의 trim이 떼지 않는다) */
function trimmed(line: string): string {
  let text = line.trim()
  while (text.startsWith('\u0085')) text = text.slice(1).trimStart()
  while (text.endsWith('\u0085')) text = text.slice(0, -1).trimEnd()
  return text
}

/** 패치가 고치는 파일들. 모르는 머리 줄이 있거나 대상이 없으면 null */
export function patchTargets(patch: string): string[] | null {
  const targets: string[] = []
  for (const line of patch.split(/\r?\n/)) {
    // 앞에 공백이 있어도 대상을 적은 줄이면 대상으로 센다. (그 밖의 들여 쓴 별표 줄은 고치는 글이다)
    const target = PATCH_TARGET.exec(trimmed(line))
    if (target) targets.push(target[1])
    else if (line.startsWith('*** ') && !PATCH_MARKERS.includes(line.trimEnd())) return null
  }
  return targets.length > 0 ? targets : null
}

/** 고쳐도 되는 곳인지: 프로젝트 안(글자 그대로·실제 경로 모두), 막는 곳(.codex·.git·.multiterm 중 runs 밖, AI와 도구의 설정)이 아님 */
function isWritablePlace(full: string, root: string, { platform, realPath }: HookContext): boolean {
  const { path: rules, isInside } = PLACES[platform]
  const sameForm = (path: string): string => nameForm(path, platform === 'darwin')
  const real = nearestRealPath(full, realPath, rules)
  if (!real) return false
  return [full, real].every((path) => {
    if (!isInside(root, path)) return false
    const inside = rules.relative(sameForm(root), sameForm(path)).split(/[\\/]/).filter((part) => part.length > 0).map(platform === 'darwin' ? foldName : (part) => part.toLowerCase())
    return inside.length > 0 && !isGuardedInside(inside) && !isGuardedPath(inside)
  })
}

/** 패치 대상 경로 하나: 숨은·방향 글자, .. , 이름 끝의 점·공백(Windows가 떼고 연다), 장치 이름, 와일드카드, 드라이브 상대·공급자 경로·UNC 금지 */
function isPlainPatchPath(path: string, platform: HostPlatform): boolean {
  if (path.trim() !== path || path.length === 0 || hasHiddenChars(path) || /[*?"<>|]/.test(path)) return false
  // 맥: 전체 경로는 / 로 시작하고, 역슬래시는 이름에 든 글자라 받지 않는다
  if (platform === 'darwin') return !/[\\:]/.test(path) && !/^(?:\/\/|~)/.test(path) && path.split('/').every(isSafeSegment)
  if (/^[\\/]/.test(path) || !path.split(/[\\/]/).every(isSafeSegment)) return false
  const colons = [...path].filter((char) => char === ':').length
  return colons === 0 || (colons === 1 && /^[A-Za-z]:[\\/]/.test(path))
}

function patchVerdict(input: Record<string, unknown>, cwd: unknown, context: HookContext): CodexHookVerdict | null {
  const { root, realPath, platform } = context
  const { path: rules, isFolder, isInside } = PLACES[platform]
  if (typeof input.command !== 'string' || !isFolder(root) || !isFolder(cwd)) return deny(PATCH_REASON)
  const targets = patchTargets(input.command)
  if (!targets || !targets.every((target) => isPlainPatchPath(target, platform))) return deny(PATCH_REASON)
  // 실제 위치를 찾느라 hook의 제한 시간을 넘기면 Codex가 그대로 진행할 수 있다
  if (platform === 'darwin' && (targets.length > MAX_TARGETS || targets.some((target) => target.split('/').length > MAX_DEPTH))) return deny(PATCH_REASON)
  const base = nearestRealPath(cwd, realPath, rules)
  if (!base || !isInside(root, cwd) || !isInside(root, base)) return deny(PATCH_REASON)
  const isAllowed = targets.every((target) => isWritablePlace(rules.resolve(cwd, target), root, context))
  return isAllowed ? null : deny(PATCH_REASON)
}

function shellVerdict(input: Record<string, unknown>, cwd: unknown, context: HookContext): CodexHookVerdict {
  const command = input.command
  if (typeof command !== 'string') return deny(BROKEN_REASON)
  // mterm 명령은 앱이 토큰으로 다시 확인하므로 프로젝트 폴더와 상관없이 판정한다.
  if (isControlCommandLine(command)) return { decision: 'allow', reason: ALLOW_REASON }
  const { isFolder, isReadOnly } = PLACES[context.platform]
  const readContext: ReadContext | null = isFolder(context.root)
    ? { root: context.root, cwd, realPath: context.realPath, hasRipgrepConfig: context.hasRipgrepConfig }
    : null
  return isReadOnly(command, readContext) ? { decision: 'allow', reason: ALLOW_REASON } : deny()
}

/**
 * hook 입력(JSON 글)에 대한 판정. null이면 판정하지 않는다(Codex 자신의 규칙대로).
 * 입력이 깨졌거나 모양이 이상하면 막는다.
 */
export function codexHookVerdict(raw: string, context: HookContext): CodexHookVerdict | null {
  let payload: unknown
  try {
    payload = JSON.parse(raw)
  } catch {
    return deny(BROKEN_REASON)
  }
  if (!isRecord(payload) || typeof payload.tool_name !== 'string') return deny(BROKEN_REASON)
  const input = payload.tool_input
  if (payload.tool_name === CODEX_SHELL_TOOL) return isRecord(input) ? shellVerdict(input, payload.cwd, context) : deny(BROKEN_REASON)
  if (payload.tool_name === CODEX_PATCH_TOOL) return isRecord(input) ? patchVerdict(input, payload.cwd, context) : deny(PATCH_REASON)
  return deny(UNKNOWN_TOOL_REASON)
}

/**
 * Codex가 읽는 출력 한 줄. 판정이 없거나 통과(allow)면 빈 글.
 * Codex 0.172는 PreToolUse의 allow를 지원하지 않아 "Hook failed"로 표시한다(실측). 아무것도 내지 않으면 그냥 진행한다.
 */
export function hookOutputText(verdict: CodexHookVerdict | null): string {
  if (!verdict || verdict.decision === 'allow') return ''
  const output = {
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: verdict.decision, permissionDecisionReason: verdict.reason }
  }
  return `${JSON.stringify(output)}\n`
}
