// 메인이 정한 경로를 셸 인자 하나로 감싸기: 규칙과, 실제 PowerShell·cmd에서 인자 하나로 그대로 도착하는지
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { quoteShellArg } from '../../src/main/workspace/shellQuote'
import { tabCommand } from '../../src/main/workspace/workspaceModel'
import type { TerminalTab } from '../../src/shared/workspace'

const BS = String.fromCharCode(0x5c)
const LF = String.fromCharCode(10)
const CRLF = String.fromCharCode(13, 10)
const PATH = ['C:', 'Users', '홍 길동', "it's (x86) & co", 'Grizz', 'orchestrator-settings.json'].join(BS)
const boss: TerminalTab = { id: 't1', projectId: 'p1', title: 'Orchestrator', kind: 'claude', role: 'orchestrator', runId: 'r-1' }
const lines = (output: Buffer): string[] =>
  output
    .toString('utf8')
    .split(LF)
    .map((line) => line.trimEnd())
    .filter(Boolean)

describe('quoteShellArg', () => {
  it('빈 값·줄바꿈·큰따옴표는 어느 셸에서도 거절한다', () => {
    for (const shell of ['powershell', 'cmd', 'gitbash'] as const) {
      expect(quoteShellArg('', shell)).toBeNull()
      expect(quoteShellArg(`a${LF}b`, shell)).toBeNull()
      expect(quoteShellArg('a"b', shell)).toBeNull()
    }
  })

  it('셸마다 작은따옴표·특수 문자를 알맞게 감싼다', () => {
    expect(quoteShellArg("a'b $x", 'powershell')).toBe("'a''b $x'")
    expect(quoteShellArg("a'b & c", 'cmd')).toBe(`"a'b & c"`)
    expect(quoteShellArg("a'b $x", 'gitbash')).toBe(`'a'${BS}''b $x'`)
    expect(quoteShellArg('100%', 'cmd')).toBeNull()
  })
})

describe.skipIf(process.platform !== 'win32')('실제 셸에서 경로가 인자 하나로 그대로 도착한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mterm-quote-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('PowerShell', () => {
    const command = tabCommand(boss, 'powershell', PATH) ?? ''
    // claude 대신 받은 인자를 한 줄씩 찍는 함수를 쓴다. (Claude는 띄우지 않는다)
    const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; function claude { foreach ($a in $args) { '[' + $a + ']' } }; ${command}`
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
    expect(lines(result.stdout)).toEqual([
      '[--permission-mode]',
      '[manual]',
      '[--settings]',
      `[${PATH}]`,
      expect.stringMatching(/^\[You are the Grizz orchestrator/)
    ])
  })

  it('cmd (/S /C "…" 로, 탭과 같은 방식)', () => {
    // claude 대신 받은 인자를 찍는 가짜 프로그램 (진짜 Claude가 뜨지 않게 이름도 바꾸고, 그 폴더를 PATH 맨 앞에 둔다)
    // (%1은 따옴표를 남긴다: 경로 안의 & 가 echo 줄에서 명령으로 읽히지 않게)
    writeFileSync(join(dir, 'fakeclaude.cmd'), ['@echo off', 'chcp 65001 >nul', 'echo [%3]', 'echo [%4]', ''].join(CRLF), 'utf8')
    const command = (tabCommand(boss, 'cmd', PATH) ?? '').replace(/^claude /, 'fakeclaude ')
    expect(command.startsWith('fakeclaude --permission-mode manual --settings')).toBe(true)
    const result = spawnSync('cmd.exe', ['/S', '/C', `"${command}"`], {
      cwd: dir,
      env: { ...process.env, PATH: `${dir};${process.env.PATH ?? ''}` },
      windowsHide: true,
      windowsVerbatimArguments: true
    })
    expect(lines(result.stdout)).toEqual(['[--settings]', `["${PATH}"]`])
  })
})
