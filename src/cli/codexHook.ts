// Codex 지휘자에게 거는 PreToolUse hook 실행 파일. (userData\bin\grizz-codex-hook(.cmd) 가 앱 실행 파일을 Node처럼 돌려 실행한다)
// 표준 입력의 JSON을 읽어 판정을 표준 출력에 쓴다. 어떤 오류든 막는 판정(deny)으로 끝내고,
// 그 판정조차 쓰지 못하면 0이 아닌 종료 코드로 끝낸다.
import { HOST_PLATFORM, IS_MAC } from '../shared/platform'
import { realPathOf } from '../main/hostPath'
import { CODEX_PASS } from '../main/orchestration/macHooks'
import { readStdin } from './hookInput'
import {
  CODEX_ROOT_ENV,
  codexHookVerdict,
  hookOutputText,
  type CodexHookVerdict,
  type HookContext
} from '../main/orchestration/codexHookRules'

/** 판정을 쓰지 못했을 때의 종료 코드 (Claude·Codex 모두 2를 "막음"으로 읽는다) */
const EXIT_BLOCK = 2
const FALLBACK: CodexHookVerdict = {
  decision: 'deny',
  reason: 'Grizz could not check this tool call, so it is blocked. Ask with mterm exec --cmd-file <file> instead.'
}

/** 프로젝트 폴더는 Grizz가 탭에 넣어 준 환경 변수만 믿는다. (hook 입력의 cwd는 명령이 돌 폴더일 뿐) */
function hookContext(): HookContext {
  return { platform: HOST_PLATFORM, root: process.env[CODEX_ROOT_ENV], realPath: realPathOf, hasRipgrepConfig: Boolean(process.env.RIPGREP_CONFIG_PATH) }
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
  .then((verdict) => write(hookOutputText(verdict) || (IS_MAC ? CODEX_PASS : '')))
  .catch(() => {
    try {
      write(hookOutputText(FALLBACK))
    } catch {
      process.exit(EXIT_BLOCK)
    }
  })
