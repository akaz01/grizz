// 탭 안에서 `mterm`이라고 치면 실행될 작은 실행 파일(mterm.cmd, Git Bash용 mterm)을 만든다.
// (`mt`는 Windows SDK의 mt.exe와 이름이 겹쳐서 쓰지 않는다)
// 앱 실행 파일을 Node처럼 돌려 mt.js를 실행하므로, 사용자 컴퓨터에 Node가 없어도 된다.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CLI_NAME } from '../../shared/control'

export interface CliPaths {
  /** 앱 실행 파일 (개발 중: electron.exe, 설치판: multiterm.exe) */
  executable: string
  /** 빌드된 mt.js 위치 */
  script: string
}

/** PowerShell·cmd에서 실행되는 mterm.cmd 내용 */
export function cmdLauncher({ executable, script }: CliPaths): string {
  return ['@echo off', 'setlocal', 'set ELECTRON_RUN_AS_NODE=1', 'set NODE_NO_WARNINGS=1', `"${executable}" "${script}" %*`, ''].join('\r\n')
}

/** Git Bash에서 실행되는 mterm 내용 (경로는 C:/... 모양으로) */
export function shLauncher({ executable, script }: CliPaths): string {
  const slash = (path: string): string => path.replace(/\\/g, '/')
  return ['#!/bin/sh', `ELECTRON_RUN_AS_NODE=1 NODE_NO_WARNINGS=1 exec "${slash(executable)}" "${slash(script)}" "$@"`, ''].join('\n')
}

/** 내용이 바뀌었을 때만 쓴다. (지휘자 hook 파일도 같은 방식으로 만든다) */
export async function writeIfChanged(path: string, content: string): Promise<void> {
  const current = await readFile(path, 'utf8').catch(() => null)
  if (current !== content) await writeFile(path, content, { encoding: 'utf8', mode: 0o755 })
}

/** binDir에 mterm.cmd와 mterm을 만들고 그 폴더를 돌려준다. */
export async function installCli(binDir: string, paths: CliPaths): Promise<string> {
  await mkdir(binDir, { recursive: true })
  await writeIfChanged(join(binDir, `${CLI_NAME}.cmd`), cmdLauncher(paths))
  await writeIfChanged(join(binDir, CLI_NAME), shLauncher(paths))
  return binDir
}
