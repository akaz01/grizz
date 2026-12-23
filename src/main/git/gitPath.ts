// 앱이 실행할 git의 전체 경로. 이름(git)만 주면 Windows는 PATH보다 작업 폴더를 먼저 찾아,
// 프로젝트나 일꾼 폴더에 놓인 git.exe를 앱의 권한으로 실행하게 된다.
import { existsSync } from 'node:fs'
import { win32 } from 'node:path'

let found: string | null = null

/** PATH의 폴더에서 찾은 프로그램 (전체 경로로 적힌 폴더만 본다). 없으면 null */
export function findProgram(name: string, pathVariable: string, exists: (file: string) => boolean = existsSync): string | null {
  const dirs = pathVariable.split(';').map((dir) => dir.trim().replace(/^"|"$/g, ''))
  // 드라이브 이름이 있는 경로만: "." 이나 "\tools" 는 작업 폴더에 따라 달라진다
  const files = dirs.filter((dir) => /^(?:[A-Za-z]:[\\/]|\\\\)/.test(dir)).map((dir) => win32.join(dir, name))
  return files.find(exists) ?? null
}

export const findGit = (pathVariable: string, exists?: (file: string) => boolean): string | null => findProgram('git.exe', pathVariable, exists)

/** 실행할 git. 찾지 못하면 실행이 실패하는 경로를 준다 (이름만 주어 작업 폴더의 것을 부르지 않게) */
export function gitPath(): string {
  if (process.platform !== 'win32') return 'git'
  found ??= findGit(process.env.PATH ?? '')
  return found ?? win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'git.exe')
}
