// 지휘 채팅의 Claude를 창 없이 켜고, 끌 때는 Claude가 띄운 셸까지 함께 끈다.
import { execFile, spawn } from 'node:child_process'
import { IS_MAC } from '../../shared/platform'
import { trackChildren } from '../pty/consoleProcesses'
import type { ChatChild } from './claudeChat'

const ending = new Set<Promise<void>>()

/** 끄는 중인 것들이 모두 끝날 때까지 (앱을 끌 때 기다린다) */
export const chatChildrenEnded = async (): Promise<void> => void (await Promise.allSettled([...ending]))

/** 맥: Claude는 셸을 다른 묶음으로 띄워서 Claude만 끄면 남는다. 자손을 적어 둔 뒤 끄고, 남은 것을 마저 끈다. */
async function endWithChildren(pid: number, end: () => void): Promise<void> {
  const endLeft = await trackChildren(pid).catch(() => null)
  end()
  await endLeft?.()
}

export function spawnChatChild(file: string, args: string[], options: { cwd: string; env: Record<string, string> }): ChatChild {
  const child = spawn(file, args, { cwd: options.cwd, env: options.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  return {
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    on: (event: 'exit' | 'error', listener: (value: never) => void) => child.on(event, listener as (...args: unknown[]) => void),
    kill: () => {
      if (!child.pid) return void child.kill()
      if (IS_MAC) {
        const end = endWithChildren(child.pid, () => child.kill()).finally(() => ending.delete(end))
        ending.add(end)
        return
      }
      execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, (error) => {
        if (error) child.kill()
      })
    }
  }
}
