// 맥: 글자로는 안전해 보이지만 디스크에서 다른 것을 가리키는 명령과 파일 (2026-12-26 보안 검토에서 실제로 지나간 것들)
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { acceptsCommand, acceptsPrompt, acceptsTool } from '../../src/main/orchestration/acceptRules'
import { codexHookVerdict } from '../../src/main/orchestration/codexHookRules'
import { isMacReadOnlyCommand } from '../../src/main/orchestration/macReadOnly'
import { ScriptGuard } from '../../src/main/orchestration/scriptGuard'
import { realPathOf } from '../../src/main/hostPath'
import { isPlainCommand } from '../../src/shared/autoAccept'
import { zshCommands } from '../../src/shared/zshCommand'

const isMac = process.platform === 'darwin'

describe('zsh에서만 위험한 모양', () => {
  it.each(['grep -rO env API', 'grep -rn -O env API', 'grep -Rn API src', 'grep -rn "a|b" src | grep -S x', 'rg -L API src', 'CD sub && node evil.js', 'ls -L src', 'ls -RL .', 'ls -lH src', 'git -c core.fsmonitor status', 'npm test && CD sub', 'node a.js\r', 'node a.js\r\ntrue'])('묻는다: %j', (command) => {
    expect(isPlainCommand(command, '/Users/me/shop', 'zsh')).toBe(false)
  })

  it.each(['grep -rnE "a|-O b" src', 'grep -rn -A3 -B2 total src', 'rg -n API src', 'git diff -U2 src', 'ls -R src', 'ls -laR src', 'git -C src status', 'npm test 2>&1 | tail -5'])('묻지 않는다: %s', (command) => {
    expect(isPlainCommand(command, '/Users/me/shop', 'zsh')).toBe(true)
  })

  it('경로에 셸이 바꾸는 글자가 있으면 프로젝트 경로로 보지 않는다', () => {
    expect(isPlainCommand('cat "/Users/me/a$b/x.ts"', '/Users/me/a$b', 'zsh')).toBe(false)
  })

  it('이음 글자를 셸처럼 읽는다', () => {
    const found = zshCommands('cd a &&\nls *.ts 2>&1 | head; pwd').map(({ words, isPiped, isConditional }) => [words.map(({ text }) => text).join(' '), isPiped, isConditional])
    expect(found).toEqual([
      ['cd a', false, false],
      ['ls *.ts 2>&1', true, true],
      ['head', true, false],
      ['pwd', false, false]
    ])
  })
})

describe.runIf(isMac)('디스크에서 가리키는 곳', () => {
  let base = ''
  let project = ''
  const write = (path: string, text = 'x'): void => {
    mkdirSync(dirname(join(project, path)), { recursive: true })
    writeFileSync(join(project, path), text)
  }
  const accepts = (command: string, ...folders: string[]): boolean => acceptsCommand(command, project, 'zsh', folders.length > 0 ? folders : undefined)
  const acceptsWrite = (path: string): boolean => acceptsTool('auto', 'Write', { file_path: join(project, path), content: '' }, project)

  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'grizz-places-')))
    project = join(base, 'project')
    mkdirSync(join(base, 'home'))
    writeFileSync(join(base, 'home', 'secret.md'), 'x')
    for (const path of ['src/a.ts', 'src/b.ts', 'docs/note.md', 'README.md']) write(path)
    symlinkSync(join(base, 'home', 'secret.md'), join(project, 'link.md'))
    symlinkSync(join(base, 'home'), join(project, 'src', 'out'))
    symlinkSync(join(base, 'home', '.zshenv'), join(project, 'notes.md'))
  })
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  it('평범한 명령은 그대로 묻지 않는다', () => {
    const commands = ['cat README.md', 'cat src/*.ts | head -50', 'ls src', 'cd src && ls', 'npm run build && cd src && cat a.ts', 'grep -rn "없는 글/x" src', 'grep -rn --include="*.ts" total src', 'git log --oneline -5', `cd ${'PROJECT'} && npm test`, 'cat src/a.ts 2>/dev/null', 'cat src/new.ts', 'mkdir -p out && cd out && ls', 'wc -l src/**/*.ts', 'cat src/*.ts src/*.tsx', 'grep -rL total src', `grep -rn "${'가'.repeat(300)}" src`]
    expect(commands.map((command) => command.replace('PROJECT', project)).filter((command) => !accepts(command))).toEqual([])
  })

  it('링크를 따라가면 밖인 것은 묻는다', () => {
    for (const command of ['cat link.md', 'cat *.md', 'cat src/out/secret.md', 'cd src/out && cat secret.md', 'cat notes.md', 'cd src && cat ../link.md', `cat "${project}/link.md"`, 'npm test && cd docs; cat link.md', 'cat **/*.md', 'mkdir -p src/out/made', 'cat docs/**/*.md ../project/*.md']) expect(accepts(command), command).toBe(false)
    expect(accepts('cat out/secret.md', join(project, 'src'))).toBe(false)
  })

  it('앞의 명령이 옮겨 갔을 수 있는 모든 폴더에서 안전해야 한다', () => {
    symlinkSync(join(base, 'home', 'secret.md'), join(project, 'src', 'only.md'))
    write('src/deep/c.ts')
    const src = join(project, 'src')
    expect(accepts('cat only.md')).toBe(true)
    expect(accepts('cat only.md', project, src)).toBe(false)
    for (const command of ['cd src && ls', 'cd deep && cat c.ts', 'cat src/*.ts', 'git status']) expect(accepts(command, project, src), command).toBe(true)
    const exec = (cwd: string): boolean => acceptsPrompt('auto', { kind: 'command', projectName: 'p', command: 'cat only.md', cwd, shell: 'zsh', why: '' }, project)
    expect([exec(project), exec(src)]).toEqual([true, false])
  })

  it('합친 한글과 풀어 쓴 한글이 섞여 있어도 놓치지 않는다', () => {
    write('docs/나a.md'.normalize('NFC'))
    expect(accepts('cat docs/나*.md')).toBe(true)
    symlinkSync(join(base, 'home', 'secret.md'), join(project, 'docs', '나b.md'.normalize('NFD')))
    expect(accepts('cat docs/나*.md')).toBe(false)

    const shop = join(base, '내 가게'.normalize('NFD'))
    mkdirSync(join(shop, 'src'), { recursive: true })
    symlinkSync(join(base, 'home'), join(shop, 'src', 'out'))
    const make = (path: string): boolean => acceptsCommand(`mkdir "${shop.normalize('NFC')}/${path}"`, shop, 'zsh')
    expect([make('src/made'), make('src/out/made')]).toEqual([true, false])
  })

  it('npx는 그 폴더에서 npm이 찾을 도구가 설치되어 있을 때만 묻지 않는다', () => {
    write('node_modules/.bin/vitest')
    const src = join(project, 'src')
    expect([accepts('npx vitest run'), accepts('npx vitest run', project, src)]).toEqual([true, true])
    write('src/package.json', '{}')
    expect(accepts('npx vitest run', project, src)).toBe(false)
  })

  it('별표가 옵션이 되는 이름이나 아무것도 아닌 것으로 펼쳐지면 묻는다', () => {
    expect(accepts('git diff src/*.ts')).toBe(true)
    write('b.ts')
    expect(accepts('git diff *.ts')).toBe(true)
    write('--output=b.ts')
    expect(accepts('git diff *.ts')).toBe(false)
    expect(accepts('grep -rn API src/*.vue')).toBe(false)
    expect(accepts('grep -rn API . --include=*.ts')).toBe(false)
  })

  it('없는 폴더로 옮기는 명령은 묻는다 (cdpath 설정이 있으면 다른 곳으로 간다)', () => {
    expect(accepts('cd other && cat a.txt')).toBe(false)
  })

  it('이상한 이름의 파일과, 가리키는 곳이 없는 링크에는 묻지 않고 쓰지 않는다', () => {
    expect(acceptsWrite('sub/HEAD')).toBe(false)
    expect(['src/c.ts', 'src/Head/index.tsx', 'new/deep/c.ts', 'src/my-file.ts'].filter((path) => !acceptsWrite(path))).toEqual([])
    for (const path of ['-Otouch PWNED;.ts', 'src/--output=b.ts', 'a.js\r', 'notes.md', 'link.md', 'src/out/new.md']) expect(acceptsWrite(path), path).toBe(false)
  })

  it('AI 도구가 홈 폴더나 다른 파일로 바꿔 읽을 수 있는 경로는 묻는다', () => {
    const paths = ['~/.zshenv', '~', '~/x.ts', ' /etc/hosts', '/etc/hosts ', 'src/a.ts\n', '\tsrc/a.ts']
    for (const path of paths) {
      for (const [tool, field] of [['Read', 'file_path'], ['Write', 'file_path'], ['Edit', 'file_path'], ['MultiEdit', 'file_path'], ['NotebookEdit', 'notebook_path'], ['Grep', 'path'], ['Glob', 'path'], ['LS', 'path']]) {
        const fields = { [field]: path, ...(tool === 'Grep' || tool === 'Glob' ? { pattern: 'a' } : {}) }
        expect(acceptsTool('auto', tool, fields, project), `${tool} ${JSON.stringify(path)}`).toBe(false)
      }
    }
    expect(acceptsTool('auto', 'Read', { file_path: 'src/a.ts' }, project)).toBe(true)
  })

  it('만들지 못한 폴더로 옮긴 셈 치지 않는다', () => {
    for (const command of ['mkdir nodir/a; cd nodir/a; cat link.md', 'mkdir nodir/a\ncd nodir/a\ncat *.md']) expect(accepts(command), command).toBe(false)
    expect(accepts('mkdir out; cd out; ls')).toBe(true)
  })

  it('git 저장소처럼 꾸민 보통 폴더에서는 git을 묻는다 (설정에 적힌 명령이 돈다)', () => {
    for (const path of ['sub/HEAD', 'sub/config', 'sub/objects/x', 'sub/refs/x', 'sub/in/a.ts']) write(path)
    for (const command of ['git -C sub status', 'git -C sub/in status', 'cd sub && git status', 'cd sub/in && git log --oneline']) expect(accepts(command), command).toBe(false)
    expect([accepts('git status'), accepts('git -C src status'), accepts('ls sub')]).toEqual([true, true, true])
    symlinkSync(join(project, 'sub', 'in'), join(project, 'jump'))
    for (const path of ['split/HEAD', 'split/commondir']) write(path)
    for (const command of ['git -C jump status', 'cd jump && git status', 'git -C split status']) expect(accepts(command), command).toBe(false)
  })

  it('사용자가 수락한 명령이 옮겨 갔을 수 있는 폴더를 놓치지 않는다', async () => {
    write('src/deep/c.ts')
    for (const command of ['cd "$PWD/src"', 'builtin cd src', 'cd -q src', 'eval "cd src"', 'if cd src; then ls; fi', 'd=src; cd $d', 'cd src; cd deep', `cd src && echo ${'a'.repeat(300)}`, 'eval "cd src>/dev/null"', 'cd sr* && ls']) {
      const guard = new ScriptGuard({ dir: join(base, 'scripts') })
      await guard.follow('r-1', { command, shell: 'zsh', projectPath: project })
      expect(guard.foldersOf('r-1', project), command).toEqual(expect.arrayContaining([project, join(project, 'src')]))
    }
    const guard = new ScriptGuard({ dir: join(base, 'scripts') })
    await guard.follow('r-2', { command: 'rm -r src', shell: 'zsh', projectPath: project })
    expect(guard.foldersOf('r-2', project)).toEqual([project])
  })

  it('Codex의 패치와 읽기도 같다', () => {
    const context = { platform: 'darwin' as const, root: project, realPath: realPathOf, hasRipgrepConfig: false }
    const patch = (paths: readonly string[]): string | undefined =>
      codexHookVerdict(JSON.stringify({ tool_name: 'apply_patch', cwd: project, tool_input: { command: ['*** Begin Patch', ...paths.flatMap((path) => [`*** Add File: ${path}`, '+x']), '*** End Patch'].join('\n') } }), context)?.decision
    expect(patch(['src/new.ts'])).toBeUndefined()
    for (const path of ['notes.md', '~/.zshrc', '~/x.ts', `${'a/'.repeat(41)}x.ts`]) expect(patch([path]), path).toBe('deny')
    expect(patch(Array.from({ length: 201 }, (_, at) => `src/${at}.ts`))).toBe('deny')

    for (const name of ['.env', 'id_rsa']) write(name)
    const read = (name: string): boolean => isMacReadOnlyCommand(`cat ${project}/${name}`, { ...context, cwd: project })
    expect(['src/a.ts', '.env', 'id_rsa', 'link.md', 'notes.md'].map(read)).toEqual([true, false, false, false, false])
  })
})
