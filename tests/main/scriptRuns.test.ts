// 명령 한 줄에서 "프로젝트의 어떤 스크립트를 실행하는지" 뽑는다
import { describe, expect, it } from 'vitest'
import { filesInDefinition, isOrdinaryScript, scriptsInDefinition, stepsOf } from '../../src/shared/scriptRuns'

const file = (path: string) => ({ kind: 'file', path })
const script = (name: string, isEverywhere = false) => ({ kind: 'script', name, isEverywhere })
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
    ['npm run -s gen -- --fix', [script('gen')]],
    ['npm.cmd run gen --workspaces', [script('gen', true)]],
    ['npm test', [script('test')]],
    ['npm t', [script('test')]],
    ['npm start', [script('start')]],
    ['yarn build', [script('build')]],
    ['pnpm run test:unit', [script('test:unit')]]
  ])('%s', (command, steps) => expect(stepsOf(command)).toEqual(steps))

  it.each(['node --check a.js', 'node --version', 'python -m pytest tests', 'npm ls', 'npm --version', 'npx vitest run a.test.ts', 'npx tsc -p .', 'cat a.js', 'git add a.js', 'echo node a.js', 'grep -n "node a.js" b.md', 'cargo run', 'make build', 'cat a.js | grep node'])(
    '실행하는 스크립트가 없다: %s',
    (command) => expect(stepsOf(command)).toEqual([])
  )
})

describe('package.json에 적힌 실행 내용', () => {
  it('직접 부르는 파일과 다른 스크립트를 찾는다', () => {
    expect(filesInDefinition('cross-env A=1 node --no-warnings "scripts/gen.js" && tsx tools/b.ts')).toEqual(['scripts/gen.js', 'tools/b.ts'])
    expect(filesInDefinition('node scripts/gen')).toEqual(['scripts/gen'])
    expect(filesInDefinition('vite build && node -e "a.js"')).toEqual([])
    expect(filesInDefinition('python -m pytest')).toEqual([])
    expect(scriptsInDefinition('npm run gen && yarn run -s lint && npm test')).toEqual(['gen', 'lint', 'test'])
    expect(scriptsInDefinition('vite build')).toEqual([])
  })

  it('시험·빌드·검사는 이름의 첫 마디로 안다', () => {
    expect(['test', 'tests', 'test:unit', 'build', 'build-web', 'lint', 'typecheck'].every(isOrdinaryScript)).toBe(true)
    expect(['gen', 'start', 'dev', 'testing', 'builder', 'gen:test'].some(isOrdinaryScript)).toBe(false)
  })
})
