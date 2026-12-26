// 자동 수락에서, 대화를 시작한 뒤 바뀌었거나 새로 생긴 스크립트를 실행하려 할 때만 묻게 한다.
// 누가 고쳤는지는 보지 않고 시작할 때와 지금을 비교한다: 일꾼이 고친 것도, 사용자가 고친 것도 똑같이 본다.
//
// 한계: 스크립트가 불러오는 다른 파일(import)과, 시험·빌드가 실행하는 코드의 속은 보지 않는다. (docs/security-model.md)
import { statSync } from 'node:fs'
import { mkdir, readdir, readFile, realpath, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { t } from '../../shared/i18n'
import type { ShellKind } from '../../shared/ipc'
import { IS_MAC } from '../../shared/platform'
import { definitionActions, isOrdinaryScript, stepsOf, type Joint, type ScriptAction, type ScriptStep } from '../../shared/scriptRuns'
import { hostPath } from '../hostPath'
import { expandGlob } from './macPlaces'
import type { SecretReach } from './secretFiles'
import { secretsInCommand, secretsInSearch } from './secretReach'
import { writeWithRetry } from '../safeFile'
import { cleanLine } from './runModel'
import { captureFiles, capturePackages, fingerprint, keyOf, mainsOf, nearestPackage, newBaseline, packageFolders, packageName, parseBaseline, readScripts, touchedAt, type ScriptBaseline } from './scriptBaseline'

/** 물어야 하는 까닭 */
export interface ScriptConcern {
  /** 사용자에게 보일 한 줄 */
  reason: string
  /** "이 대화 동안 허용"을 고르면 기억할 것 */
  keys: readonly string[]
}

export interface ScriptQuestion {
  command: string
  shell: ShellKind
  projectPath: string
  /** 명령이 돌 폴더. 없으면(대화창) 프로젝트 폴더와 이 대화에서 옮겨 간 폴더를 모두 본다 */
  folder?: string
}

interface Found {
  text: string
  key: string
}

/** package.json의 실행 내용 하나 */
interface Definition {
  /** pregen·gen·postgen 가운데 하나 */
  part: string
  /** 그것을 부르는 이름 (gen): 허용은 이 이름으로 기억한다 */
  script: string
  now: string
  before: string | undefined
  /** 명령에서 뒤에 덧붙인 인자 */
  extra: readonly string[]
}

/** 확인하는 동안 함께 쓰는 것 */
interface Look {
  baseline: ScriptBaseline | null
  projectPath: string
  /** 이미 본 스크립트 (서로 부르는 스크립트에서 끝없이 돌지 않게) */
  seen: Set<string>
  /** package.json이 있는 폴더들. 한 번만 훑는다 */
  packages?: Promise<string[]>
}

const RUN_ID = /^[A-Za-z0-9_-]{1,64}$/
/** 한 대화에서 기억하는 옮겨 간 폴더 수 */
const MAX_FOLDERS = 20
/** 한 줄에 보일 까닭의 수 */
const MAX_SHOWN = 3
const MAX_NAME = 120
const MAX_DEFINITION = 160

const isFolder = (path: string): Promise<boolean> => stat(path).then((info) => info.isDirectory(), () => false)
/** 링크와 짧은 이름(8.3)을 푼 실제 폴더: 같은 파일을 다른 파일로 보지 않게 */
const realFolder = (path: string): Promise<string> => realpath(path).catch(() => path)
const unique = <T>(items: readonly T[]): T[] => [...new Set(items)]

/** 명령에 적힌 경로를 실제 경로로 (Git Bash의 /c/work 는 C:/work) */
function pathIn(folder: string, path: string, shell: ShellKind): string {
  return hostPath.resolve(folder, shell === 'gitbash' ? path.replace(/^\/([a-z])(?=\/|$)/i, '$1:/') : path)
}

/** 셸이 있을 수 있는 폴더들 */
type Folders = readonly string[]

/** 폴더마다 옮겨 보고, 옮겨 간 곳(moved)과 그 폴더가 없어 옮기지 못하고 남은 곳(failed)을 나눈다 */
async function tryMove(folders: Folders, path: string, shell: ShellKind): Promise<{ moved: Folders; failed: Folders }> {
  const targets = folders.map((folder) => pathIn(folder, path, shell))
  const isThere = await Promise.all(targets.map(isFolder))
  return { moved: unique(targets.filter((_target, index) => isThere[index])), failed: folders.filter((_folder, index) => !isThere[index]) }
}

/**
 * 명령 한 줄을 셸처럼 차례로 따라가며, 하는 일마다 셸이 있을 수 있는 폴더를 알려 준다. 끝난 뒤의 폴더를 돌려준다.
 * 여기까지 성공했을 때(ok)와 실패했을 때(bad) 있을 폴더를 따로 들고 간다: `&&` 뒤는 성공했을 때만, `||` 뒤는 실패했을 때만 이어 가고,
 * 건너뛴 쪽은 그대로 남는다. (셸은 a || b && c 를 (a || b) && c 로 읽는다)
 */
async function walk(steps: readonly ScriptStep[], start: Folders, shell: ShellKind, visit: (action: ScriptAction, folders: Folders) => Promise<void>): Promise<Folders> {
  let [ok, bad, from] = [start, start, start]
  let [skippedOk, skippedBad]: [Folders, Folders] = [[], []]
  let joint: Joint = ';'
  for (const { actions, next } of steps) {
    const all = unique([...ok, ...bad])
    if (joint === ';') [from, skippedOk, skippedBad] = [all, [], []]
    if (joint === '&&') [from, skippedOk, skippedBad] = [ok, [], bad]
    if (joint === '||') [from, skippedOk, skippedBad] = [bad, ok, []]
    // 실행될 일이 없어 보이면(있는 폴더로 옮기기의 실패 등) 모두 본다
    if (from.length === 0) from = all
    let after = { moved: from, failed: from }
    for (const action of actions) {
      if (action.kind === 'move') after = await tryMove(from, action.path, shell)
      else await visit(action, from)
    }
    // | 로 이은 것은 함께 돌고, 셸마다 옮긴 것이 남기도 안 남기도 한다
    if (joint === '|' || next === '|') after = { moved: unique([...from, ...after.moved]), failed: unique([...from, ...after.moved]) }
    ok = unique([...skippedOk, ...after.moved])
    bad = unique([...skippedBad, ...after.failed])
    joint = next
  }
  return unique([...ok, ...bad])
}

function isFolderNow(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    // 없거나, 이름이 너무 길어 폴더일 수 없다
    return false
  }
}

/** 그 폴더에서 셸이 읽는 경로들: ~/ 는 홈 폴더, 별표는 맞는 이름들 */
function pathsNamed(name: string, folder: string): string[] {
  const path = name === '~' || name.startsWith('~/') ? join(homedir(), name.slice(1)) : name
  if (/[*?]/.test(path) && !path.startsWith('/')) return (expandGlob(path, folder) ?? []).map((found) => resolve(folder, found))
  return [resolve(folder, path)]
}

/** 폴더를 옮길 수 있는 낱말이 든 명령 */
const MAY_MOVE = /(?:^|[^\w-])(?:cd|chdir|pushd)(?:$|[^\w-])/

/**
 * 맥: 사용자가 수락한 명령은 어떤 모양이든 될 수 있어(eval "cd src", cd "$PWD/src", if cd src; then) 다 읽지 못한다.
 * 그래서 글 속에 이름이 나온 프로젝트 안의 폴더는 모두 옮겨 갔을 수 있다고 본다. (이름을 계산해 만드는 것은 알 수 없다)
 */
function namedFolders(command: string, start: Folders, projectPath: string): string[] {
  if (!IS_MAC || !MAY_MOVE.test(command)) return []
  const names = unique(command.replace(/\$(?:PWD|\{PWD\})\//g, './').split(/[\s"'`;|&(){}=<>]+/).filter((name) => name && !name.startsWith('-')))
  const isWithin = (path: string): boolean => path === projectPath || path.startsWith(`${projectPath}/`)
  const step = (folders: Folders): string[] => folders.flatMap((folder) => names.flatMap((name) => pathsNamed(name, folder))).filter((path) => isWithin(path) && isFolderNow(path))
  // cd a; cd b 처럼 이어서 옮긴 것까지
  const first = unique(step(start))
  return unique([...first, ...step(first.slice(0, MAX_FOLDERS))])
}

export class ScriptGuard {
  private readonly baselines = new Map<string, ScriptBaseline>()
  private readonly captures = new Map<string, Promise<void>>()
  private readonly packageCaptures = new Map<string, Promise<void>>()
  private readonly saves = new Map<string, Promise<void>>()
  /** 대화창의 셸은 앞 명령에서 옮긴 폴더에 남아 있을 수 있다 */
  private readonly visited = new Map<string, readonly string[]>()

  constructor(private readonly options: { dir: string }) {}

  /** 대화를 켜기 직전에 부른다. 이어 가는 대화면 전의 기준을 그대로 쓴다. */
  async begin(runId: string, projectPath: string): Promise<void> {
    if (!RUN_ID.test(runId)) return
    const saved = await this.load(runId)
    if (saved?.arePackagesCaptured || this.packageCaptures.has(runId)) return
    const baseline = saved ?? (await newBaseline(projectPath))
    this.baselines.set(runId, baseline)
    const packages = capturePackages(baseline)
      .then((found) => this.change(runId, (current) => ({ ...current, packages: { ...found, ...current.packages }, arePackagesCaptured: true })))
      .then(() => this.save(runId))
      .catch(() => {})
    this.packageCaptures.set(runId, packages)
    await this.save(runId)
  }

  /** 뒤에서 적어 두는 일이 끝날 때까지 (시험과 정리할 때) */
  async settled(runId: string): Promise<void> {
    await Promise.all([this.packageCaptures.get(runId), this.captures.get(runId)])
    await this.saves.get(runId)
  }

  /** 파일의 지문을 뒤에서 뜬다. (한 대화에 한 번. 자동 수락을 고른 대화만) */
  capture(runId: string): Promise<void> {
    const started = this.captures.get(runId)
    if (started) return started
    const capture = this.captureOnce(runId).catch(() => {})
    this.captures.set(runId, capture)
    return capture
  }

  private async captureOnce(runId: string): Promise<void> {
    const baseline = await this.load(runId)
    if (!baseline || baseline.isCaptured) return
    const files = await captureFiles(baseline)
    this.change(runId, (current) => ({ ...current, files, isCaptured: true }))
    await this.save(runId)
  }

  /** 묻지 않고 실행하려는 명령이 바뀐 스크립트를 실행하는지. 아니면 null */
  async check(runId: string, question: ScriptQuestion): Promise<ScriptConcern | null> {
    const { command, shell } = question
    const projectPath = await realFolder(question.projectPath)
    const folder = question.folder && (await realFolder(question.folder))
    const look: Look = { baseline: await this.load(runId), projectPath, seen: new Set() }
    void this.capture(runId)
    const found: Found[] = []
    const start = folder ? [folder] : this.foldersOf(runId, projectPath)
    const folders = await walk(stepsOf(command, shell), start, shell, async (action, at) => {
      if (action.kind === 'file') found.push(...(await this.checkFile(look, action, at, shell)))
      if (action.kind === 'script') found.push(...(await this.checkScript(look, action, at)))
    })
    if (!folder) this.remember(runId, projectPath, folders)
    found.push(...this.secretConcerns(look, await secretsInCommand(command, start, (from, path) => pathIn(from, path, shell))))
    return this.concernOf(found)
  }

  /** 묻지 않고 실행하려는 찾기(Claude의 Grep)에 비밀 파일이 나올 수 있는지. 아니면 null */
  async checkSearch(runId: string, input: unknown, projectPath: string): Promise<ScriptConcern | null> {
    const look: Look = { baseline: await this.load(runId), projectPath, seen: new Set() }
    return this.concernOf(this.secretConcerns(look, await secretsInSearch(input, projectPath)))
  }

  /** 이 대화에서 허용하지 않은 비밀 파일마다 하나 */
  private secretConcerns({ baseline, projectPath }: Look, reached: readonly SecretReach[]): Found[] {
    return reached
      .map(({ name, key, isUnsure }) => {
        // 프로젝트 안의 파일은 프로젝트에서 시작하는 경로로 보인다
        const path = isUnsure ? name : key
        const shown = cleanLine(path.startsWith(`${projectPath}${hostPath.sep}`) ? path.slice(projectPath.length + 1).replaceAll('\\', '/') : name, MAX_NAME)
        const text = isUnsure ? t('비밀번호나 API 키가 든 파일이 나오는지 다 확인하지 못했어요: {0}', shown) : t('비밀번호나 API 키가 든 파일을 AI가 보게 될 수 있어요: {0}', shown)
        return { text, key: `secret:${key}` }
      })
      .filter(({ key }) => !baseline?.allowed.includes(key))
  }

  private concernOf(found: readonly Found[]): ScriptConcern | null {
    if (found.length === 0) return null
    const texts = unique(found.map(({ text }) => text))
    const more = texts.length - MAX_SHOWN
    return {
      reason: texts.slice(0, MAX_SHOWN).join(' · ') + (more > 0 ? ` ${t('(그 밖에 {0}개 더)', more)}` : ''),
      keys: unique(found.map(({ key }) => key))
    }
  }

  /** 사용자에게 물은 명령이 폴더를 옮겼을 수 있으니 따라가 둔다. (대화창만) */
  async follow(runId: string, { command, shell, ...question }: ScriptQuestion): Promise<void> {
    const projectPath = await realFolder(question.projectPath)
    const start = this.foldersOf(runId, projectPath)
    this.remember(runId, projectPath, [...(await walk(stepsOf(command, shell), start, shell, async () => {})), ...namedFolders(command, start, projectPath)])
  }

  /** 이 대화 동안은 다시 고쳐도 묻지 않는다. */
  async allow(runId: string, keys: readonly string[]): Promise<void> {
    if (!(await this.load(runId))) return
    this.change(runId, (current) => ({ ...current, allowed: unique([...current.allowed, ...keys]) }))
    await this.save(runId)
  }

  /** 대화가 끝났을 때 (탭을 닫았다) */
  async forget(runId: string): Promise<void> {
    if (!RUN_ID.test(runId)) return
    this.baselines.delete(runId)
    this.visited.delete(runId)
    await this.settled(runId)
    this.captures.delete(runId)
    this.packageCaptures.delete(runId)
    await rm(this.fileOf(runId), { force: true }).catch(() => {})
  }

  /** 앱을 켤 때: 이제 없는 대화의 기준을 지운다. */
  async prune(liveRunIds: readonly string[]): Promise<void> {
    const names = await readdir(this.options.dir).catch(() => [])
    const runIds = names.flatMap((name) => (name.endsWith('.json') ? [name.slice(0, -'.json'.length)] : []))
    await Promise.all(runIds.filter((runId) => !liveRunIds.includes(runId)).map((runId) => this.forget(runId)))
  }

  /** 이 대화의 셸이 있을 수 있는 폴더들 */
  foldersOf(runId: string, projectPath: string): readonly string[] {
    return this.visited.get(runId) ?? [projectPath]
  }

  /** 셸이 지금 있을 수 있는 폴더를 정확히 알 때: 앞의 기록을 바꾼다 */
  moveTo(runId: string, folders: readonly string[]): void {
    if (RUN_ID.test(runId)) this.visited.set(runId, unique(folders).slice(0, MAX_FOLDERS))
  }

  private remember(runId: string, projectPath: string, folders: readonly string[]): void {
    this.visited.set(runId, unique([projectPath, ...folders, ...this.foldersOf(runId, projectPath)]).slice(0, MAX_FOLDERS))
  }

  /**
   * 시작할 때와 내용이 같은지. 지문이 있으면 지문으로: 폴더째 바꿔 놓으면 파일의 시각은 그대로다.
   * 지문을 뜨지 않은 파일은 시작한 뒤로 손대지 않았을 때만 같다고 본다.
   */
  private async isSame({ baseline, projectPath }: Look, path: string): Promise<boolean> {
    if (!baseline) return false
    const before = baseline.files[keyOf(projectPath, path)]
    if (before !== undefined) return before === (await fingerprint(path))
    return ((await touchedAt(path)) ?? Infinity) < baseline.startedAt
  }

  /** 실행하려는 파일. 어느 폴더에도 없으면 묻는다: 실행하기 직전에 생길 수 있다 */
  private async checkFile(look: Look, { path, isOptional }: Extract<ScriptAction, { kind: 'file' }>, folders: Folders, shell: ShellKind): Promise<Found[]> {
    const targets = unique(folders.map((folder) => pathIn(folder, path, shell)))
    const found = await Promise.all(targets.map((target) => this.changedFile(look, target)))
    if (isOptional || found.some((item) => item !== 'missing')) return found.flatMap((item) => (item && item !== 'missing' ? [item] : []))
    const key = `file:${keyOf(look.projectPath, targets[0])}`
    return look.baseline?.allowed.includes(key) ? [] : [{ text: t('아직 없는 스크립트예요: {0}', cleanLine(path, MAX_NAME)), key }]
  }

  private async changedFile(look: Look, path: string): Promise<Found | 'missing' | null> {
    const { baseline, projectPath } = look
    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) return 'missing'
    const key = `file:${keyOf(projectPath, path)}`
    if (baseline?.allowed.includes(key) || (await this.isSame(look, path))) return null
    const relative = hostPath.relative(projectPath, path)
    const name = cleanLine((hostPath.isAbsolute(relative) ? path : relative).replaceAll('\\', '/'), MAX_NAME)
    const isNew = !!baseline && info.birthtimeMs >= baseline.startedAt && baseline.files[keyOf(projectPath, path)] === undefined
    return { text: isNew ? t('대화를 시작한 뒤 새로 생긴 스크립트예요: {0}', name) : t('대화를 시작한 뒤 바뀐 스크립트예요: {0}', name), key }
  }

  private async checkScript(look: Look, action: Extract<ScriptAction, { kind: 'script' }>, folders: Folders, isOrdinary = isOrdinaryScript(action.name)): Promise<Found[]> {
    const { name, isEverywhere, only, folder, extra } = action
    const starts = isEverywhere || only ? await this.packagesNamed(look, isEverywhere ? [] : (only ?? [])) : folder ? folders.map((from) => hostPath.resolve(from, folder)) : folders
    const packages = unique((await Promise.all(starts.map(nearestPackage))).filter((path) => path !== null))
    const found: Found[] = []
    for (const path of packages) {
      const inside = await this.checkPackage(look, path, name, extra, isOrdinary)
      // 부르는 파일 때문에 물었더라도, 이 스크립트를 허용한 것으로 기억한다
      if (inside.length > 0) found.push(...inside, { text: inside[0].text, key: scriptKey(look, path, name) })
    }
    return found
  }

  /** -w web, --filter @shop/web 이 가리키는 꾸러미의 폴더들. 무늬이거나 맞는 것이 없으면 모두 */
  private async packagesNamed(look: Look, wanted: readonly string[]): Promise<Folders> {
    look.packages ??= packageFolders(look.projectPath)
    const all = await look.packages
    if (wanted.length === 0 || wanted.some((name) => /[*{}!^[\]]|\.\.\./.test(name))) return all
    const places = wanted.map((name) => hostPath.resolve(look.projectPath, name).toLowerCase())
    const names = await Promise.all(all.map(packageName))
    const matched = all.filter((folder, index) => places.includes(folder.toLowerCase()) || wanted.includes(names[index] ?? ''))
    return matched.length > 0 ? matched : all
  }

  /** 그 package.json에서 이 이름으로 실행되는 것들 (pre·post, npm이 특별하게 다루는 이름 포함) */
  private async checkPackage(look: Look, path: string, name: string, extra: readonly string[], isOrdinary: boolean): Promise<Found[]> {
    const now = await readScripts(path)
    // 읽을 수 없게 바뀌었으면 무엇이 실행될지 알 수 없다 (bun은 주석이 든 것도 읽는다)
    if (!now) return this.checkFile(look, { kind: 'file', path }, [hostPath.dirname(path)], 'cmd')
    const saved = look.baseline?.packages[keyOf(look.projectPath, path)]
    const before = saved ?? ((await this.isSame(look, path)) ? now : {})
    const has = (script: string): boolean => Object.hasOwn(now, script)
    const isPattern = name.includes('*')
    const pattern = new RegExp(`^${name.split(/\*+/).map((part) => part.replace(/[.+?^${}()|[\]\\]/g, String.raw`\$&`)).join('.*')}$`)
    // restart가 없으면 npm은 stop과 start를 실행한다
    const names = isPattern ? Object.keys(now).filter((script) => pattern.test(script)) : name === 'restart' && !has(name) ? [name, 'stop', 'start'] : [name]
    const found: Found[] = []
    for (const script of names) {
      // 이름 자체가 없어도 pre·post는 실행하는 것들
      if (!has(script) && !['restart', 'start', 'install'].includes(script)) continue
      for (const part of [`pre${script}`, script, `post${script}`]) {
        if (has(part)) found.push(...(await this.checkDefinition(look, path, { part, script, now: now[part], before: before[part], extra: part === name ? extra : [] }, isOrdinary)))
      }
      // start가 없으면 npm은 server.js를 실행한다
      if (script === 'start' && !has(script) && !isOrdinary) found.push(...(await this.checkFile(look, { kind: 'file', path: 'server.js', isOptional: true }, [hostPath.dirname(path)], 'cmd')))
    }
    return found
  }

  /** 실행 내용이 그때와 같은지, 같으면 그것이 부르는 스크립트와 파일도 */
  private async checkDefinition(look: Look, packagePath: string, definition: Definition, isOrdinary: boolean): Promise<Found[]> {
    const { part, script, now, before, extra } = definition
    const key = scriptKey(look, packagePath, script)
    const visit = `${scriptKey(look, packagePath, part)} ${isOrdinary} ${extra.join(' ')}`
    if (look.seen.has(visit) || look.baseline?.allowed.includes(key)) return []
    look.seen.add(visit)
    if (before !== now) {
      return [{ text: t('대화를 시작한 뒤 package.json의 실행 내용이 바뀌었어요: {0} → {1}', cleanLine(part, MAX_NAME), cleanLine(now, MAX_DEFINITION)), key }]
    }
    const found: Found[] = []
    // 실행 내용은 갈래를 다 알 수 없으므로 옮겨 간 폴더를 모두 본다
    let folders: Folders = [hostPath.dirname(packagePath)]
    for (const action of definitionActions([now, ...extra.map((word) => `"${word}"`)].join(' '))) {
      if (action.kind === 'move') folders = unique([...folders, ...(await tryMove(folders, action.path, 'cmd')).moved])
      else if (action.kind === 'script') found.push(...(await this.checkScript(look, action, folders, isOrdinary || isOrdinaryScript(action.name))))
      else if (!isOrdinary) found.push(...(await this.checkCalled(look, action.path, folders)))
    }
    return found
  }

  /** 실행 내용이 부르는 파일. 없는 파일은 넘어간다 (앞 단계가 만들 수 있다). node는 확장자를 빼거나 폴더를 적어도 찾는다 */
  private async checkCalled(look: Look, path: string, folders: Folders): Promise<Found[]> {
    const targets = await Promise.all(
      folders.map(async (from) => {
        const target = hostPath.resolve(from, path)
        if (await isFolder(target)) return mainsOf(target)
        return hostPath.extname(path) ? [target] : [target, `${target}.js`]
      })
    )
    const found = await Promise.all(unique(targets.flat()).map((target) => this.changedFile(look, target)))
    return found.flatMap((item) => (item && item !== 'missing' ? [item] : []))
  }

  private fileOf(runId: string): string {
    return join(this.options.dir, `${runId}.json`)
  }

  private async load(runId: string): Promise<ScriptBaseline | null> {
    const known = this.baselines.get(runId)
    if (known || !RUN_ID.test(runId)) return known ?? null
    const saved = parseBaseline(await readFile(this.fileOf(runId), 'utf8').catch(() => ''))
    // 읽는 사이에 새로 만들었으면 그것을 쓴다
    const current = this.baselines.get(runId) ?? saved
    if (current) this.baselines.set(runId, current)
    return current
  }

  private change(runId: string, update: (current: ScriptBaseline) => ScriptBaseline): void {
    const current = this.baselines.get(runId)
    if (current) this.baselines.set(runId, update(current))
  }

  /** 한 번에 하나씩 쓴다. 쓰지 못해도 이번 실행에서는 메모리의 기준으로 확인한다 */
  private save(runId: string): Promise<void> {
    const next = (this.saves.get(runId) ?? Promise.resolve()).then(async () => {
      const baseline = this.baselines.get(runId)
      if (!baseline) return
      try {
        await mkdir(this.options.dir, { recursive: true })
        await writeWithRetry(this.fileOf(runId), JSON.stringify(baseline))
      } catch (error) {
        console.error('[Grizz] 스크립트 기준을 저장하지 못했다:', error)
      }
    })
    this.saves.set(runId, next)
    return next
  }
}

const scriptKey = ({ projectPath }: Look, packagePath: string, name: string): string => `script:${keyOf(projectPath, packagePath)}#${name}`
