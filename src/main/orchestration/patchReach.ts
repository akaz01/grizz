// 패치가 프로젝트 밖의 파일을 고치는지. (patch는 .. 과 링크를 그대로 따라간다: 2026-12-27 확인)
import { hostPath } from '../hostPath'
import { isInsideProject } from './projectBounds'
import { FolderNames } from './folderNames'
import { isSettingsPath, namesSettings } from './settingsPlaces'

const FILE_LINE = /^(?:---|\+\+\+|\*\*\*|Index:|rename (?:from|to)|copy (?:from|to)) (.*)$/gm
/** 디스크에서 따라가 볼 자리의 수와, 경로 하나의 단계 수. 넘으면 다 보지 않고 묻는다 */
const [MAX_PLACES, MAX_DEPTH] = [1_000, 40]

const namesIn = (text: string): string[] =>
  [...new Set([...text.matchAll(FILE_LINE)].map((found) => found[1].split('\t')[0].trim().replace(/^"|"$/g, '')))].filter((name) => name && name !== '/dev/null' && !/^\d+(?:,\d+)? (?:\*+|-+)$/.test(name))

/** followsLinks: git apply는 링크를 지나지 않지만 patch는 지난다 */
export function patchLeaves(text: string, projectPath: string, folders: readonly string[], followsLinks: boolean): boolean {
  const names = namesIn(text)
  if (names.some((name) => hostPath.isAbsolute(name) || name.split(/[\\/]+/).includes('..'))) return true
  if (!followsLinks) return false
  const places = new Set<string>()
  const known = new FolderNames()
  for (const name of names) {
    // -p 로 앞을 몇 개 떼는지에 따라 달라진다
    const parts = name.split(/[\\/]+/)
    if (parts.length > MAX_DEPTH) return true
    for (let at = 0; at < parts.length; at += 1) {
      const path = parts.slice(at).join('/')
      if (namesSettings(path)) return true
      // 그 폴더에 없는 이름으로 시작하면 링크를 거칠 수 없다
      for (const folder of folders) if (!known.lacks(folder, parts[at])) places.add(hostPath.resolve(folder, path))
    }
    if (places.size > MAX_PLACES) return true
  }
  return [...places].some((path) => !isInsideProject(projectPath, path) || isSettingsPath(projectPath, projectPath, path))
}
