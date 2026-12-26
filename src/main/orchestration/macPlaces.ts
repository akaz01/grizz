// 맥: 자동 수락할 명령에 적힌 경로와 별표가 디스크에서 실제로 가리키는 곳을 본다. (글자만 보는 규칙은 shared/autoAccept.ts)
// 글자로는 프로젝트 안이어도 링크를 따라가면 밖일 수 있고, 별표가 펼친 이름이 -로 시작하면 옵션이 된다.
import { lstatSync, readdirSync, statSync, type Dirent } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { nameForm, realPathOf } from '../hostPath'
import { SEARCH_TOOL, zshCommands, type ZshCommand, type ZshWord } from '../../shared/zshCommand'

const MOVES: readonly string[] = ['cd', 'chdir', 'pushd']
/** 한 낱말이 펼쳐지는 파일이 이보다 많으면 다 보지 않고 묻는다 */
const MAX_MATCHES = 1_000

export interface PlaceRules {
  /** 프로젝트 안의 보통 파일이나 폴더인지 (링크를 따라간 곳으로 본다) */
  isPlace(path: string): boolean
  /** 아직 없는 경로가 링크를 거쳐 프로젝트 밖으로 나가지 않는지 */
  isInside(path: string): boolean
}

/** 링크 자신이라도 그 이름이 있는지 */
function hasEntry(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function entriesIn(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true })
  } catch {
    return []
  }
}

/** 폴더 자신과 그 아래의 모든 폴더 (zsh의 **처럼 링크로는 들어가지 않는다). 너무 많으면 null */
function foldersUnder(folder: string, start: string): string[] | null {
  const found = [start]
  for (let at = 0; at < found.length; at++) {
    if (found.length > MAX_MATCHES) return null
    const here = found[at]
    found.push(...entriesIn(resolve(folder, here)).filter((entry) => entry.isDirectory()).map(({ name }) => join(here, name)))
  }
  return found
}

/** 별표 낱말을 셸처럼 펼친다. (점으로 시작하는 이름도 넣는다: globdots를 켠 사람도 있다) 너무 많으면 null */
export function expandGlob(pattern: string, folder: string): string[] | null {
  if (pattern.startsWith('/')) return null
  let found = ['']
  for (const part of nameForm(pattern).split('/')) {
    if (part === '**') {
      const under = found.map((path) => foldersUnder(folder, path))
      if (under.includes(null)) return null
      found = [...new Set(under.flatMap((paths) => paths ?? []))]
    } else if (!/[*?]/.test(part)) found = found.map((path) => join(path, part))
    else {
      const matcher = new RegExp(`^${part.replace(/[.+^${}()|[\]\\]/g, String.raw`\$&`).replaceAll('*', '.*').replaceAll('?', '.')}$`, 'isu')
      found = found.flatMap((path) => entriesIn(resolve(folder, path)).filter(({ name }) => matcher.test(nameForm(name))).map(({ name }) => join(path, name)))
    }
    if (found.length > MAX_MATCHES) return null
  }
  return found.filter((path) => hasEntry(resolve(folder, path)))
}

/** git이 저장소로 여기는 폴더인지. objects와 refs는 commondir에 적힌 다른 폴더에 있을 수도 있다 */
const looksLikeRepo = (folder: string): boolean => {
  const has = (name: string): boolean => hasEntry(join(folder, name))
  return has('HEAD') && (has('commondir') || (has('objects') && has('refs')))
}

/** 프로젝트 안에 git 저장소처럼 꾸민 보통 폴더에 있는지. git은 그 폴더의 config에 적힌 명령을 돌린다 (git은 링크를 따라간 실제 위치에서 위로 찾는다) */
const isInFakeRepo = (folder: string, rules: PlaceRules): boolean => [folder, realPathOf(folder)].some((path) => path !== null && isUnderFakeRepo(path, rules))

function isUnderFakeRepo(folder: string, { isPlace }: PlaceRules): boolean {
  for (let at = folder; isPlace(at); at = dirname(at)) {
    if (looksLikeRepo(at)) return true
    if (at === dirname(at)) return false
  }
  return false
}

/** git이 도는 폴더: -C 로 적은 곳이나 지금 폴더 */
function gitFolder(rest: readonly ZshWord[], folder: string): string {
  const at = rest.findIndex(({ text }) => text === '-C')
  return at < 0 ? folder : resolve(folder, rest[at + 1]?.text ?? '.')
}

/** 낱말 하나가 그 폴더에서 안전한지. mustMatch: 별표에 맞는 것이 꼭 있어야 하는지 */
function isWordSafe({ text, isGlob }: ZshWord, folder: string, mustMatch: boolean, { isPlace, isInside }: PlaceRules): boolean {
  if (/^(?:[12]?>)?\/dev\/null$/.test(text)) return true
  if (isGlob && !text.startsWith('-')) {
    const matches = expandGlob(text, folder)
    return matches !== null && (matches.length > 0 || !mustMatch) && matches.every((path) => !path.startsWith('-') && isPlace(resolve(folder, path)))
  }
  const path = resolve(folder, text.startsWith('-') ? text.slice(text.indexOf('=') + 1) : text)
  // 있는 것이면 보통 파일이어야 하고, 없는 것(찾을 글이거나 새로 만들 것)은 링크를 거쳐 밖으로 나가지만 않으면 된다
  return hasEntry(path) ? isPlace(path) : isInside(path)
}

/**
 * 명령을 차례로 따라가며 모든 낱말을 본다. starts는 셸이 있을 수 있는 폴더들이고, 그 모든 곳에서 안전해야 한다.
 * cd로 옮긴 폴더도 따라가고, 옮겨졌는지 알 수 없으면(&& 뒤의 cd) 옮기기 전의 폴더에서도 본다.
 */
export function areMacPlacesPlain(command: string, starts: readonly string[], rules: PlaceRules): boolean {
  // 프로젝트 밖으로 옮겨 갔을 수 있으면 경로를 적지 않은 명령(ls)도 밖을 본다
  if (!starts.every((folder) => rules.isPlace(folder))) return false
  let folders = starts
  /** 이 명령에서 mkdir로 만드는 것들 (mkdir -p out && cd out) */
  let made: readonly string[] = []
  const check = ({ words: [head, ...rest], isPiped, isConditional }: ZshCommand): boolean => {
    if (!MOVES.includes(head.text)) {
      if (head.text === 'mkdir') made = [...made, ...folders.flatMap((folder) => rest.map(({ text }) => resolve(folder, text)))]
      // 찾을 곳으로 적은 별표가 사라지면(nullglob) 폴더 전체를 찾는다
      const mustMatch = SEARCH_TOOL.test(head.text)
      if (/^(?:git|gh)$/.test(head.text) && folders.some((folder) => isInFakeRepo(gitFolder(rest, folder), rules))) return false
      return folders.every((folder) => rest.every((word) => isWordSafe(word, folder, mustMatch, rules)))
    }
    // | 안에서는 옮겨졌는지 알 수 없다
    if (isPiped || rest.length !== 1 || rest[0].isGlob) return false
    const moves = folders.map((folder) => ({ from: folder, to: resolve(folder, rest[0].text) }))
    const isThere = ({ to }: { to: string }): boolean => made.includes(to) || isFolder(to)
    const moved = moves.filter(isThere)
    // 어디에도 없는 폴더면 cdpath 설정에 따라 다른 곳으로 갈 수 있다
    if (moved.length === 0 || !moved.every(({ to }) => (hasEntry(to) ? rules.isPlace(to) : rules.isInside(to)))) return false
    // mkdir가 실패했을 수도 있으니, 지금 있는 폴더로 옮길 때만 옮겨졌다고 믿는다
    const stayed = isConditional ? moves : moves.filter(({ to }) => !isFolder(to))
    folders = [...new Set([...moved.map(({ to }) => to), ...stayed.map(({ from }) => from)])]
    return true
  }
  return zshCommands(command).every(check)
}
