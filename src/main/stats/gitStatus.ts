// 프로젝트 폴더의 git 브랜치와 저장 안 한 변경 수를 읽는다.
// runSafeGit: 저장소 설정에 숨은 명령(fsmonitor·filter)이 실행되지 않게 막고 부른다. (5초마다 부르므로 특히 중요)
import type { GitStatus } from '../../shared/stats'
import { runSafeGit } from '../git/safeGit'

const GIT_TIMEOUT_MS = 4000
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024
const NO_COMMITS_PREFIX = 'No commits yet on '

function parseBranchHeader(header: string): { branch: string | null; ahead: number; behind: number } {
  if (header.startsWith(NO_COMMITS_PREFIX)) {
    return { branch: header.slice(NO_COMMITS_PREFIX.length).trim() || null, ahead: 0, behind: 0 }
  }
  if (header.startsWith('HEAD (no branch)')) return { branch: null, ahead: 0, behind: 0 }
  // 예: "main...origin/main [ahead 2, behind 1]"
  const match = /^(\S+?)(?:\.\.\.\S+)?(?: \[(.*)\])?$/.exec(header)
  const tracking = match?.[2] ?? ''
  return {
    branch: match?.[1] ?? null,
    ahead: Number(/ahead (\d+)/.exec(tracking)?.[1] ?? 0),
    behind: Number(/behind (\d+)/.exec(tracking)?.[1] ?? 0)
  }
}

/** `git status --porcelain=v1 -b` 결과를 읽는다. */
export function parseGitStatus(output: string): GitStatus {
  const lines = output.split(/\r?\n/).filter((line) => line.length > 0)
  const header = lines[0]?.startsWith('## ') ? lines[0].slice(3) : ''
  const changedFiles = lines.filter((line) => !line.startsWith('## ')).length
  return { isRepo: true, changedFiles, ...parseBranchHeader(header) }
}

/** git이 없거나 git 저장소가 아니면 { isRepo: false } */
export async function readGitStatus(cwd: string): Promise<GitStatus> {
  const output = await runSafeGit(cwd, ['status', '--porcelain=v1', '-b'], { timeoutMs: GIT_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES })
  return output === null ? { isRepo: false } : parseGitStatus(output)
}
