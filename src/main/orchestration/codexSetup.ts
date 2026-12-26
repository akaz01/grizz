// 앱이 켜질 때 Codex 지휘자 준비(hook)와 `mterm exec` 실행기를 실제 컴퓨터 환경에 맞춰 만든다. (index.ts는 연결만 한다)
import { spawn } from 'node:child_process'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import type { Result } from '../../shared/ipc'
import { IS_MAC } from '../../shared/platform'
import { buildShellEnv } from '../pty/ptyManager'
import { findGitBash, type ShellEnvironment } from '../pty/shell'
import { CodexOrchestratorGuard } from './codexOrchestratorGuard'
import { encodingForCodePage, hiddenShellProgram, killProcessTree, runHidden, type HiddenLaunch, type HiddenRunResult } from './hiddenRun'
import { windowsPowerShellPath } from './orchestratorHook'

const systemRoot = (): string => process.env.SystemRoot ?? 'C:/Windows'
const comspecPath = (): string => join(systemRoot(), 'System32', 'cmd.exe')

/**
 * Codex 지휘자 준비 담당. hook 실행 파일은 userData\bin(탭 PATH 맨 앞)에 두고, 빌드된 codexHook.js를 앱 실행 파일로 돌린다.
 * 사용자 Codex 홈(CODEX_HOME과 %USERPROFILE%\.codex)은 .codex 검사에서 뺀다. (그 파일들은 읽지 않는다)
 */
export function createCodexGuard(userDataDir: string, appDir: string): CodexOrchestratorGuard {
  return new CodexOrchestratorGuard({
    binDir: join(userDataDir, 'bin'),
    paths: { executable: process.execPath, script: join(appDir, 'codexHook.js') },
    codexHomes: [process.env.CODEX_HOME, join(homedir(), '.codex')].filter((home): home is string => Boolean(home)),
    // 맥의 Codex는 SHELL이 아니라 사용자 계정에 적힌 셸로 hook을 부른다 (0.162.1에서 확인)
    comspec: IS_MAC ? (userInfo().shell ?? '/bin/zsh') : comspecPath()
  })
}

/** 숨은 cmd가 처음 쓰는 코드 페이지의 인코딩 (`chcp`의 마지막 숫자. 모르면 null) */
export function cmdOutputEncoding(comspec: string = comspecPath()): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn(comspec, ['/d', '/c', 'chcp'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', () => resolve(null))
    child.on('close', () => {
      const found = /([0-9]+)[^0-9]*$/.exec(Buffer.concat(chunks).toString('latin1'))
      resolve(found ? encodingForCodePage(Number(found[1])) : null)
    })
  })
}

/**
 * 숨은 실행에 쓸 PowerShell의 전체 경로 (pwsh가 있으면 pwsh).
 * 이름만 주면 Windows가 PATH보다 시작 폴더를 먼저 찾아, 프로젝트에 놓인 가짜 powershell.exe가 실행될 수 있다. (gitPath.ts와 같은 까닭)
 */
export function hiddenPowerShell(shellEnv: ShellEnvironment): string {
  return shellEnv.findExecutable('pwsh.exe') ?? windowsPowerShellPath(systemRoot())
}

/** `mterm exec` 실행기: 탭과 같은 셸 프로그램(PowerShell은 pwsh가 있으면 pwsh)을 창 없이 쓴다. 통로 환경 변수는 넘기지 않는다. */
export function createHiddenRunner(shellEnv: ShellEnvironment): (launch: HiddenLaunch, signal: AbortSignal) => Promise<Result<HiddenRunResult>> {
  let cmdEncoding: Promise<string | null> | null = null
  return async (launch, signal) => {
    cmdEncoding ??= IS_MAC ? Promise.resolve(null) : cmdOutputEncoding()
    const encoding = await cmdEncoding
    return runHidden(
      launch,
      {
        program: (shell, command) =>
          hiddenShellProgram(shell, command, {
            powershell: hiddenPowerShell(shellEnv),
            gitBash: findGitBash(shellEnv),
            comspec: comspecPath(),
            cmdEncoding: encoding
          }),
        env: buildShellEnv(undefined),
        killTree: (pid) => killProcessTree(pid, systemRoot())
      },
      signal
    )
  }
}
