// Codex 지휘자의 PreToolUse hook이 내리는 판정 (순수 함수에 가깝다: 실제 경로 찾기만 바깥에서 받는다). 실행 파일은 src/cli/codexHook.ts.
// - Bash(셸 명령): 엄격한 모양의 mterm 명령 하나나 읽기만 하는 명령일 때만 통과(판정을 내지 않아 Codex 규칙대로 진행), 그 밖은 막고(deny) `mterm exec`로 청하라고 알린다.
// - apply_patch(파일 고치기): 패치가 고치는 모든 파일이 프로젝트 안이고 막는 곳(.codex·.git·.multiterm 중 runs 밖, AI 지시문과 저절로 도는 명령·비밀이 든 파일)이 아니면 판정하지 않는다
//   (Codex 자신의 보안 상자·확인이 그대로 돈다). 하나라도 어긋나거나 읽을 수 없으면 막는다.
// - 그 밖의 도구: 모두 막는다. (Codex는 hook의 "ask"를 지원하지 않아 사용자 확인은 Grizz의 [실행] 막대가 맡는다)
// 프로젝트 폴더는 hook 입력의 cwd(명령이 돌 폴더)를 믿지 않고, Grizz가 탭 환경 변수로 정해 준 값만 쓴다.
import { win32 } from 'node:path'
import { isControlCommandLine } from '../../shared/controlCommandLine'
import { GUARDED_EDIT_NAME, GUARDED_NAME } from '../../shared/autoAccept'
import { hasHiddenChars } from './helperModel'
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
  '(except .multiterm/runs), and every file header must be a plain path. Files that change what AI tools or automatic commands do ' +
  '(.claude, CLAUDE.md, AGENTS.md, .vscode, .husky, .npmrc and the like) and secret files such as .env need the user: ' +
  'write a command that makes the change to a file in your run folder and run mterm exec --cmd-file <file>.'

/** 패치 머리 줄: 파일 대상(줄 안에 어떤 글자가 있어도 놓치지 않게 . 대신 [^])과, 대상이 없는 알려진 줄 */
const PATCH_TARGET = /^\*\*\* (?:Add File|Update File|Delete File|Move to): ?([^]*)$/
const PATCH_MARKERS: readonly string[] = ['*** Begin Patch', '*** End Patch', '*** End of File']
/** 고칠 수 없는 이름 (프로젝트 안 어느 깊이든): .git, 설정, AI 지시문, 비밀. 자동 수락에서 Claude에게 묻는 것과 같다 */
const isGuardedName = (name: string): boolean => GUARDED_NAME.test(name) || GUARDED_EDIT_NAME.test(name)

export interface CodexHookVerdict {
  decision: 'allow' | 'deny'
  reason: string
}

export interface HookContext {
  /** Grizz가 정한 프로젝트 폴더 (없거나 이상하면 읽기·고치기 모두 막는다) */
  root: string | undefined
  realPath?: ReadContext['realPath']
  hasRipgrepConfig?: boolean
  leadsOutside?: ReadContext['leadsOutside']
  isGlobInside?: ReadContext['isGlobInside']
  /** 가리키는 곳이 없는 링크인지: 거기에 쓰면 밖에 파일이 생긴다 */
  isBrokenLink?(path: string): boolean
}

const deny = (reason: string = DENY_REASON): CodexHookVerdict => ({ decision: 'deny', reason })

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

/** 링크를 따라간 실제 경로: 아직 없는 파일이면 있는 가장 가까운 위 폴더의 실제 경로에 나머지를 붙인다 */
function nearestRealPath(full: string, { realPath, isBrokenLink }: HookContext): string | null {
  if (!realPath) return full
  for (let dir = full, rest = ''; ; ) {
    const real = realPath(dir)
    if (real) return rest ? win32.join(real, rest) : real
    if (isBrokenLink?.(dir)) return null
    const parent = win32.dirname(dir)
    if (parent === dir) return null
    rest = rest ? win32.join(win32.basename(dir), rest) : win32.basename(dir)
    dir = parent
  }
}

/** 고쳐도 되는 곳인지: 프로젝트 안(글자 그대로·실제 경로 모두), 막는 곳(.codex·.multiterm 중 runs 밖, 설정·지시문·비밀)이 아님 */
function isWritablePlace(full: string, root: string, context: HookContext): boolean {
  const real = nearestRealPath(full, context)
  if (!real) return false
  return [full, real].every((path) => {
    if (!isSameOrInside(root, path)) return false
    const inside = win32.relative(root, path).split(/[\\/]/).filter((part) => part.length > 0)
    return inside.length > 0 && !isGuardedInside(inside) && !inside.some(isGuardedName)
  })
}

/** 패치 대상 경로 하나: 숨은·방향 글자, .. , 이름 끝의 점·공백(Windows가 떼고 연다), 장치 이름, 와일드카드, 드라이브 상대·공급자 경로·UNC 금지 */
function isPlainPatchPath(path: string): boolean {
  if (path.trim() !== path || path.length === 0 || hasHiddenChars(path) || /[*?"<>|]/.test(path)) return false
  if (/^[\\/]/.test(path) || !path.split(/[\\/]/).every(isSafeSegment)) return false
  const colons = [...path].filter((char) => char === ':').length
  return colons === 0 || (colons === 1 && /^[A-Za-z]:[\\/]/.test(path))
}

function patchVerdict(input: Record<string, unknown>, cwd: unknown, context: HookContext): CodexHookVerdict | null {
  const { root } = context
  if (typeof input.command !== 'string' || !isDriveFolder(root) || !isDriveFolder(cwd)) return deny(PATCH_REASON)
  const targets = patchTargets(input.command)
  if (!targets || !targets.every(isPlainPatchPath)) return deny(PATCH_REASON)
  const base = nearestRealPath(cwd, context)
  if (!base || !isSameOrInside(root, cwd) || !isSameOrInside(root, base)) return deny(PATCH_REASON)
  const isAllowed = targets.every((target) => isWritablePlace(win32.resolve(cwd, target), root, context))
  return isAllowed ? null : deny(PATCH_REASON)
}

function shellVerdict(input: Record<string, unknown>, cwd: unknown, context: HookContext): CodexHookVerdict {
  const command = input.command
  if (typeof command !== 'string') return deny(BROKEN_REASON)
  // mterm 명령은 앱이 토큰으로 다시 확인하므로 프로젝트 폴더와 상관없이 판정한다.
  if (isControlCommandLine(command)) return { decision: 'allow', reason: ALLOW_REASON }
  const readContext: ReadContext | null = isDriveFolder(context.root)
    ? { root: context.root, cwd, realPath: context.realPath, hasRipgrepConfig: context.hasRipgrepConfig, leadsOutside: context.leadsOutside, isGlobInside: context.isGlobInside }
    : null
  return isReadOnlyCommand(command, readContext) ? { decision: 'allow', reason: ALLOW_REASON } : deny()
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
