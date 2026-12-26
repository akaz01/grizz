// Codex 지휘자 hook의 판정: 프로젝트 폴더는 Grizz가 준 값만 믿고, 셸은 mterm·읽기 명령만, 패치는 프로젝트 안 허용된 곳만,
// 모르는 도구·깨진 입력은 막는다. (apply_patch 입력 모양은 Codex 0.172 실측: tool_input.command 에 패치 원문)
import { describe, expect, it } from 'vitest'
import { codexHookVerdict, DENY_REASON, hookOutputText, patchTargets, type HookContext } from '../../src/main/orchestration/codexHookRules'

const BS = String.fromCharCode(0x5c)
const ROOT = ['C:', 'proj'].join(BS)
const at = (...parts: string[]): string => parts.join(BS)
const CONTEXT: HookContext = { root: ROOT }
const call = (tool: string, input: unknown, cwd: unknown = ROOT): string => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, cwd })
const bash = (command: unknown, cwd: unknown = ROOT): string => call('Bash', { command }, cwd)
const patch = (...headers: string[]): string => ['*** Begin Patch', ...headers.flatMap((header) => [header, '+x']), '*** End Patch'].join('\n')
const applyPatch = (text: string, cwd: unknown = ROOT): string => call('apply_patch', { command: text }, cwd)
const decide = (raw: string, context: HookContext = CONTEXT): string => codexHookVerdict(raw, context)?.decision ?? 'none'

describe('셸 명령 (Bash)', () => {
  it('엄격한 모양의 mterm 명령 하나와 읽기 명령은 통과한다', () => {
    for (const command of ['mterm status', 'mterm exec --cmd-file .multiterm/runs/r-1/c1.cmd.txt', 'Get-Content README.md', 'rg -n login src']) {
      expect(decide(bash(command))).toBe('allow')
    }
  })

  it('그 밖의 셸 명령은 막고 mterm exec로 청하라고 알린다 (따옴표 친 -인자 우회 포함)', () => {
    for (const command of ['Remove-Item x', 'mterm status | iex', 'npm test', 'git status', 'cat ../x', "rg '--pre' evil.bat x README.md", "rg '-uuu' secret"]) {
      expect(codexHookVerdict(bash(command), CONTEXT)).toEqual({ decision: 'deny', reason: DENY_REASON })
    }
    expect(DENY_REASON).toContain('mterm exec --cmd-file')
  })

  it('프로젝트 폴더는 hook 입력의 cwd가 아니라 Grizz가 준 값: cwd가 그 밖이면 읽기 명령도 막는다', () => {
    expect(decide(bash('Get-ChildItem .', 'C:/'))).toBe('deny')
    expect(decide(bash('Get-Content README.md', at('C:', 'Users')))).toBe('deny')
    expect(decide(bash('Get-Content a.ts', at(ROOT, 'src')))).toBe('allow')
  })

  it('프로젝트 폴더 값이 없거나 이상하면 읽기 명령은 막고, mterm 명령은 그대로 판정한다 (앱이 토큰으로 다시 확인)', () => {
    for (const root of [undefined, '', 'relative', at('C:', 'a', '..', 'b')]) {
      expect(decide(bash('Get-Content README.md'), { root })).toBe('deny')
      expect(decide(bash('mterm status'), { root })).toBe('allow')
    }
  })

  it('rg 설정 파일 환경 변수가 있으면 rg는 막는다', () => {
    expect(decide(bash('rg foo'), { root: ROOT, hasRipgrepConfig: true })).toBe('deny')
  })
})

describe('파일 고치기 (apply_patch)', () => {
  it('패치 머리 줄에서 대상 파일을 뽑는다. 모르는 머리 줄이 있거나 대상이 없으면 null', () => {
    expect(patchTargets(patch('*** Add File: a.md', '*** Update File: src/b.ts', '*** Delete File: c.txt'))).toEqual(['a.md', 'src/b.ts', 'c.txt'])
    expect(patchTargets(['*** Begin Patch', '*** Update File: a.ts', '*** Move to: b.ts', '@@', '-x', '+y', '*** End of File', '*** End Patch'].join('\n'))).toEqual(['a.ts', 'b.ts'])
    expect(patchTargets('*** Begin Patch\n*** End Patch')).toBeNull()
    expect(patchTargets(patch('*** Add File: a.md', '*** Run Command: x'))).toBeNull()
    expect(patchTargets('just text')).toBeNull()
    expect(patchTargets(patch('*** Add File: a.md', ' *** Add File: b.md'))).toEqual(['a.md', 'b.md'])
    // 고치는 글 속의 별표 줄은 머리 줄이 아니다
    expect(patchTargets(['*** Begin Patch', '*** Update File: a.md', '@@', ' ***', ' *** note', '+x', '*** End Patch'].join('\n'))).toEqual(['a.md'])
  })

  it('프로젝트 안의 보통 파일과 지휘 폴더(.multiterm/runs)는 판정하지 않는다 (Codex 자신의 규칙대로)', () => {
    expect(decide(applyPatch(patch('*** Add File: notes.txt')))).toBe('none')
    expect(decide(applyPatch(patch('*** Add File: .multiterm/runs/r-1/T1.md', '*** Update File: src/a.ts')))).toBe('none')
    expect(decide(applyPatch(patch(`*** Add File: ${at(ROOT, 'docs', 'x.md')}`)))).toBe('none')
    expect(decide(applyPatch(patch('*** Add File: x.md'), at(ROOT, 'src')))).toBe('none')
  })

  it('막는 곳·프로젝트 밖·이상한 경로를 하나라도 고치면 막는다', () => {
    const bad = [
      '*** Add File: .codex/hooks.json',
      '*** Add File: src/.codex/config.toml',
      '*** Add File: .CODEX/config.toml',
      '*** Update File: .git/hooks/pre-commit',
      '*** Add File: sub/.git/config',
      '*** Add File: .multiterm/mailbox/x.req',
      '*** Add File: .multiterm/.gitignore',
      '*** Add File: ../outside.txt',
      `*** Add File: ${at('C:', 'Windows', 'x.txt')}`,
      `*** Add File: ${BS}${BS}srv${BS}x`,
      `*** Add File: ${BS}x.txt`,
      '*** Add File: C:x.txt',
      '*** Add File: a.txt:stream',
      '*** Add File: *.txt',
      `*** Add File: a${String.fromCharCode(0x202e)}txt.md`,
      `*** Add File: a${String.fromCharCode(0x200b)}.md`,
      '*** Add File:  leading-space.md',
      // Windows는 이름 끝의 점을 떼고 연다: 막는 폴더를 다른 이름처럼 쓰는 우회
      '*** Add File: .git./hooks/post-merge',
      '*** Add File: .codex./hooks.json',
      '*** Add File: .multiterm./mailbox/x',
      '*** Add File: sub/.git./config',
      '*** Add File: .git /config',
      '*** Add File: a.md.',
      '*** Add File: nul',
      // Codex는 머리 줄 앞의 공백을 떼고 읽는다
      ' *** Add File: .git/hooks/post-merge',
      '\t*** Update File: ../outside.txt',
      ' *** Add File: .git/hooks/post-merge\r\r',
      ` *** Add File: .git/hooks/post-merge${String.fromCharCode(0x2028)}`,
      `${String.fromCharCode(0x85)}*** Add File: .codex/hooks.json${String.fromCharCode(0x85)}`
    ]
    for (const header of bad) expect(decide(applyPatch(patch('*** Add File: ok.md', header)))).toBe('deny')
    expect(decide(applyPatch(patch('*** Update File: a.ts', '*** Move to: ../a.ts')))).toBe('deny')
  })

  it('AI 지시문, 저절로 도는 명령, 설정, 비밀 파일은 막고 mterm exec로 청하라고 알린다', () => {
    const guarded = [
      ...['.claude/settings.json', 'sub/.claude/a.md', 'CLAUDE.md', 'claude.local.md', 'sub/AGENTS.md', 'AGENTS.override.md', 'GEMINI.md', '.vscode/tasks.json', '.husky/pre-commit', '.githooks/pre-commit'],
      ...['.npmrc', 'web/.npmrc', '.yarnrc.yml', '.mcp.json', '.cursorrules', '.cursor/a', 'lefthook.yml', '.pre-commit-config.yaml', '.agents/hooks.json', '_agents/hooks.json', '.gemini/settings.json'],
      ...['.lefthook.yml', 'lefthook-local.yml', '.github/copilot-instructions.md', '.windsurf/rules/a.md', '.clinerules', '.kiro/a', '.devcontainer/devcontainer.json', '.zed/tasks.json', '.idea/a.xml'],
      ...['.yarn/releases/yarn.cjs', '.huskyrc', '.lintstagedrc', '.pre-commit-config.yml', 'opencode.json', '.ignore'],
      ...['a.code-workspace', '.opencode/a.md', 'bunfig.toml', '.mise.toml', '.pnpmfile.mjs', 'lint-staged.config.js', '.github/instructions/a.instructions.md', '.roo/a', '.continue/a', '.junie/a.md', 'QWEN.md', '.claude-plugin/plugin.json'],
      ...['.env', '.env.local', 'certs/a.pem', 'node_modules/a/index.js']
    ]
    for (const file of guarded) {
      for (const header of [`*** Add File: ${file}`, `*** Update File: ${file.toUpperCase()}`, `*** Delete File: ${file}`]) {
        const verdict = codexHookVerdict(applyPatch(patch('*** Add File: ok.md', header)), CONTEXT)
        expect(verdict?.decision, header).toBe('deny')
        expect(verdict?.reason).toContain('mterm exec --cmd-file')
      }
      expect(decide(applyPatch(patch('*** Update File: a.ts', `*** Move to: ${file}`)))).toBe('deny')
    }
    for (const file of ['src/claude.ts', 'docs/agents.html', 'README.md', '.gitignore', '.github/workflows/ci.yml', 'package.json']) expect(decide(applyPatch(patch(`*** Update File: ${file}`))), file).toBe('none')
  })

  it('끊어진 링크 너머로 고치면 막는다 (밖에 파일이 생긴다)', () => {
    const realPath = (path: string): string | null => (path.toLowerCase() === ROOT.toLowerCase() ? path : null)
    const isBrokenLink = (path: string): boolean => path.toLowerCase() === at(ROOT, 'broken').toLowerCase()
    expect(decide(applyPatch(patch('*** Add File: broken/a.md')), { root: ROOT, realPath, isBrokenLink })).toBe('deny')
    expect(decide(applyPatch(patch('*** Add File: new/a.md')), { root: ROOT, realPath, isBrokenLink })).toBe('none')
  })

  it('공백이 아주 긴 줄이 있어도 곧바로 판정한다', () => {
    const startedAt = performance.now()
    expect(decide(applyPatch(patch('*** Add File: a.md') + `\n+${' '.repeat(900_000)}x`))).toBe('none')
    expect(performance.now() - startedAt).toBeLessThan(1_000)
  }, 5_000)

  it('명령 폴더가 프로젝트 밖이거나, 프로젝트 폴더 값이 없거나, 링크를 따라가면 밖이면 막는다', () => {
    expect(decide(applyPatch(patch('*** Add File: notes.txt'), 'C:/'))).toBe('deny')
    expect(decide(applyPatch(patch('*** Add File: notes.txt')), { root: undefined })).toBe('deny')
    const link = at(ROOT, 'link')
    const realPath = (path: string): string | null => {
      if (path.toLowerCase().startsWith(link.toLowerCase())) return `C:${BS}Windows${path.slice(link.length)}`
      return path.toLowerCase().startsWith(ROOT.toLowerCase()) && !path.endsWith('.md') ? path : null
    }
    expect(decide(applyPatch(patch('*** Add File: link/new.md')), { root: ROOT, realPath })).toBe('deny')
    expect(decide(applyPatch(patch('*** Add File: src/new.md')), { root: ROOT, realPath })).toBe('none')
  })

  it('패치 원문이 글이 아니거나 모양을 모르면 막는다', () => {
    expect(decide(call('apply_patch', { command: ['apply_patch', patch('*** Add File: a.md')] }))).toBe('deny')
    expect(decide(call('apply_patch', { input: patch('*** Add File: a.md') }))).toBe('deny')
    expect(decide(call('apply_patch', 'x'))).toBe('deny')
  })
})

describe('그 밖', () => {
  it('모르는 도구는 막는다', () => {
    for (const tool of ['web_search', 'bash', 'Edit', 'Write', 'mcp__x__y', 'write_stdin']) {
      expect(codexHookVerdict(call(tool, { command: 'x' }), CONTEXT)).toEqual({
        decision: 'deny',
        reason: 'Grizz does not allow this tool for the Codex orchestrator.'
      })
    }
  })

  it('깨진 입력·이상한 모양은 막는다', () => {
    for (const raw of ['', 'not json {', '[]', '"Bash"', JSON.stringify({ tool_input: { command: 'pwd' } }), bash(['powershell', 'pwd']), bash(undefined)]) {
      expect(decide(raw)).toBe('deny')
    }
    expect(decide(JSON.stringify({ tool_name: 'Bash', tool_input: 'pwd', cwd: ROOT }))).toBe('deny')
  })

  it('판정은 Codex가 읽는 PreToolUse 출력 한 줄, 판정이 없으면 빈 글', () => {
    const text = hookOutputText({ decision: 'deny', reason: 'r' })
    expect(JSON.parse(text)).toEqual({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'r' } })
    expect(hookOutputText(null)).toBe('')
    // Codex 0.172는 allow를 지원하지 않아 "Hook failed"로 표시하므로, 통과는 아무것도 내지 않는다 (실측)
    expect(hookOutputText({ decision: 'allow', reason: 'r' })).toBe('')
  })
})
