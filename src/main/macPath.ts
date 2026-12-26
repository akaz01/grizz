// 맥: Dock이나 Finder에서 켠 앱은 PATH로 /usr/bin 같은 기본 폴더만 받는다. 탭의 셸은 사용자의 설정을 읽어 괜찮지만,
// 앱이 직접 찾는 프로그램(claude·codex·agy·git)과 지휘 채팅은 그대로면 찾지 못한다. 그래서 앱의 PATH를 한 번 채운다.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { posix } from 'node:path'
import { IS_MAC } from '../shared/platform'

const SHELL = '/bin/zsh'
const TIMEOUT_MS = 8_000
const MAX_OUTPUT = 1024 * 1024

/** 앞의 것부터, 전체 경로로 적힌 폴더만 한 번씩 */
export function mergePaths(...paths: readonly string[]): string {
  const dirs = paths.flatMap((path) => path.split(posix.delimiter)).filter((dir) => dir.startsWith('/'))
  return [...new Set(dirs)].join(posix.delimiter)
}

/** Homebrew(애플 실리콘·인텔)와 Claude 공식 설치 폴더를 맨 뒤에 더한다. (이미 있는 프로그램을 가리지 않게) */
export const withKnownFolders = (path: string, home: string): string =>
  mergePaths(path, '/opt/homebrew/bin', '/usr/local/bin', posix.join(home, '.local', 'bin'))

/** 터미널에서 켰으면(TERM이 있다) 이미 사용자의 PATH를 받았다. */
export const needsUserPath = (env: NodeJS.ProcessEnv): boolean => !env.TERM

/** 사용자의 셸이 설정을 모두 읽은 뒤의 PATH. 설정이 잘못되었거나 오래 걸리면 null */
export function loginShellPath(env: NodeJS.ProcessEnv = process.env, timeoutMs = TIMEOUT_MS): Promise<string | null> {
  // 설정 파일이 찍는 인사말 등과 섞이지 않게 표시를 두른다.
  const mark = `grizz-${randomBytes(8).toString('hex')}`
  return new Promise((resolve) => {
    // 시간이 다 되면 설정이 띄운 것까지 끄려고 따로 묶는다.
    const child = spawn(SHELL, ['-l', '-i', '-c', `builtin printf '%s' "${mark}\${PATH}${mark}"`], { env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
    let output = ''
    let isSettled = false
    const finish = (path: string | null): void => {
      if (isSettled) return
      isSettled = true
      clearTimeout(timer)
      child.stdout.destroy()
      resolve(path)
    }
    const timer = setTimeout(() => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL')
      } catch {
        // 이미 끝났다
      }
      finish(null)
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      output = (output + chunk).slice(-MAX_OUTPUT)
      const found = output.split(mark)
      if (found.length >= 3) finish(found[1] || null)
    })
    child.on('error', () => finish(null))
    child.on('exit', () => setTimeout(() => finish(null), 200))
  })
}

/** 앱의 PATH를 채운다. 알려진 폴더는 바로, 사용자의 셸 설정은 뒤에서 읽어 더한다. (앱이 켜지는 것을 늦추지 않는다) */
export async function useUserPath(): Promise<void> {
  if (!IS_MAC) return
  const isFromDock = needsUserPath(process.env)
  process.env.PATH = withKnownFolders(process.env.PATH ?? '', homedir())
  if (!isFromDock) return
  const path = await loginShellPath()
  if (path) process.env.PATH = mergePaths(path, process.env.PATH ?? '')
}
