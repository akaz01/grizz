// 이 프로젝트의 git이 "명령을 실행하는" 설정을 갖고 있는지 본다. (읽기만 하고 아무것도 실행하지 않는다)
// 일꾼의 별도 작업 폴더·합치기·커밋은 git이 훅·filter·merge 드라이버를 그대로 실행하므로,
// 남에게 받은 프로젝트라면 처음 일꾼을 허용할 때 사용자가 알 수 있게 한다.
import { readdir } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { GIT_RISK_NOT_INSPECTED } from '../../shared/ipc'
import { BASE_GIT_ARGS, decodeStrict, runGitRaw } from './safeGit'
import { t } from '../../shared/i18n'

const TIMEOUT_MS = 4000
/** 허용 창을 오래 붙잡지 않게: 이보다 오래 걸리면 "검사하지 못했어요"로 알리고 바로 묻는다 */
const INSPECT_LIMIT_MS = 1500
const MAX_BUFFER = 1024 * 1024
/** 검사를 끝내지 못했을 때 보일 이름 ("위험 없음"과 구분되게) */
export const NOT_INSPECTED = GIT_RISK_NOT_INSPECTED
/** 이 저장소 설정(.git/config와 그 안에서 불러온 것)에서 명령을 실행하는 키 (일꾼의 커밋·합치기·작업 폴더 만들기에서 실행될 수 있는 것) */
const RISKY_KEYS_PATTERN =
  '^(core\\.hookspath|core\\.fsmonitor|core\\.sshcommand|core\\.editor|core\\.pager|core\\.askpass|core\\.gitproxy|filter\\..*\\.(clean|smudge|process)|merge\\..*\\.driver|diff\\..*\\.(textconv|command)|diff\\.external|gpg\\.(.*\\.)?program|credential\\..*helper|credential\\.helper|remote\\..*\\.(uploadpack|receivepack))$'

/** 설정 키 → 사용자에게 보일 짧은 이름 */
export function riskLabel(key: string): string {
  const lower = key.toLowerCase()
  if (lower === 'core.hookspath') return t('훅 폴더 바꿈(hooksPath)')
  if (lower.startsWith('filter.')) return 'filter'
  if (lower.startsWith('merge.')) return t('merge 드라이버')
  if (lower.startsWith('diff.')) return t('diff 명령')
  if (lower.startsWith('gpg.')) return t('커밋 서명 프로그램')
  if (lower.startsWith('credential.')) return t('로그인 도우미')
  if (lower.startsWith('remote.')) return t('원격 명령')
  return lower.slice('core.'.length)
}

/** 훅 폴더에서 실제 훅 파일 수 (git이 넣어 두는 .sample 예시는 뺀다) */
async function countHooks(hooksDir: string): Promise<number> {
  const entries = await readdir(hooksDir, { withFileTypes: true }).catch(() => [])
  return entries.filter((entry) => entry.isFile() && !entry.name.endsWith('.sample')).length
}

/**
 * 명령을 실행하는 git 설정의 짧은 목록. 없거나 git 저장소가 아니면 빈 목록.
 * 예: ['훅 2개', 'filter', 'merge 드라이버']
 */
export async function inspectRepoRisks(projectPath: string, limitMs = INSPECT_LIMIT_MS): Promise<string[]> {
  // 시간 안에 못 끝내면 기다리기만 멈추는 게 아니라 git을 끈다. (뒤에서 계속 도는 git이 프로젝트 폴더를 붙잡지 않게)
  // git이 실제로 멈춘 뒤에 "검사하지 못했어요"를 돌려준다. (끈 git은 바로 끝나므로 오래 걸리지 않는다)
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), limitMs)
  try {
    return await inspect(projectPath, stop.signal)
  } finally {
    clearTimeout(timer)
  }
}

async function inspect(projectPath: string, signal: AbortSignal): Promise<string[]> {
  const options = { timeoutMs: TIMEOUT_MS, maxBuffer: MAX_BUFFER, signal }
  const gitDir = await runGitRaw(projectPath, [...BASE_GIT_ARGS, 'rev-parse', '--git-common-dir'], options)
  // -1: 실행하지 못했거나 시간 초과·멈춤 (git 저장소가 아닌 것과 구분한다)
  if (gitDir.code === -1 || signal.aborted) return [NOT_INSPECTED]
  if (gitDir.code !== 0) return []
  const commonDir = gitDir.stdout.toString('utf8').trim()
  const hooksDir = isAbsolute(commonDir) ? join(commonDir, 'hooks') : join(projectPath, commonDir, 'hooks')

  const labels: string[] = []
  const hookCount = await countHooks(hooksDir)
  if (hookCount > 0) labels.push(t('훅 {0}개', hookCount))

  // --local: 이 저장소의 설정만 (사용자 전역 설정의 git-lfs 같은 것은 본인이 넣은 것이라 경고하지 않는다)
  // --includes: 파일 하나만 정해 읽으면 git은 include.path로 불러온 파일을 따라가지 않으므로 꼭 붙인다
  // 시간이 다 됐으면 다음 git은 시작하지 않는다.
  if (signal.aborted) return [...new Set([...labels, NOT_INSPECTED])]
  const config = await runGitRaw(
    projectPath,
    [...BASE_GIT_ARGS, 'config', '--local', '--includes', '-z', '--name-only', '--get-regexp', RISKY_KEYS_PATTERN],
    options
  )
  if (config.code === 0) {
    const keys = decodeStrict(config.stdout)
    if (keys === null) labels.push(t('알아볼 수 없는 설정'))
    else for (const key of keys.split('\0').filter(Boolean)) labels.push(riskLabel(key))
  } else if (config.code === -1) {
    labels.push(NOT_INSPECTED)
  } else if (config.code !== 1) {
    labels.push(t('읽지 못한 설정'))
  }
  return [...new Set(labels)]
}
