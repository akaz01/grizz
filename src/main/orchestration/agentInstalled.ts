// 이 컴퓨터에 그 AI가 설치되어 있는지: PATH에서 실행 파일이 있는지만 본다. (실행하지 않는다)
import { existsSync } from 'node:fs'
import type { AgentKind } from '../../shared/settings'
import { findClaudeExecutable } from '../chat/claudeFiles'
import { findProgram } from '../git/gitPath'

/** 설치 방법에 따라 진짜 실행 파일(.exe)이거나 npm이 만든 .cmd다 */
const EXTENSIONS = ['.exe', '.cmd'] as const

export function isAgentInstalled(agent: AgentKind, pathVariable = process.env.PATH ?? '', exists: (file: string) => boolean = existsSync): boolean {
  if (EXTENSIONS.some((extension) => findProgram(`${agent}${extension}`, pathVariable, exists) !== null)) return true
  // Claude 공식 설치 폴더는 PATH에 빠져 있을 때가 있어, 앱이 탭의 PATH에 더해 준다
  return agent === 'claude' && findClaudeExecutable(pathVariable) !== null
}
