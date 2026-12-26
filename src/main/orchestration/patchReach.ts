// 패치가 프로젝트 밖의 파일을 고치는지. (patch는 .. 과 링크를 그대로 따라간다: 2026-12-27 확인)
import { hostPath } from '../hostPath'
import { isInsideProject } from './projectBounds'
import { isSettingsPath } from './settingsPlaces'

const FILE_LINE = /^(?:---|\+\+\+|\*\*\*|Index:|rename (?:from|to)|copy (?:from|to)) (.*)$/gm
/** 이보다 많은 경로를 고치는 패치는 다 보지 않고 묻는다 */
const MAX_PLACES = 2_000

const namesIn = (text: string): string[] =>
  [...new Set([...text.matchAll(FILE_LINE)].map((found) => found[1].split('\t')[0].trim().replace(/^"|"$/g, '')))].filter((name) => name && name !== '/dev/null' && !/^\d+(?:,\d+)? (?:\*+|-+)$/.test(name))

/** followsLinks: git apply는 링크를 지나지 않지만 patch는 지난다 */
export function patchLeaves(text: string, projectPath: string, folders: readonly string[], followsLinks: boolean): boolean {
  const names = namesIn(text)
  if (names.some((name) => hostPath.isAbsolute(name) || name.split(/[\\/]+/).includes('..'))) return true
  if (!followsLinks) return false
  const places = new Set<string>()
  for (const name of names) {
    // -p 로 앞을 몇 개 떼는지에 따라 달라진다
    const parts = name.split(/[\\/]+/)
    for (let at = 0; at < parts.length; at += 1) for (const folder of folders) places.add(hostPath.resolve(folder, parts.slice(at).join('/')))
    if (places.size > MAX_PLACES) return true
  }
  return [...places].some((path) => !isInsideProject(projectPath, path) || isSettingsPath(projectPath, projectPath, path))
}
