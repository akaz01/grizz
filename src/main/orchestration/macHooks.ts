// 맥에서 명령 확인 장치(hook)를 띄우는 방법. 판정은 앱 실행 파일을 Node처럼 돌려 한다: src/cli/codexHook.ts, src/cli/claudeHook.ts
import type { AutoAcceptMode } from '../../shared/autoAccept'
import type { CliPaths } from '../control/cliInstall'
import type { HookRole } from './hookReasons'

/** Claude의 hook을 부르는 셸 */
export const MAC_HOOK_SHELL = '/bin/sh'
/** 셸과 TOML 작은따옴표 글에서 뜻이 바뀌지 않는 글자. 빈칸은 앞에 역슬래시가 있을 때만 */
const HOOK_COMMAND = /^\/(?:[A-Za-z0-9_./-]|\\ )+$/
const MAX_HOOK_COMMAND_LENGTH = 160
/** 앱 실행 파일을 Node처럼 돌리고, NODE_OPTIONS로 다른 코드를 끼워 넣지 못하게 한다 */
const NODE_ENV = 'ELECTRON_RUN_AS_NODE=1 NODE_NO_WARNINGS=1 NODE_OPTIONS='

/** 맥의 Codex hook 프로그램이 "판정하지 않는다"고 할 때 내는 글. 아무 말 없이 끝난 것과 가린다 */
export const CODEX_PASS = 'grizz-pass'

/**
 * Codex hook 실행 파일. Codex는 hook이 오류로 끝나거나 답이 깨졌으면 명령을 그대로 실행하므로(실측),
 * 판정을 다 받은 뒤에 내보내고, 판정하지 못했거나 아무 말이 없으면 막음 판정을 대신 내보낸다.
 */
export function macCodexHookLauncher({ executable, script }: CliPaths, fallbackDeny: string): string {
  const [program, file, deny] = [executable, script, fallbackDeny].map((text) => quoteText(text))
  return ['#!/bin/sh', `answer=$(${NODE_ENV} ${program} ${file}) || answer=${deny}`, `[ -n "$answer" ] || answer=${deny}`, `[ "$answer" = ${CODEX_PASS} ] || printf '%s\\n' "$answer"`, 'exit 0', ''].join('\n')
}

/** 작은따옴표로 감싼 글 (안의 작은따옴표는 끊어 넣는다. 큰따옴표가 든 JSON도 그대로) */
const quoteText = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

/** Codex에 줄 hook 명령: 빈칸(Application Support) 앞에 역슬래시를 넣는다. 쓸 수 없는 글자가 있으면 null */
export function macHookCommand(path: string): string | null {
  const command = path.replaceAll(' ', '\\ ')
  return !path.includes('\\') && isMacHookCommand(command) ? command : null
}

export const isMacHookCommand = (command: string): boolean => HOOK_COMMAND.test(command) && command.length <= MAX_HOOK_COMMAND_LENGTH

/**
 * Claude에 거는 hook의 인자 (exec 형태라 따옴표 처리 없이 그대로 간다).
 * 판정 프로그램이 뜨지 못하거나 죽으면 지휘자는 종료 코드 2로 막고, 일꾼은 아무 결정도 하지 않는다. (평소처럼 Claude가 묻는다)
 */
export function macClaudeHookArgs({ executable, script }: CliPaths, role: HookRole, mode: AutoAcceptMode): string[] {
  return ['-c', `${NODE_ENV} "$0" "$@" || exit ${role === 'worker' ? 0 : 2}`, executable, script, role, mode]
}
