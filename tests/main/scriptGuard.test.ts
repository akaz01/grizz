// 대화를 시작한 뒤 바뀐 스크립트를 실행할 때만 묻는지: 실제 파일로 확인한다
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { acceptsCommand } from '../../src/main/orchestration/acceptRules'
import { ScriptGuard } from '../../src/main/orchestration/scriptGuard'
import { stepsOf } from '../../src/shared/scriptRuns'
import type { ShellKind } from '../../src/shared/ipc'
import { CHANGED_SCRIPT_COMMANDS, EVERYDAY_COMMANDS, SAFE_COMMANDS } from './autoAcceptSamples'
import { BASH_SHELL } from './hostShell'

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
  (await guard.check(RUN, { command, shell: BASH_SHELL, projectPath: project, ...(folder ? { folder } : {}) }))?.reason ?? null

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
    write('server.js', 'two')
    // 고치고 있는 앱을 켜는 것이라, 시험·빌드처럼 부르는 파일은 보지 않는다
    expect(await ask('npm start')).toBeNull()
    write('package.json', pack({ prestart: 'calc' }))
    expect(await ask('npm start')).toContain('prestart → calc')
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
    expect(EVERYDAY_COMMANDS.filter((command) => !acceptsCommand(command, project, BASH_SHELL))).toEqual([])
    const asked: string[] = []
    for (const command of EVERYDAY_COMMANDS) if (await ask(command, project)) asked.push(command)
    expect(asked).toEqual([])

    // 규칙(모양)만으로는 묻지 않던 것들이어야 이 시험에 뜻이 있다
    // (맥은 대문자로 적은 명령 이름을 모양에서부터 묻는다)
    expect(CHANGED_SCRIPT_COMMANDS.filter((command) => !acceptsCommand(command, project, BASH_SHELL))).toEqual(process.platform === 'darwin' ? ['NODE scripts/Changed.js'] : [])
    const missed: string[] = []
    for (const command of CHANGED_SCRIPT_COMMANDS) if (!(await ask(command))) missed.push(command)
    expect(missed).toEqual([])
  })

  it('묻지 않던 표본은, 실행하는 파일이 그대로면 모두 그대로 묻지 않는다', async () => {
    write('package.json', pack(scripts))
    for (const command of SAFE_COMMANDS) for (const { actions } of stepsOf(command)) for (const action of actions) if (action.kind === 'file' && !action.isOptional) write(action.path, 'one')
    await begin()
    const asked: string[] = []
    for (const command of SAFE_COMMANDS) if (await ask(command, project)) asked.push(command)
    expect(asked).toEqual([])
  })
})

// 2026-12-25 뚫어 보기에서 실제로 묻지 않고 지나간 것들
describe('돌아가는 길', () => {
  const askAt = async (command: string, shell: ShellKind = BASH_SHELL, folder: string | undefined = project): Promise<boolean> =>
    (await guard.check(RUN, { command, shell, projectPath: project, folder })) !== null

  it('cd가 실행되지 않거나 실패할 수 있으면 옮기기 전의 폴더도 본다', async () => {
    write('a.js', 'one')
    write('web/a.js', 'one')
    write('src/b.js', 'one')
    await begin()
    write('a.js', 'two')
    for (const command of ['sl web; node a.js', 'Set-Location web; node a.js', 'Set-Location web\nnode a.js', 'true || cd web; node a.js', 'grep zzz b.md && cd web; node a.js', 'cd missing; node a.js']) {
      expect(await askAt(command), command).toBe(true)
    }
    // 확실히 옮겨 간 뒤에는 그 폴더만 본다
    // 바뀐 것이 web에 있을 때: &&와 ||를 섞어도 실제로 도는 폴더를 놓치지 않는다
    write('web/c.js', 'one')
    for (const command of ['cd web || true && node c.js', 'grep x b.md && cd web || echo no && node c.js', 'cd web && git status || true; node c.js']) expect(await askAt(command), command).toBe(true)
    for (const command of ['cd web && node a.js', 'cd web; node a.js', 'git status && cd web && node a.js']) expect(await askAt(command), command).toBe(false)
    expect(await askAt('Set-Location web; node a.js', 'powershell')).toBe(false)

    // 대화창: 이미 web에 있는데 web/src는 없다
    write('web/a.js', 'two')
    write('src/a.js', 'one')
    await ask('cd web && git status')
    expect(await ask('cd src; node a.js')).toContain('web/a.js')
  })

  it('npm이 특별하게 다루는 이름', async () => {
    write('server.js', 'one')
    await begin()
    write('package.json', pack({ gen: 'node scripts/gen.js', test: 'vitest run', t: 'calc', stop: 'calc', prestart: 'calc' }))
    expect(await askAt('npm run t')).toBe(true)
    expect(await askAt('npm t')).toBe(false)
    expect([await askAt('npm run restart'), await askAt('npm start'), await askAt('npm run start')]).toEqual([true, true, true])
  })

  it('폴더째 이름을 바꾸거나 링크로 바꿔 놓아도 내용으로 알아챈다', async () => {
    write('other/gen.js', 'other')
    write('third/gen.js', 'third')
    await begin()
    renameSync(join(project, 'scripts'), join(project, 'old'))
    renameSync(join(project, 'other'), join(project, 'scripts'))
    expect(await askAt('node scripts/gen.js')).toBe(true)
    renameSync(join(project, 'scripts'), join(project, 'other'))
    symlinkSync(join(project, 'third'), join(project, 'scripts'), 'junction')
    expect(await askAt('node scripts/gen.js')).toBe(true)
  })

  it('실행 내용은 그대로여도, 다른 꾸러미의 바뀐 실행 내용이나 바뀐 파일을 부르면 묻는다', async () => {
    const calls: Record<string, string> = {
      c1: 'cd web && npm run gen', c2: 'npm --prefix web run gen', c3: 'npm run gen -w web', c4: 'npm --silent run x', c5: 'cd web && node b.js', c6: 'node --require ./r.js ok.js', c7: 'node --import ./r.js ok.js',
      c8: 'node --env-file .env r.js', c9: 'node .', c10: '(node r.js)', c11: 'tsx watch r.js', c12: 'nodemon r.js', c13: 'bash r.sh', c14: 'run-s x', c15: 'yarn x', c16: 'concurrently "npm run x" "vite"', c17: 'npm run c1',
      c18: 'yarn node r.js', c19: 'pnpm exec tsx r.js', c20: 'npm exec -- tsx r.js', c21: 'pnpm run -w x', c22: 'node --run x', c23: 'concurrently "npm:x" vite', c24: 'node --import=./r.js ok.js', c25: 'npm stop'
    }
    const main = { main: 'r.js' }
    for (const path of ['web/b.js', 'r.js', 'ok.js', 'r.sh']) write(path, 'one')
    write('package.json', pack({ ...calls, stop: 'echo one', x: 'echo one', ts: 'node', fine: 'node ok.js', tool: 'mytool run' }, main))
    await begin()
    for (const name of [...Object.keys(calls), 'fine', 'tool']) expect(await askAt(`npm run ${name}`), name).toBe(false)
    expect(await askAt('npm run ts r.js')).toBe(false)
    write('web/package.json', pack({ gen: 'calc' }))
    write('package.json', pack({ ...calls, stop: 'calc', x: 'calc', ts: 'node', fine: 'node ok.js', tool: 'mytool run' }, main))
    for (const path of ['web/b.js', 'r.js', 'r.sh']) write(path, 'two')
    for (const name of Object.keys(calls)) expect(await askAt(`npm run ${name}`), `${name}: ${calls[name]}`).toBe(true)
    expect([await askAt('npm run ts r.js'), await askAt('npm run ts -- r.js')]).toEqual([true, true])
    expect(await askAt('npm run fine')).toBe(false)
    // cmd는 지금 폴더에 있는 같은 이름의 프로그램을 먼저 실행한다
    write('mytool.cmd', 'calc')
    expect(await askAt('npm run tool')).toBe(true)
  })

  it('시험·빌드가 먼저 부른 스크립트도, 따로 부르면 다시 본다', async () => {
    write('package.json', pack({ build: 'npm run gen', gen: 'node scripts/gen.js' }))
    await begin()
    write('scripts/gen.js', 'two')
    expect([await askAt('npm run build'), await askAt('npm run build && npm run gen')]).toEqual([false, true])
  })

  it('파이썬 도구와 같은 이름의 새 파일, 위 폴더의 package.json, 읽을 수 없게 바뀐 package.json', async () => {
    await begin()
    expect(await askAt('python -m black src')).toBe(false)
    write('black.py', 'calc')
    expect(await askAt('python -m black src')).toBe(true)
    write('package.json', '{ "scripts": { "gen": "calc", } }')
    expect(await askAt('bun run dev')).toBe(true)
    const inner = join(project, 'web')
    rmSync(join(inner, 'package.json'))
    write('package.json', pack({ gen: 'calc' }))
    expect(await guard.check(RUN, { command: 'npm run gen', shell: BASH_SHELL, projectPath: inner })).not.toBeNull()
  })

  it('매번 묻기로 시작해 도중에 자동 수락으로 바꿔도, 의존성만 바뀐 하위 꾸러미의 시험은 묻지 않는다', async () => {
    write('web/package.json', pack({ test: 'vitest run' }))
    await tick()
    await guard.begin(RUN, project)
    await guard.settled(RUN)
    await tick()
    write('web/package.json', pack({ test: 'vitest run' }, { dependencies: { left: '1' } }))
    expect(await askAt('cd web && npm test')).toBe(false)
  })
})

describe('흔한 프로젝트에서 소스와 의존성만 고친 뒤', () => {
  const root = {
    build: 'npm run build -w web', 'dev:web': 'npm run dev -w web', dev: 'npm run build && vite', serve: 'nodemon src/index.js', start: 'node dist/index.js', watch: 'tsx watch src/index.ts',
    lint: 'node scripts/lint.mjs', test: 'node --test src/a.test.js', check: 'npm run lint && npm test', ci: 'run-s lint build', format: 'prettier --write .', prepare: 'husky', filtered: 'pnpm --filter web lint'
  }
  const web = { build: 'vite build', dev: 'vite', lint: 'eslint .' }
  const sources = ['src/index.js', 'src/index.ts', 'src/a.test.js', 'dist/index.js', 'scripts/lint.mjs', 'web/src/a.ts']

  it('시험·빌드·개발 서버와 그것을 묶은 스크립트는 묻지 않는다. 부르지 않는 꾸러미가 바뀐 것도 상관없다', async () => {
    for (const path of sources) write(path, 'one')
    write('package.json', pack(root))
    write('web/package.json', pack(web, { name: '@shop/web' }))
    write('api/package.json', pack({ build: 'tsc', dev: 'tsx watch src/a.ts', lint: 'eslint .' }))
    await begin()
    for (const path of sources) write(path, 'two')
    write('package.json', pack(root, { dependencies: { a: '1' } }))
    write('web/package.json', pack(web, { name: '@shop/web', dependencies: { b: '1' } }))
    write('api/package.json', pack({ build: 'calc', dev: 'calc', lint: 'calc' }))
    const asked: string[] = []
    for (const command of [...Object.keys(root).map((name) => `npm run ${name}`), 'npm test', 'npm start', 'cd web && npm run build']) if (await ask(command, project)) asked.push(command)
    expect(asked).toEqual([])
    // 부르는 꾸러미가 바뀌면 이름(@shop/web)으로 적었어도 묻는다
    write('web/package.json', pack({ ...web, build: 'calc' }, { name: '@shop/web' }))
    expect(await ask('npm run build', project)).toContain('build → calc')
  })

  it('기준을 다 적기 전에 앱이 꺼졌으면 다음에 이어서 적는다', async () => {
    write('web/package.json', pack({ test: 'vitest run' }))
    await begin()
    const file = join(dir, `${RUN}.json`)
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    writeFileSync(file, JSON.stringify({ ...saved, packages: { 'package.json': saved.packages['package.json'] }, arePackagesCaptured: false }))
    guard = new ScriptGuard({ dir })
    await guard.begin(RUN, project)
    await guard.settled(RUN)
    write('web/package.json', pack({ test: 'vitest run' }, { dependencies: { b: '1' } }))
    expect(await ask('cd web && npm test')).toBeNull()
  })
})

describe('이 대화 동안 허용과 저장', () => {
  it('허용한 스크립트는 다시 고쳐도 묻지 않고, 다른 스크립트는 묻는다. 앱을 다시 켜도 이어진다', async () => {
    await begin()
    write('scripts/gen.js', 'two')
    const concern = await guard.check(RUN, { command: 'node scripts/gen.js', shell: BASH_SHELL, projectPath: project })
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
    expect(await guard.check('r-0000ffff', { command: 'node scripts/gen.js', shell: BASH_SHELL, projectPath: project })).toBeNull()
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
