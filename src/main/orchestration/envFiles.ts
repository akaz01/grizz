// 격리 작업 폴더로 복사해 주는 비밀 설정 파일(.env 등). git에 없어서 따라오지 않으므로 앱이 복사하고, 커밋되지 않게 지킨다.
import { existsSync } from 'node:fs'
import { copyFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { trackedFiles } from './gitWorktree'

/** .env, .env.local 등 (프로젝트 맨 위의 것만) */
const ENV_FILE = /^\.env(\.[A-Za-z0-9_-]+)?$/

async function envFiles(projectPath: string): Promise<string[]> {
  const entries = await readdir(projectPath, { withFileTypes: true }).catch(() => [])
  return entries.filter((entry) => entry.isFile() && ENV_FILE.test(entry.name)).map((entry) => entry.name)
}

/** 작업 폴더로 복사한다. (이미 있으면 그대로 둔다) */
export async function copyEnvFiles(projectPath: string, dir: string): Promise<void> {
  for (const name of await envFiles(projectPath)) {
    if (!existsSync(join(dir, name))) await copyFile(join(projectPath, name), join(dir, name)).catch(() => {})
  }
}

/** git이 관리하지 않는 비밀 파일 이름: 일꾼이 .gitignore를 고쳐도 커밋하거나 다른 AI에게 보이지 않는다 */
export async function secretFiles(projectPath: string): Promise<string[]> {
  const names = await envFiles(projectPath)
  if (names.length === 0) return []
  const tracked = await trackedFiles(projectPath, names)
  return names.filter((name) => !tracked.includes(name))
}
