// 앱 이름이 바뀌어도 쓰던 저장 폴더를 이어서 쓴다.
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
