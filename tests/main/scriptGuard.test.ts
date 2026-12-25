// 대화를 시작한 뒤 바뀐 스크립트를 실행할 때만 묻는지: 실제 파일로 확인한다
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { acceptsCommand } from '../../src/main/orchestration/acceptRules'
import { ScriptGuard } from '../../src/main/orchestration/scriptGuard'
import { stepsOf } from '../../src/shared/scriptRuns'
import { CHANGED_SCRIPT_COMMANDS, EVERYDAY_COMMANDS, SAFE_COMMANDS } from './autoAcceptSamples'

const root = mkdtempSync(join(tmpdir(), 'grizz-scripts-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const RUN = 'r-0000abcd'
let count = 0
let project = ''
let dir = ''
let guard: ScriptGuard

const write = (path: string, text: string): void => {
  mkdirSync(dirname(join(project, path)), { recursive: true })
  writeFileSync(join(project, path), text)
}
const pack = (scripts: Record<string, string>, extra: object = {}): string => JSON.stringify({ name: 'shop', scripts, ...extra })
/** 파일 시각은 100나노초, 앱의 시각은 1밀리초 단위라 앞뒤를 확실히 가른다 */
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 15))
const ask = async (command: string, folder?: string): Promise<string | null> =>
  (await guard.check(RUN, { command, shell: 'gitbash', projectPath: project, ...(folder ? { folder } : {}) }))?.reason ?? null

async function begin(): Promise<void> {
  await tick()
  await guard.begin(RUN, project)
  await guard.capture(RUN)
  await tick()
}

beforeEach(() => {
  project = join(root, `p${++count}`)
  dir = join(root, `d${count}`)
  mkdirSync(project)
  guard = new ScriptGuard({ dir })
  write('package.json', pack({ gen: 'node scripts/gen.js', test: 'vitest run', hello: 'echo hi', all: 'npm run gen', build: 'node scripts/build.js' }, { version: '1.0.0' }))
  write('scripts/gen.js', 'one')
  write('scripts/build.js', 'one')
  write('web/package.json', pack({ gen: 'echo web' }))
  write('web/a.py', 'one')
})

describe('스크립트 파일을 직접 실행할 때', () => {
  it('바뀌지 않았으면 묻지 않고, 바뀌었거나 새로 생겼으면 묻는다', async () => {
    await begin()
    expect(await ask('node scripts/gen.js')).toBeNull()
    write('scripts/gen.js', 'two')
    write('scripts/new.ts', 'x')
    expect(await ask('node scripts/gen.js')).toBe('대화를 시작한 뒤 바뀐 스크립트예요: scripts/gen.js')
    expect(await ask('npx tsx scripts/new.ts')).toBe('대화를 시작한 뒤 새로 생긴 스크립트예요: scripts/new.ts')
    expect(await ask('git status && node ./scripts/gen.js | tail -5')).toContain('scripts/gen.js')
    expect(await ask('node scripts/build.js; git status')).toBeNull()
    expect(await ask('node --check scripts/gen.js')).toBeNull()
  })

  it('고쳤다가 처음 내용으로 되돌리면 묻지 않는다 (내용을 비교한다)', async () => {
    await begin()
    write('scripts/gen.js', 'two')
    write('scripts/gen.js', 'one')
    expect(await ask('node scripts/gen.js')).toBeNull()
  })

  it('파일의 시각을 옛날로 돌려놓거나, 다른 파일을 그 이름으로 바꿔 놓아도 알아챈다', async () => {
    write('scripts/other.js', 'other')
    await begin()
    write('scripts/gen.js', 'two')
    utimesSync(join(project, 'scripts/gen.js'), new Date('2020-01-01'), new Date('2020-01-01'))
    expect(await ask('node scripts/gen.js')).toContain('바뀐')
    renameSync(join(project, 'scripts/other.js'), join(project, 'scripts/build.js'))
    expect(await ask('node scripts/build.js')).toContain('바뀐')
  })

  it('아직 없는 파일은 묻는다 (실행하기 직전에 생길 수 있다)', async () => {
    await begin()
    expect(await ask('node dist/later.js')).toBe('아직 없는 스크립트예요: dist/later.js')
  })

  it('어느 폴더에서 도는지 따라간다: 명령 안의 cd, 전에 옮긴 폴더, 정해진 폴더', async () => {
    await begin()
    write('web/a.py', 'two')
    expect(await ask('cd web && python a.py')).toContain('web/a.py')
    // 대화창의 셸은 앞 명령에서 옮긴 폴더에 남아 있을 수 있다
    expect(await ask('python a.py')).toContain('web/a.py')
    expect(await ask('python a.py', join(project, 'web'))).toContain('web/a.py')
    expect(await ask(`node ${project.replaceAll('\\', '/')}/scripts/gen.js`)).toBeNull()
  })
})

it('프로젝트를 다른 이름(링크·짧은 이름)으로 열었어도 같은 파일로 본다', async () => {
  const alias = join(root, `alias${count}`)
  symlinkSync(project, alias, 'junction')
  await tick()
  await guard.begin(RUN, alias)
  await guard.capture(RUN)
  await tick()
  write('scripts/gen.js', 'two')
  const asked = (folder: string | undefined) => guard.check(RUN, { command: 'node scripts/gen.js', shell: 'powershell', projectPath: alias, folder })
  // mterm exec는 링크를 따라간 실제 폴더를 준다
  const concerns = [await asked(project), await asked(alias), await asked(undefined)]
  expect(concerns.map((concern) => concern?.reason)).toEqual(Array(3).fill('대화를 시작한 뒤 바뀐 스크립트예요: scripts/gen.js'))
  await guard.allow(RUN, concerns[0]!.keys)
  expect([await asked(alias), await asked(undefined)]).toEqual([null, null])
})

describe('npm run', () => {
  it('실행 내용(pre·post 포함)이 바뀌었을 때만 묻고, 의존성과 버전은 상관없다', async () => {
    await begin()
    const scripts = { gen: 'node scripts/gen.js', test: 'vitest run', hello: 'echo hi', all: 'npm run gen', build: 'node scripts/build.js' }
    write('package.json', pack(scripts, { version: '2.0.0', dependencies: { a: '1' } }))
    expect([await ask('npm run hello'), await ask('npm test'), await ask('npm run gen')]).toEqual([null, null, null])
    write('package.json', pack({ ...scripts, hello: 'del a.txt', pretest: 'calc', fresh: 'echo new' }))
    expect(await ask('npm run hello')).toBe('대화를 시작한 뒤 package.json의 실행 내용이 바뀌었어요: hello → del a.txt')
    expect(await ask('npm run fresh')).toContain('fresh → echo new')
    expect(await ask('npm test')).toContain('pretest → calc')
    expect(await ask('npm run build')).toBeNull()
  })

  it('부르는 파일이나 다른 스크립트가 바뀌었으면 묻는다. 시험·빌드가 부르는 파일은 묻지 않는다', async () => {
    await begin()
    write('scripts/gen.js', 'two')
    write('scripts/build.js', 'two')
    expect(await ask('npm run gen')).toContain('scripts/gen.js')
    expect(await ask('npm run all')).toContain('scripts/gen.js')
    expect([await ask('npm run build'), await ask('npm test')]).toEqual([null, null])
  })

  it('start가 없으면 npm은 server.js를 실행한다', async () => {
    write('server.js', 'one')
    await begin()
    expect(await ask('npm start')).toBeNull()
    write('server.js', 'two')
    expect(await ask('npm start')).toContain('server.js')
  })

  it('하위 꾸러미의 것도 보고, package.json이 없거나 그 이름이 없으면 묻지 않는다', async () => {
    await begin()
    expect(await ask('cd web; npm run nothing')).toBeNull()
    write('web/package.json', pack({ gen: 'calc' }))
    expect(await ask('npm run gen --workspaces')).toContain('gen → calc')
    rmSync(join(project, 'package.json'))
    expect(await ask('npm test', project)).toBeNull()
  })
})

describe('표본', () => {
  const scripts = {
    test: 'vitest run', 'test:unit': 'vitest run', build: 'node scripts/build.js && vite build', lint: 'oxlint src', typecheck: 'tsc --noEmit',
    dev: 'vite', start: 'electron .', gen: 'node scripts/check.js', 'calls-changed': 'cross-env A=1 node scripts/changed',
    'calls-fresh': 'echo a && npm run fresh', fresh: 'echo one', docs: 'node scripts/changed.js', bundle: 'vite build'
  }

  it('소스와 의존성만 고친 뒤의 평범한 명령 30개는 하나도 묻지 않고, 바뀐 스크립트를 실행하는 것은 모두 묻는다', async () => {
    for (const path of ['src/a.ts', 'src/a.test.ts', 'scripts/check.js', 'scripts/check.py', 'scripts/changed.js']) write(path, 'one')
    for (const tool of ['vitest', 'tsc', 'eslint', 'prettier', 'tsx']) for (const end of ['', '.cmd']) write(`node_modules/.bin/${tool}${end}`, '')
    write('package.json', pack(scripts))
    await begin()
    for (const path of ['src/a.ts', 'src/a.test.ts', 'scripts/build.js', 'scripts/changed.js', 'scripts/new.ts']) write(path, 'two')
    write('package.json', pack({ ...scripts, fresh: 'del a.txt', postbundle: 'calc' }, { dependencies: { left: '1' } }))

    expect(EVERYDAY_COMMANDS).toHaveLength(30)
    expect(EVERYDAY_COMMANDS.filter((command) => !acceptsCommand(command, project, 'gitbash'))).toEqual([])
    const asked: string[] = []
    for (const command of EVERYDAY_COMMANDS) if (await ask(command, project)) asked.push(command)
    expect(asked).toEqual([])

    // 규칙(모양)만으로는 묻지 않던 것들이어야 이 시험에 뜻이 있다
    expect(CHANGED_SCRIPT_COMMANDS.filter((command) => !acceptsCommand(command, project, 'gitbash'))).toEqual([])
    const missed: string[] = []
    for (const command of CHANGED_SCRIPT_COMMANDS) if (!(await ask(command))) missed.push(command)
    expect(missed).toEqual([])
  })

  it('묻지 않던 표본은, 실행하는 파일이 그대로면 모두 그대로 묻지 않는다', async () => {
    write('package.json', pack(scripts))
    for (const command of SAFE_COMMANDS) for (const step of stepsOf(command)) if (step.kind === 'file') write(step.path, 'one')
    await begin()
    const asked: string[] = []
    for (const command of SAFE_COMMANDS) if (await ask(command, project)) asked.push(command)
    expect(asked).toEqual([])
  })
})

describe('이 대화 동안 허용과 저장', () => {
  it('허용한 스크립트는 다시 고쳐도 묻지 않고, 다른 스크립트는 묻는다. 앱을 다시 켜도 이어진다', async () => {
    await begin()
    write('scripts/gen.js', 'two')
    const concern = await guard.check(RUN, { command: 'node scripts/gen.js', shell: 'gitbash', projectPath: project })
    await guard.allow(RUN, concern!.keys)
    write('scripts/gen.js', 'three')
    write('scripts/build.js', 'two')
    expect([await ask('node scripts/gen.js'), await ask('npm run gen')]).toEqual([null, null])
    expect(await ask('node scripts/build.js')).toContain('build.js')

    guard = new ScriptGuard({ dir })
    await guard.begin(RUN, project)
    expect(await ask('node scripts/gen.js')).toBeNull()
    expect(await ask('node scripts/build.js')).toContain('build.js')
    write('scripts/build.js', 'one')
    expect(await ask('node scripts/build.js')).toBeNull()
  })

  it('새 대화는 지금을 기준으로 새로 시작하고, 끝난 대화의 기록은 지운다', async () => {
    await begin()
    write('scripts/gen.js', 'two')
    await tick()
    await guard.begin('r-0000ffff', project)
    expect(await guard.check('r-0000ffff', { command: 'node scripts/gen.js', shell: 'gitbash', projectPath: project })).toBeNull()
    expect(existsSync(join(dir, `${RUN}.json`))).toBe(true)
    await guard.forget(RUN)
    expect(existsSync(join(dir, `${RUN}.json`))).toBe(false)
  })

  it('기준이 없거나 저장한 것이 망가졌으면 묻는다. 저장한 것에 파일 내용은 들어가지 않는다', async () => {
    expect(await ask('node scripts/gen.js')).toContain('scripts/gen.js')
    write('scripts/gen.js', 'very-secret-content')
    await begin()
    expect(readFileSync(join(dir, `${RUN}.json`), 'utf8')).not.toContain('very-secret-content')
    writeFileSync(join(dir, `${RUN}.json`), '{broken')
    guard = new ScriptGuard({ dir })
    await tick()
    await guard.begin(RUN, project)
    expect(await ask('node scripts/gen.js')).toBeNull()
  })
})
