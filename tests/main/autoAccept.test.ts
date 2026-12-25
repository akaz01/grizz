// 자동 수락: 되돌리기 어려운 명령만 사용자에게 묻는다
import { describe, expect, it } from 'vitest'
import { isAutoAcceptMode, isPlainCommand, MAX_AUTO_COMMAND_LENGTH, RISKY_COMMAND_BODY, startsWithKnownTools } from '../../src/shared/autoAccept'
import { KNOWN_COMMAND_BODY, KNOWN_COMMAND_BODY_ANY_SHELL, SECRET_READ_BODY } from '../../src/shared/plainCommand'
import { RISKY_COMMANDS, SAFE_COMMANDS } from './autoAcceptSamples'

describe('isPlainCommand', () => {
  it.each(SAFE_COMMANDS)('묻지 않는다: %s', (command) => {
    expect(isPlainCommand(command)).toBe(true)
  })

  it.each(RISKY_COMMANDS)('묻는다: %s', (command) => {
    expect(isPlainCommand(command)).toBe(false)
  })

  it.each(RISKY_COMMANDS)('PowerShell·cmd로 읽어도 묻는다: %s', (command) => {
    expect([isPlainCommand(command, undefined, 'powershell'), isPlainCommand(command, undefined, 'cmd')]).toEqual([false, false])
  })

  it('역슬래시는 PowerShell에서만 경로로 보고, 출력을 버리는 곳은 그 셸의 것만 받고, cmd는 늘 묻는다', () => {
    const answers = (command: string): boolean[] => (['powershell', 'gitbash', 'cmd'] as const).map((shell) => isPlainCommand(command, undefined, shell))
    expect(answers('cat src\\a.ts')).toEqual([true, false, false])
    expect(answers('npm test 2>$null | Select-Object -Last 20')).toEqual([true, false, false])
    expect(answers('npm test 2>/dev/null')).toEqual([false, true, false])
    expect(answers('echo hi > \\dev\\null')).toEqual([false, false, false])
    expect(answers('echo hi > /DEV/NULL')).toEqual([false, true, false])
    // PowerShell에서만 다르게 읽히는 것
    expect(answers(`grep 'a"b' src/a.ts`)).toEqual([false, true, false])
    expect(answers('git diff | cat')).toEqual([false, true, false])
    expect(answers('git branch ; ls main')).toEqual([true, true, false])
  })

  it('보통 명령 뒤에 무엇을 이어도, 모르는 것이 하나라도 있으면 묻는다', () => {
    for (const safe of SAFE_COMMANDS) {
      for (const joint of [' ; ', ' && ', ' || ', ' | ', '\n', ' & ']) expect(isPlainCommand(`${safe}${joint}rm -rf src`), `${safe}${joint}`).toBe(false)
    }
  })

  it('Git Bash가 적는 /c/ 모양의 프로젝트 경로도 알아본다', () => {
    const project = 'C:\\work\\shop'
    expect(isPlainCommand('cd /c/work/shop && npm test', project)).toBe(true)
    expect(isPlainCommand('cat /c/work/shop/src/a.ts', project)).toBe(true)
    expect(isPlainCommand('cat /c/work/shop2/a.ts', project)).toBe(false)
    expect(isPlainCommand('cat /c/work/shop/../a.ts', project)).toBe(false)
    expect(isPlainCommand('cat /c/work/shop/src/a.ts', project, 'powershell')).toBe(false)
  })

  it('두 번째 안전망: 규칙과 상관없이, 셸처럼 자른 조각이 모두 아는 명령으로 시작해야 한다', () => {
    expect(SAFE_COMMANDS.filter((command) => !startsWithKnownTools(command))).toEqual([])
    for (const command of ['git log --format=%h|calc', 'npm test;calc', 'npm test&calc', 'npm test\ncalc', 'echo $(calc)', 'echo `calc`', 'npm test > a.txt', 'cat < a.txt', 'calc', '"a" | calc', 'echo "a" "b|c" | calc']) {
      expect(startsWithKnownTools(command), command).toBe(false)
    }
  })

  it('대소문자를 바꿔 써도 묻는다', () => {
    expect(isPlainCommand('REMOVE-ITEM uploads')).toBe(false)
    expect(isPlainCommand('Git PUSH')).toBe(false)
  })

  it('빈 명령, 글이 아닌 것, 너무 긴 명령은 묻는다', () => {
    for (const command of ['', '  ', undefined, ['npm test'], `echo ${'a'.repeat(MAX_AUTO_COMMAND_LENGTH)}`]) {
      expect(isPlainCommand(command)).toBe(false)
    }
  })

  it('프로젝트 안의 전체 경로는 묻지 않고, 이름만 비슷한 옆 폴더나 밖으로 나가는 경로는 묻는다', () => {
    const project = 'C:\\work\\my shop'
    for (const command of ['cd "C:\\work\\my shop" && npm test', 'cat "c:/work/my shop/src/a.ts"', 'git -C "C:\\work\\my shop" status'.replace('-C "C:\\work\\my shop" ', '')]) {
      expect(isPlainCommand(command, project)).toBe(true)
    }
    for (const command of ['cat "C:/work/my shop2/a.ts"', 'cat "C:/work/my shop/../b.ts"', 'cat "C:/work/my shop/.env"', 'cat D:/a.ts']) {
      expect(isPlainCommand(command, project)).toBe(false)
    }
    expect(isPlainCommand('cat C:/Users/a.txt', 'C:\\')).toBe(false)
    // 경로에 빈칸이 있는데 따옴표가 없으면 셸은 C:/work/my 와 shop/a 로 읽는다
    expect(isPlainCommand('mkdir C:/work/my shop/a', project)).toBe(false)
    expect(isPlainCommand('grep -rn KEY "C:/work/shop"', 'C:\\work\\shop')).toBe(false)
    // Git Bash는 따옴표 밖의 역슬래시를 지운다: C:\\work\\shop/a.js 는 C:workshop/a.js 가 되어 다른 파일을 실행한다
    expect(['gitbash', 'powershell'].map((shell) => isPlainCommand('node C:\\work\\shop/a.js', 'C:\\work\\shop', shell as 'gitbash'))).toEqual([false, true])
    expect(isPlainCommand('node C:/work/shop/a.js', 'C:\\work\\shop')).toBe(true)
  })
})

describe('정규식 원문', () => {
  it('JavaScript·.NET·Go가 똑같이 읽는 문법만 쓴다', () => {
    for (const body of [KNOWN_COMMAND_BODY, KNOWN_COMMAND_BODY_ANY_SHELL, SECRET_READ_BODY, RISKY_COMMAND_BODY]) {
      expect(body).toMatch(/^[\x20-\x7e]+$/)
      expect(body).not.toContain("'")
      expect(body).not.toMatch(/\(\?[=!<]/)
      expect(body).not.toMatch(/\\[1-9]/)
    }
  })

  it('보통 명령을 여러 번 이어도 바로 판단한다 (갈래가 겹치면 이을 때마다 두 배로 늘어난다)', () => {
    for (const command of SAFE_COMMANDS) {
      const start = performance.now()
      for (const joint of ['; ', ' | ', '\n']) isPlainCommand(`${`${command}${joint}`.repeat(Math.floor((MAX_AUTO_COMMAND_LENGTH - 2) / (command.length + joint.length)))}!<`)
      // 마지막 인자 하나를 되풀이한 것도 (echo "=" "=" "=" …)
      const last = / \S+$/.exec(command)?.[0] ?? ''
      if (last) isPlainCommand(`${command}${last.repeat(Math.floor((MAX_AUTO_COMMAND_LENGTH - command.length - 2) / last.length))}!<`)
      expect(performance.now() - start, command).toBeLessThan(100)
    }
    const start = performance.now()
    for (const word of ['"="', '"==="', '"---"', '"-"', 'a', '"a"', "'a'"]) isPlainCommand(`echo ${`${word} `.repeat(100)}!<`)
    expect(performance.now() - start).toBeLessThan(100)
  })

  it('긴 명령도 바로 판단한다 (되짚느라 멈추지 않는다)', () => {
    const start = performance.now()
    for (const part of ['git ', 'npm a ', 'gh -', '..a', 'a"" ', '& ', 'npx a ', 'ls ', 'ls;', 'ls | ', 'git add a ', '>&1', 'ls "a" ', '"', 'npm run a ', '\n', ' ', 'git log HEAD~1 ', 'grep -A 3 ', '-A 3 ', '-n ', 'a/', './a ', "'a' ", 'test:', 'build ', '*.ts ', '**/', 'sls -Pattern a ', ':app']) {
      isPlainCommand(`ls ${part.repeat(Math.floor((MAX_AUTO_COMMAND_LENGTH - 5) / part.length))}!<`)
      isPlainCommand(part.repeat(Math.floor(MAX_AUTO_COMMAND_LENGTH / part.length)))
    }
    expect(performance.now() - start).toBeLessThan(500)
  })
})

it('아는 모드만 받는다', () => {
  expect(['ask', 'auto', 'all'].every(isAutoAcceptMode)).toBe(true)
  expect([undefined, '', 'yes', true].some(isAutoAcceptMode)).toBe(false)
})
