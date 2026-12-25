// 자동 수락에서, 대화를 시작한 뒤 바뀌었거나 새로 생긴 스크립트를 실행하려 할 때만 묻게 한다.
// 누가 고쳤는지는 보지 않고 시작할 때와 지금을 비교한다: 일꾼이 고친 것도, 사용자가 고친 것도 똑같이 본다.
//
// 한계: 스크립트가 불러오는 다른 파일(import)과, 시험·빌드가 실행하는 코드의 속은 보지 않는다. (docs/security-model.md)
import { mkdir, readdir, readFile, realpath, rm, stat } from 'node:fs/promises'
import { join, win32 } from 'node:path'
import { t } from '../../shared/i18n'
import type { ShellKind } from '../../shared/ipc'
import { filesInDefinition, isOrdinaryScript, scriptsInDefinition, stepsOf, type ScriptStep } from '../../shared/scriptRuns'
import { writeWithRetry } from '../safeFile'
import { cleanLine } from './runModel'
import { captureProject, fingerprint, keyOf, newBaseline, PACKAGE_FILE, packageFolders, parseBaseline, readScripts, touchedAt, type ScriptBaseline } from './scriptBaseline'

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

/** 확인하는 동안 함께 쓰는 것 */
interface Look {
  baseline: ScriptBaseline | null
  projectPath: string
  /** 이미 본 스크립트 (서로 부르는 스크립트에서 끝없이 돌지 않게) */
  seen: Set<string>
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
  return win32.resolve(folder, shell === 'gitbash' ? path.replace(/^\/([a-z])(?=\/|$)/i, '$1:/') : path)
}

/** cd로 옮겨 간 폴더들. 없는 폴더면 옮기지 못하고 그대로 있다 */
async function movedTo(folders: readonly string[], path: string, shell: ShellKind): Promise<readonly string[]> {
  const targets = unique(folders.map((folder) => pathIn(folder, path, shell)))
  const isThere = await Promise.all(targets.map(isFolder))
  const moved = targets.filter((_target, index) => isThere[index])
  return moved.length > 0 ? moved : folders
}

export class ScriptGuard {
  private readonly baselines = new Map<string, ScriptBaseline>()
  private readonly captures = new Map<string, Promise<void>>()
  private readonly saves = new Map<string, Promise<void>>()
  /** 대화창의 셸은 앞 명령에서 옮긴 폴더에 남아 있을 수 있다 */
  private readonly visited = new Map<string, readonly string[]>()

  constructor(private readonly options: { dir: string }) {}

  /** 대화를 켜기 직전에 부른다. 이어 가는 대화면 전의 기준을 그대로 쓴다. */
  async begin(runId: string, projectPath: string): Promise<void> {
    if (!RUN_ID.test(runId) || (await this.load(runId))) return
    this.baselines.set(runId, await newBaseline(projectPath))
    await this.save(runId)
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
    const { packages, files } = await captureProject(baseline)
    this.change(runId, (current) => ({ ...current, packages: { ...packages, ...current.packages }, files, isCaptured: true }))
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
    let folders: readonly string[] = folder ? [folder] : this.foldersOf(runId, projectPath)
    for (const step of stepsOf(command)) {
      if (step.kind === 'move') folders = await movedTo(folders, step.path, shell)
      else found.push(...(step.kind === 'file' ? await this.checkFile(look, step.path, folders, shell) : await this.checkScript(look, step, folders)))
    }
    if (!folder) this.remember(runId, projectPath, folders)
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
    let folders = this.foldersOf(runId, projectPath)
    for (const step of stepsOf(command)) if (step.kind === 'move') folders = await movedTo(folders, step.path, shell)
    this.remember(runId, projectPath, folders)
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
    await this.captures.get(runId)
    this.captures.delete(runId)
    await this.saves.get(runId)
    await rm(this.fileOf(runId), { force: true }).catch(() => {})
  }

  /** 앱을 켤 때: 이제 없는 대화의 기준을 지운다. */
  async prune(liveRunIds: readonly string[]): Promise<void> {
    const names = await readdir(this.options.dir).catch(() => [])
    const runIds = names.flatMap((name) => (name.endsWith('.json') ? [name.slice(0, -'.json'.length)] : []))
    await Promise.all(runIds.filter((runId) => !liveRunIds.includes(runId)).map((runId) => this.forget(runId)))
  }

  private foldersOf(runId: string, projectPath: string): readonly string[] {
    return this.visited.get(runId) ?? [projectPath]
  }

  private remember(runId: string, projectPath: string, folders: readonly string[]): void {
    this.visited.set(runId, unique([projectPath, ...folders, ...this.foldersOf(runId, projectPath)]).slice(0, MAX_FOLDERS))
  }

  /** 시작한 뒤로 손대지 않았거나, 손댔어도 처음 내용과 같은지 */
  private async isSame({ baseline, projectPath }: Look, path: string): Promise<boolean> {
    if (!baseline) return false
    if (((await touchedAt(path)) ?? Infinity) < baseline.startedAt) return true
    const before = baseline.files[keyOf(projectPath, path)]
    return before !== undefined && before === (await fingerprint(path))
  }

  /** 실행하려는 파일. 어느 폴더에도 없으면 묻는다: 실행하기 직전에 생길 수 있다 */
  private async checkFile(look: Look, path: string, folders: readonly string[], shell: ShellKind): Promise<Found[]> {
    const targets = unique(folders.map((folder) => pathIn(folder, path, shell)))
    const found = await Promise.all(targets.map((target) => this.changedFile(look, target)))
    if (found.some((item) => item !== 'missing')) return found.flatMap((item) => (item && item !== 'missing' ? [item] : []))
    const key = `file:${keyOf(look.projectPath, targets[0])}`
    return look.baseline?.allowed.includes(key) ? [] : [{ text: t('아직 없는 스크립트예요: {0}', cleanLine(path, MAX_NAME)), key }]
  }

  private async changedFile(look: Look, path: string): Promise<Found | 'missing' | null> {
    const { baseline, projectPath } = look
    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) return 'missing'
    const key = `file:${keyOf(projectPath, path)}`
    if (baseline?.allowed.includes(key) || (await this.isSame(look, path))) return null
    const relative = win32.relative(projectPath, path)
    const name = cleanLine((win32.isAbsolute(relative) ? path : relative).replaceAll('\\', '/'), MAX_NAME)
    const isNew = !!baseline && info.birthtimeMs >= baseline.startedAt && baseline.files[keyOf(projectPath, path)] === undefined
    return { text: isNew ? t('대화를 시작한 뒤 새로 생긴 스크립트예요: {0}', name) : t('대화를 시작한 뒤 바뀐 스크립트예요: {0}', name), key }
  }

  private async checkScript(look: Look, step: Extract<ScriptStep, { kind: 'script' }>, folders: readonly string[]): Promise<Found[]> {
    const starts = step.isEverywhere ? await packageFolders(look.projectPath) : folders
    const packages = unique((await Promise.all(starts.map((folder) => nearestPackage(folder, look.projectPath)))).filter((path) => path !== null))
    const found = await Promise.all(
      packages.map(async (path) => {
        const inside = await this.checkDefinition(look, path, step.name, isOrdinaryScript(step.name))
        // 부르는 파일 때문에 물었더라도, 이 스크립트를 허용한 것으로 기억한다
        return inside.length > 0 ? [...inside, { text: inside[0].text, key: scriptKey(look, path, step.name) }] : []
      })
    )
    return found.flat()
  }

  /** package.json의 실행 내용(pre·post 포함)이 그때와 같은지, 같으면 그것이 부르는 스크립트와 파일도 */
  private async checkDefinition(look: Look, packagePath: string, name: string, isOrdinary: boolean): Promise<Found[]> {
    const key = scriptKey(look, packagePath, name)
    if (look.seen.has(key) || look.baseline?.allowed.includes(key)) return []
    look.seen.add(key)
    const now = await readScripts(packagePath)
    if (!now) return []
    const folder = win32.dirname(packagePath)
    // npm은 start가 없으면 server.js를 실행한다
    if (name === 'start' && !Object.hasOwn(now, name)) return this.changedFiles(look, folder, ['server.js'])
    const before = (await this.isSame(look, packagePath)) ? now : (look.baseline?.packages[keyOf(look.projectPath, packagePath)] ?? {})
    const found: Found[] = []
    for (const part of [`pre${name}`, name, `post${name}`]) {
      if (!Object.hasOwn(now, part)) continue
      const definition = now[part]
      if (!Object.hasOwn(before, part) || before[part] !== definition) {
        const text = t('대화를 시작한 뒤 package.json의 실행 내용이 바뀌었어요: {0} → {1}', cleanLine(part, MAX_NAME), cleanLine(definition, MAX_DEFINITION))
        found.push({ text, key })
        continue
      }
      for (const inner of scriptsInDefinition(definition)) found.push(...(await this.checkDefinition(look, packagePath, inner, isOrdinary)))
      if (!isOrdinary) found.push(...(await this.changedFiles(look, folder, filesInDefinition(definition))))
    }
    return found
  }

  /** 실행 내용이 부르는 파일들. 없는 파일은 넘어간다 (앞 단계가 만들 수 있다). node는 확장자를 빼도 찾는다 */
  private async changedFiles(look: Look, folder: string, paths: readonly string[]): Promise<Found[]> {
    const targets = paths.flatMap((path) => (win32.extname(path) ? [path] : [path, `${path}.js`, `${path}/index.js`]))
    const found = await Promise.all(targets.map((path) => this.changedFile(look, win32.resolve(folder, path))))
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

/** npm처럼 그 폴더부터 위로 올라가며 찾는다. (프로젝트 폴더까지만) */
async function nearestPackage(folder: string, projectPath: string): Promise<string | null> {
  for (let current = folder; ; current = win32.dirname(current)) {
    const path = win32.join(current, PACKAGE_FILE)
    if ((await stat(path).catch(() => null))?.isFile()) return path
    const relative = win32.relative(projectPath, current)
    if (!relative || relative.startsWith('..') || win32.isAbsolute(relative)) return null
  }
}
