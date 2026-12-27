// 모르는 도구(MCP)가 폴더를 통째로 지우거나 옮기거나 베낄 때, 그 속에 묻는 규칙을 정하는 설정(guardedSettings.ts)이 있는지 본다. (acceptRules.ts가 쓴다)
// 무엇을 하는 도구인지는 이름으로만 짐작할 수 있다. 이름이 특이한 도구는 놓칠 수 있다 (한계: docs/security-model.md)
import { win32 } from 'node:path'
import { isSettingsPlace, listsSettings } from './guardedSettings'
import { lookablePath } from './optionSpec'
import { beforeWildcard, expandBraces, isAbsentName } from './projectPlace'

/** 적은 폴더를 통째로 지우거나 옮기거나 베낄 수 있는 도구 */
const HANDLES_FOLDERS = /delet|remov|clear|clean|empty|wipe|purge|trash|eras|mov|renam|cop(?:y|ie)|sync|mirror|replace_?(?:dir|folder|tree)|extract|unzip|unlink|destroy|nuke|prune|rimraf|rmtree|deltree|drop|(?:^|_)(?:rm|cp|mv|rmdir)(?:_|$)/i
/** 받는 곳에 있던 것까지 치울 수 있는 도구 (rsync --delete 처럼) */
const REPLACES_TARGET = /sync|mirror|replace/i
/** 저장소를 통째로 베끼거나 옮기면 그 .git의 설정과 hook도 함께 간다 */
const CARRIES_FOLDERS = /mov|renam|cop(?:y|ie)|sync|mirror|(?:^|_)(?:cp|mv)(?:_|$)/i
/** 서버의 이름(mcp__sync__list_directory)에만 걸린 것이면 읽는 도구다 */
const ONLY_READS = /^(?:list|read|get|search|find|stat|info|view|show|tree|describe|check|diff|count|exists)(?:[_A-Z-]|$)/
const SOURCE_FIELD = /^(?:src|source|from|old)/i
const TARGET_FIELD = /^(?:dst|dest|destination|to$|target|new|into|output)/i
/** 경로가 아니라 글이 든 칸 */
const TEXT_FIELD = /text|content|pattern|query|body|message|regex|code|comment|description|string|diff|patch/i
/** 경로로 볼 글의 최대 길이. 더 길거나 여러 줄이면 이야기다 */
export const MAX_PATH_TEXT = 260
/** 셸이 아니어도 많은 도구가 알아듣는 무늬: @(docs|x), !(web) */
const NAME_GROUP = /[^\\/]*[@!+*?]\(.*$/

/** 통째로 다룰 수 있는 곳들. 베끼거나 옮길 때 받는 곳은 뺀다. 경로를 칸의 이름으로 적기도 한다({docs: true}) */
function handledPaths(value: unknown, hasTarget: boolean): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap((item) => handledPaths(item, hasTarget))
  if (typeof value !== 'object' || value === null) return []
  const fields = Object.entries(value).filter(([key]) => !TEXT_FIELD.test(key))
  const hasSource = fields.some(([key]) => SOURCE_FIELD.test(key))
  return fields
    .filter(([key]) => hasTarget || !(hasSource && TARGET_FIELD.test(key)))
    .flatMap(([key, inner]) => {
      if (typeof inner === 'string') return [hasTarget && inner.trim() === '' && TARGET_FIELD.test(key) ? '.' : inner]
      return [...(Array.isArray(inner) ? [] : [key]), ...handledPaths(inner, hasTarget)]
    })
}

/** 적은 폴더(별표와 묶음 포함) 속에 그런 설정이 있는지 */
function holdsSettingsInside(text: string, project: string, places: readonly string[], carries: boolean): boolean {
  const given = text.trim()
  if (given === '' || given.includes('\n')) return false
  const names = expandBraces(given)
  if (!names) return true
  return names
    .map((name) => win32.normalize(name.replace(NAME_GROUP, '*') || '.'))
    .some((path) => {
      if (path.length > MAX_PATH_TEXT) return false
      const folder = beforeWildcard(path)
      const patterns = folder === path ? null : [path.split(/[\\/]+/).pop() || '*']
      return places.some((place) => {
        if (folder === path && isSettingsPlace(project, place, path, 'gitbash')) return true
        const full = lookablePath(place, folder, 'gitbash')
        if (full === null || isAbsentName(place, path)) return false
        // 아래 폴더에 받아 둔 저장소를 지우는 것은 흔한 일이지만, 맨 위의 .git은 지키는 것이다
        const isTop = win32.relative(project, full) === ''
        return listsSettings(project, full, { patterns, isRecursive: true, match: 'any', skipsGit: !carries && !isTop })
      })
    })
}

export function handlesSettings(toolName: string, input: unknown, project: string, places: readonly string[]): boolean {
  const own = toolName.split('__').pop() ?? toolName
  if (!HANDLES_FOLDERS.test(own) && (ONLY_READS.test(own) || !HANDLES_FOLDERS.test(toolName))) return false
  return handledPaths(input, REPLACES_TARGET.test(toolName)).some((text) => holdsSettingsInside(text, project, places, CARRIES_FOLDERS.test(toolName)))
}
