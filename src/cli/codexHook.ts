// Codex 지휘자에게 거는 PreToolUse hook 실행 파일. (userData\bin\grizz-codex-hook.cmd 가 앱 실행 파일을 Node처럼 돌려 실행한다)
// 표준 입력의 JSON을 읽어 판정을 표준 출력에 쓴다. 어떤 오류든 막는 판정(deny)으로 끝내고,
// 그 판정조차 쓰지 못하면 0이 아닌 종료 코드로 끝낸다.
import { lstatSync, realpathSync } from 'node:fs'
import {
  CODEX_ROOT_ENV,
  codexHookVerdict,
  hookOutputText,
  MAX_HOOK_INPUT_BYTES,
  type CodexHookVerdict,
  type HookContext
} from '../main/orchestration/codexHookRules'
import { isPathInside, leadsOutside } from '../main/orchestration/projectPlace'

/** 판정을 쓰지 못했을 때의 종료 코드 (Claude·Codex 모두 2를 "막음"으로 읽는다) */
const EXIT_BLOCK = 2
const FALLBACK: CodexHookVerdict = {
  decision: 'deny',
  reason: 'Grizz could not check this tool call, so it is blocked. Ask with mterm exec --cmd-file <file> instead.'
}

function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    process.stdin.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_HOOK_INPUT_BYTES) reject(new Error('hook input is too large'))
      else chunks.push(chunk)
    })
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    process.stdin.on('error', reject)
  })
}

/** 링크를 따라간 실제 경로 (없으면 null) */
function realPath(path: string): string | null {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}

/** 링크는 있는데 가리키는 곳이 없는지 (realPath가 null일 때만 부른다) */
function isBrokenLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

/** 프로젝트 폴더는 Grizz가 탭에 넣어 준 환경 변수만 믿는다. (hook 입력의 cwd는 명령이 돌 폴더일 뿐) */
function hookContext(): HookContext {
  const root = process.env[CODEX_ROOT_ENV]
  return {
    root,
    realPath,
    isBrokenLink,
    hasRipgrepConfig: Boolean(process.env.RIPGREP_CONFIG_PATH),
    leadsOutside: (folder) => leadsOutside(folder, root ?? ''),
    isGlobInside: (path, base) => isPathInside(path, { project: root ?? '', places: [base], shell: 'powershell' })
  }
}

async function decide(): Promise<CodexHookVerdict | null> {
  try {
    return codexHookVerdict(await readStdin(), hookContext())
  } catch {
    return FALLBACK
  }
}

function write(text: string): void {
  // 출력하지 못하면(통로가 닫힘 등) 0이 아닌 코드로 끝낸다: 빈 출력 + 0 이 "판정 없음(통과)"으로 읽히지 않게.
  process.stdout.on('error', () => process.exit(EXIT_BLOCK))
  if (text.length === 0) {
    process.exitCode = 0
    return
  }
  process.stdout.write(text, (error) => {
    process.exitCode = error ? EXIT_BLOCK : 0
  })
}

decide()
  .then((verdict) => write(hookOutputText(verdict)))
  .catch(() => {
    try {
      write(hookOutputText(FALLBACK))
    } catch {
      process.exit(EXIT_BLOCK)
    }
  })
