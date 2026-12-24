// 앱 이름이 바뀌어도 쓰던 저장 폴더를 이어서 쓴다.
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'

/** Grizz가 되기 전에 쓰던 이름들. 저장 폴더 이름이기도 하다. (가까운 이름부터) */
const LEGACY_APP_NAMES = ['Panelope', 'Multiterm', '멀티텀']
/** 작업 공간 파일이 없어도(프로젝트를 넣기 전이거나 망가져 치워 둔 때) 쓰던 폴더임을 알려 주는 것들 */
const OTHER_DATA = ['settings.json', 'orchestration', 'worktrees', 'speech']

/**
 * 새 이름의 폴더가 아직 없고 옛 이름으로 쓰던 폴더가 있으면 그 폴더를 돌려준다. (없으면 null: 새 폴더를 쓴다)
 * 옮기지는 않는다: 격리 작업 폴더가 git에 전체 경로로 기록되어 있어 옮기면 끊어진다.
 */
export function legacyUserDataDir(appData: string, appName: string, exists: (path: string) => boolean): string | null {
  if (exists(join(appData, appName))) return null
  const folders = LEGACY_APP_NAMES.map((name) => join(appData, name))
  const holding = (items: readonly string[]): string | undefined => folders.find((dir) => items.some((item) => exists(join(dir, item))))
  return holding(['workspace.json']) ?? holding(OTHER_DATA) ?? null
}

// ---------- Microsoft Store판 ----------
// Store판은 앱이 AppData에 쓰는 것을 Windows가 따로 가둬, 터미널에서 도는 mterm과 AI가 볼 수 없다. 그래서 사용자 폴더에 둔다.

const STORE_FOLDER = '.grizz'
const SETTINGS = 'settings.json'
/** 맨 마지막에 가져온다: 이 파일이 있으면 가져오기가 끝났거나 이미 쓰고 있는 것이다 */
const WORKSPACE = 'workspace.json'
const RUNS_FOLDER = 'orchestration'
const RUN_FILE = /^r-[0-9a-f]{8}\.json$/
/** 받아쓰기 모델(500MB 남짓)이 든 폴더와 파일 이름 */
const SPEECH_FOLDER = 'speech'
const SPEECH_MODEL = 'ggml-large-v3-turbo-q5_0.bin'
/** 앱이 켜져 있는 동안만 저장 폴더에 있는 파일 (Chromium이 만들고 꺼지면 지운다) */
const RUNNING_MARK = 'lockfile'
const COPY_ATTEMPTS = 5
const COPY_RETRY_MS = 100

export const storeUserDataDir = (home: string): string => join(home, STORE_FOLDER)

/** 이 저장 폴더를 쓰는 앱이 지금 켜져 있는지 */
export const isInUse = (userData: string): boolean => existsSync(join(userData, RUNNING_MARK))

/** none: 가져올 것이 없거나 이미 쓰고 있음, failed: 일부를 못 가져옴 (다음에 켤 때 다시 한다) */
export type CarryOver = 'none' | 'carried' | 'failed'
type CopyFile = (from: string, to: string) => void

/**
 * Store판을 처음 켤 때: 설치판을 쓰던 저장 폴더가 있으면 프로젝트 목록·설정·지휘 기록을 복사해 온다. (원본은 건드리지 않는다)
 * 이미 있는 파일은 덮지 않고, 프로젝트 목록을 맨 마지막에 가져온다. 그래서 도중에 꺼지거나 실패하면 다음에 켤 때 나머지를 이어서 가져온다.
 * 격리 작업 폴더(worktrees)는 git에 전체 경로로 적혀 있어 옮기지 않는다: 하던 격리 작업은 합치거나 버릴 수만 있다.
 */
export function carryOverUserData(from: string | null, to: string, copy: CopyFile = copyFileSync): CarryOver {
  if (!from || existsSync(join(to, WORKSPACE))) return 'none'
  const runs = runFilesIn(join(from, RUNS_FOLDER))
  if (![SETTINGS, WORKSPACE].some((name) => existsSync(join(from, name))) && runs.length === 0) return 'none'
  try {
    mkdirSync(join(to, RUNS_FOLDER), { recursive: true })
    let isWhole = true
    for (const name of [SETTINGS, ...runs.map((file) => join(RUNS_FOLDER, file))]) isWhole = bring(from, to, name, copy) && isWhole
    shareSpeechModel(from, to)
    // 나머지를 못 가져왔어도 프로젝트 목록은 가져온다. 목록이 비면 앱을 쓸 수 없다.
    return bring(from, to, WORKSPACE, copy) && isWhole ? 'carried' : 'failed'
  } catch {
    return 'failed'
  }
}

function runFilesIn(folder: string): string[] {
  try {
    return readdirSync(folder).filter((name) => RUN_FILE.test(name))
  } catch {
    return []
  }
}

/** 파일 하나를 옆에 복사한 뒤 이름을 바꾼다. (반쯤 쓴 파일이 남지 않게) 백신이 잠깐 잡고 있으면 다시 해 본다. */
function bring(from: string, to: string, name: string, copy: CopyFile): boolean {
  const [source, target] = [join(from, name), join(to, name)]
  for (let attempt = 1; ; attempt++) {
    if (existsSync(target) || !existsSync(source)) return true
    try {
      copy(source, `${target}.new`)
      renameSync(`${target}.new`, target)
      return true
    } catch {
      if (attempt === COPY_ATTEMPTS) return false
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, COPY_RETRY_MS)
    }
  }
}

/** 모델은 복사하지 않고 같은 파일을 함께 쓴다(하드 링크). 안 되면(다른 드라이브 등) 쓸 때 다시 내려받는다. */
function shareSpeechModel(from: string, to: string): void {
  const [source, target] = [from, to].map((dir) => join(dir, SPEECH_FOLDER, SPEECH_MODEL))
  if (existsSync(target) || !existsSync(source)) return
  try {
    mkdirSync(join(to, SPEECH_FOLDER), { recursive: true })
    linkSync(source, target)
  } catch {
    // 받아쓰기를 처음 쓸 때 내려받기를 권한다
  }
}
