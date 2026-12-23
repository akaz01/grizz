// `mterm` 명령의 인자를 읽는다.
import type { ControlArgs } from '../shared/control'

export interface ParsedArgv {
  command: string | undefined
  args: ControlArgs
}

/** `mterm status --lines 20 --verbose` → { command: 'status', args: { lines: '20', verbose: true } } */
export function parseArgv(argv: readonly string[]): ParsedArgv {
  const [command, ...rest] = argv
  const args: ControlArgs = {}
  for (let i = 0; i < rest.length; i++) {
    const flag = /^--([a-z][a-z0-9-]*)$/.exec(rest[i])?.[1]
    if (!flag) continue
    const next = rest[i + 1]
    if (next !== undefined && !next.startsWith('--')) {
      args[flag] = next
      i++
    } else {
      args[flag] = true
    }
  }
  return { command, args }
}
