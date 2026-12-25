// 명령 한 줄에서 "프로젝트의 어떤 스크립트를 실행하는지" 뽑는다
import { describe, expect, it } from 'vitest'
import { definitionActions, isOrdinaryScript, stepsOf } from '../../src/shared/scriptRuns'

const file = (path: string) => ({ kind: 'file', path })
const script = (name: string, isEverywhere = false, extra: string[] = []) => ({ kind: 'script', name, isEverywhere, extra })
const actionsIn = (command: string, shell?: 'gitbash' | 'powershell') => stepsOf(command, shell).flatMap(({ actions }) => actions)
const move = (path: string) => ({ kind: 'move', path })

describe('stepsOf', () => {
  it.each([
    ['node scripts/gen.js', [file('scripts/gen.js')]],
    ['node.exe ./scripts/gen.mjs --out=docs a.json', [file('./scripts/gen.mjs')]],
    ['python tools/a.py', [file('tools/a.py')]],
    ['py tools/a.py 2>&1 | tail -5', [file('tools/a.py')]],
    ['npx tsx scripts/a.ts', [file('scripts/a.ts')]],
    ['npx.cmd ts-node scripts/a.ts', [file('scripts/a.ts')]],
    ['pnpm exec tsx scripts/a.ts', [file('scripts/a.ts')]],
    ['git status && NODE a.js; echo "b; node c.js"', [file('a.js')]],
    ['cd web && node a.js\nnode b.js', [move('web'), file('a.js'), file('b.js')]],
    ['cd "my web"; npm run gen', [move('my web'), script('gen')]],
    ['npm run -s gen -- --fix', [script('gen', false, ['--fix'])]],
    ['npm.cmd run gen --workspaces', [script('gen', true)]],
    ['npm test', [script('test')]],
    ['npm t', [script('test')]],
    ['npm start', [script('start')]],
    ['yarn build', [script('build')]],
    ['pnpm run test:unit', [script('test:unit')]]
  ])('%s', (command, steps) => expect(actionsIn(command)).toEqual(steps))

  it.each(['node --check a.js', 'node --version', 'python -m pytest tests', 'npm ls', 'npm --version', 'npx vitest run a.test.ts', 'npx tsc -p .', 'cat a.js', 'git add a.js', 'echo node a.js', 'grep -n "node a.js" b.md', 'cargo run', 'make build', 'cat a.js | grep node'])(
    '실행하는 스크립트가 없다: %s',
    (command) => expect(actionsIn(command).filter((action) => action.kind !== 'file' || !action.isOptional)).toEqual([])
  )
})

it('이은 방식과, 그 셸에 있는 옮기기만 알아본다', () => {
  expect(stepsOf('cd a && node b.js || true; npm test 2>&1 | tail').map(({ next }) => next)).toEqual(['&&', '||', ';', '|', ';'])
  expect(actionsIn('sl web; Set-Location web')).toEqual([])
  expect(actionsIn('sl web; Set-Location -Path web', 'powershell')).toEqual([move('web'), move('web')])
  expect(actionsIn('npm run t')).toEqual([script('t')])
})

describe('package.json에 적힌 실행 내용', () => {
  const names = (definition: string): string[] =>
    definitionActions(definition).flatMap((action) => (action.kind === 'script' ? [`run ${action.name}`] : action.kind === 'move' ? [`cd ${action.path}`] : /\.(com|exe|bat|cmd)$/.test(action.path) ? [] : [action.path]))

  it.each([
    ['cross-env A=1 node --no-warnings "scripts/gen.js" && tsx tools/b.ts', ['scripts/gen.js', 'tools/b.ts']],
    ['node scripts/gen', ['scripts/gen']],
    ['vite build && node -e "a.js"', []],
    ['npm run gen && yarn run -s lint && npm test', ['run gen', 'run lint', 'run test']],
    ['cd web && npm --silent run gen', ['cd web', 'run gen']],
    ['node --env-file .env --import ./r.mjs a.js', ['./r.mjs', 'a.js']],
    ['tsx watch --tsconfig t.json a.ts', ['a.ts']],
    ['concurrently "npm run a" "node b.js"', ['run a', 'b.js']],
    ['run-p a b', ['run a', 'run b']],
    ['yarn workspace web gen', ['run gen']],
    ['bun scripts/a.ts', ['scripts/a.ts']],
    ['vite build', []]
  ])('%s', (definition, found) => expect(names(definition)).toEqual(found))

  it('cmd가 지금 폴더에서 먼저 찾는 같은 이름의 프로그램도 본다', () => {
    expect(definitionActions('vite build').map((action) => action.kind === 'file' && action.path)).toEqual(['vite.com', 'vite.exe', 'vite.bat', 'vite.cmd'])
  })

  it('시험·빌드·검사와 앱 켜기는 이름의 첫 마디로 안다', () => {
    expect(['test', 'tests', 'test:unit', 'build', 'build-web', 'lint', 'typecheck', 'dev', 'dev:web', 'start', 'serve', 'watch'].every(isOrdinaryScript)).toBe(true)
    expect(['gen', 'deploy', 'devtools', 'testing', 'builder', 'gen:test', 'starter'].some(isOrdinaryScript)).toBe(false)
  })
})
