// 어떤 셸 프로그램을 어떤 인자로 띄울지 정한다. (실제 실행은 PtyManager가 한다)
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import type { Result, ShellKind } from '../../shared/ipc'
import { t } from '../../shared/i18n'
import { cleanCommand } from './commandRule'

export interface ShellLaunch {
  file: string
  /** 배열이면 node-pty가 인자마다 따옴표를 붙이고, 문자열이면 명령줄을 그대로 쓴다. */
  args: string[] | string
  /** 셸에 추가로 넘길 환경 변수 */
  env?: Record<string, string>
}

/** 시스템을 직접 보지 않고 테스트할 수 있도록 바깥에서 넣어 주는 확인 기능 */
export interface ShellEnvironment {
  findExecutable(name: string): string | null
  fileExists(path: string): boolean
}

const GIT_BASH_CANDIDATES = [
  'C:\\Program Files\\Git\\bin\\bash.exe',
  'C:\\Program Files (x86)\\Git\\bin\\bash.exe'
]
// 명령을 환경 변수로 받아 실행한 뒤 대화형 셸로 남는다. (명령 안의 &, #, 따옴표에 영향받지 않음)
const BASH_RUN_THEN_STAY = 'eval "$MULTITERM_COMMAND"; exec bash --login -i'
const BASH_RUN_ONLY = 'eval "$MULTITERM_COMMAND"'
const ZSH = '/bin/zsh'
// trap: 없으면 명령을 Ctrl+C로 멈출 때 zsh도 함께 끝나 탭이 닫힌다. (실측)
// 맨 앞: 사용자의 셸 설정이 PATH를 다시 짠 뒤에도 Grizz의 mterm이 같은 이름의 다른 것보다 먼저 잡히게 한다. (ptyManager.ts)
const ZSH_OWN_BIN = '[[ -n "$GRIZZ_BIN" ]] && path=("$GRIZZ_BIN" $path); '
const ZSH_RUN_ONLY = `${ZSH_OWN_BIN}${BASH_RUN_ONLY}`
const ZSH_RUN_THEN_STAY = `${ZSH_OWN_BIN}trap : INT; eval "$MULTITERM_COMMAND"; trap - INT; exec ${ZSH} -l -i`

/** 한 줄짜리 명령인지 확인한다. (보조 터미널 명령 검사도 같은 규칙 cleanCommand를 쓴다) */
export function validateCommand(command: string): Result<string> {
  const cleaned = cleanCommand(command)
  if (cleaned === null) return { ok: false, error: t('실행할 명령이 올바르지 않아요. 한 줄짜리 명령만 실행할 수 있어요.') }
  return { ok: true, data: cleaned }
}

/**
 * stayOpen=false: 명령이 끝나면 셸도 끝난다. (지휘의 일꾼 탭: AI가 끝나면 탭의 셸도 끝나야 지휘자가 안다)
 */
export function resolveShellLaunch(
  kind: ShellKind,
  rawCommand: string | undefined,
  env: ShellEnvironment,
  stayOpen = true
): Result<ShellLaunch> {
  let command: string | undefined
  if (rawCommand !== undefined) {
    const checked = validateCommand(rawCommand)
    if (!checked.ok) return checked
    command = checked.data
  }

  switch (kind) {
    case 'powershell': {
      const file = env.findExecutable('pwsh.exe') ?? 'powershell.exe'
      const args = command ? ['-NoLogo', ...(stayOpen ? ['-NoExit'] : []), '-Command', command] : ['-NoLogo']
      return { ok: true, data: { file, args } }
    }
    case 'cmd': {
      // cmd.exe는 \" 를 이해하지 못하므로 명령줄을 문자열 그대로 넘긴다.
      // node-pty는 문자열 인자를 고치지 않고 붙인다. /S 와 바깥 따옴표: cmd는 /S가 있으면 맨 앞·맨 끝 따옴표 한 쌍만 벗기고
      // 나머지는 그대로 실행한다. (/S가 없으면 명령이 따옴표로 시작할 때 다른 따옴표를 벗겨, 보인 명령과 다르게 실행될 수 있다)
      return { ok: true, data: { file: 'cmd.exe', args: command ? `/S ${stayOpen ? '/K' : '/C'} "${command}"` : [] } }
    }
    case 'zsh': {
      // 로그인 셸(-l)이라야 Dock에서 켠 앱에서도 사용자의 PATH를 읽는다. 명령은 Git Bash처럼 환경 변수로 넘긴다.
      if (!command) return { ok: true, data: { file: ZSH, args: ['-l', '-i'] } }
      const args = ['-l', '-i', '-c', stayOpen ? ZSH_RUN_THEN_STAY : ZSH_RUN_ONLY]
      return { ok: true, data: { file: ZSH, args, env: { MULTITERM_COMMAND: command } } }
    }
    case 'gitbash': {
      const file = GIT_BASH_CANDIDATES.find((path) => env.fileExists(path))
      if (!file) {
        return {
          ok: false,
          error: t('Git Bash를 찾지 못했어요. Git for Windows를 설치하거나 설정에서 PowerShell을 골라 주세요.')
        }
      }
      if (!command) return { ok: true, data: { file, args: ['--login', '-i'] } }
      return {
        ok: true,
        data: {
          file,
          args: ['--login', '-i', '-c', stayOpen ? BASH_RUN_THEN_STAY : BASH_RUN_ONLY],
          env: { MULTITERM_COMMAND: command }
        }
      }
    }
  }
}

/** 설치된 Git Bash (없으면 null) */
export function findGitBash(env: ShellEnvironment): string | null {
  return GIT_BASH_CANDIDATES.find((path) => env.fileExists(path)) ?? null
}

/** 실제 컴퓨터를 보는 기본 구현. 실행 파일 위치는 한 번 찾으면 기억한다. */
export function createSystemShellEnvironment(): ShellEnvironment {
  const found = new Map<string, string | null>()
  return {
    findExecutable(name) {
      const cached = found.get(name)
      if (cached !== undefined) return cached
      const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
      const hit = dirs.map((dir) => join(dir, name)).find((candidate) => existsSync(candidate)) ?? null
      found.set(name, hit)
      return hit
    },
    fileExists: (path) => existsSync(path)
  }
}

/** 네트워크 폴더에서 앱이 멈추지 않도록 비동기로 확인한다. */
export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}
