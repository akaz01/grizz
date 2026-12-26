// 앱이 실행할 git의 전체 경로. 이름(git)만 주면 Windows는 PATH보다 작업 폴더를 먼저 찾아,
// 프로젝트나 일꾼 폴더에 놓인 git.exe를 앱의 권한으로 실행하게 된다.
import { execFileSync } from 'node:child_process'
import { accessSync, constants, existsSync, statSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { HOST_PLATFORM, type HostPlatform } from '../../shared/platform'

let found: string | null = null

/** 맥: 실행할 수 있는 보통 파일인지 */
export function isRunnable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}

/** PATH의 폴더에서 찾은 프로그램 (전체 경로로 적힌 폴더만 본다). 없으면 null */
export function findProgram(
  name: string,
  pathVariable: string,
  exists: (file: string) => boolean = HOST_PLATFORM === 'win32' ? existsSync : isRunnable,
  platform: HostPlatform = HOST_PLATFORM
): string | null {
  if (platform !== 'win32') {
    // "."과 빈 칸, "node_modules/.bin"은 작업 폴더(프로젝트)에 따라 달라진다
    const files = pathVariable.split(posix.delimiter).filter((dir) => dir.startsWith('/')).map((dir) => posix.join(dir, name))
    return files.find(exists) ?? null
  }
  const dirs = pathVariable.split(';').map((dir) => dir.trim().replace(/^"|"$/g, ''))
  // 드라이브 이름이 있는 경로만: "." 이나 "\tools" 는 작업 폴더에 따라 달라진다
  const files = dirs.filter((dir) => /^(?:[A-Za-z]:[\\/]|\\\\)/.test(dir)).map((dir) => win32.join(dir, name))
  return files.find(exists) ?? null
}

export const findGit = (pathVariable: string, exists?: (file: string) => boolean, platform: HostPlatform = HOST_PLATFORM): string | null =>
  findProgram(platform === 'win32' ? 'git.exe' : 'git', pathVariable, exists, platform)

const APPLE_GIT = '/usr/bin/git'
/** 없는 경로: 실행이 조용히 실패해 "git 저장소가 아님"으로 보인다 */
const NO_GIT = '/var/empty/git'
const CHECK_TIMEOUT_MS = 2_000

/** 맥에 개발자 도구가 깔려 있는지 (묻는 창을 띄우지 않고 확인한다) */
function hasDeveloperTools(): boolean {
  try {
    execFileSync('/usr/bin/xcode-select', ['-p'], { stdio: 'ignore', timeout: CHECK_TIMEOUT_MS })
    return true
  } catch {
    return false
  }
}

/**
 * 맥의 /usr/bin/git은 개발자 도구가 없으면 "설치하겠습니까?" 창만 띄우는 껍데기다. 앱은 git 상태를 되풀이해 물으므로
 * 그 창이 계속 뜬다. 도구가 없으면 부르지 않는다. (도구를 깔면 앱을 다시 켜지 않아도 쓰게 null을 준다)
 */
export function usableMacGit(git: string | null, hasTools: () => boolean = hasDeveloperTools): string | null {
  const candidate = git ?? APPLE_GIT
  return candidate !== APPLE_GIT || hasTools() ? candidate : null
}

/** 실행할 git. 찾지 못하면 실행이 실패하는 경로를 준다 (이름만 주어 작업 폴더의 것을 부르지 않게) */
export function gitPath(): string {
  if (HOST_PLATFORM === 'darwin') return (found ??= usableMacGit(findGit(process.env.PATH ?? ''))) ?? NO_GIT
  found ??= findGit(process.env.PATH ?? '')
  return found ?? win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'git.exe')
}
