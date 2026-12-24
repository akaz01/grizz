// 자동 수락: 되돌리기 어려운 명령만 사용자에게 묻는다
import { describe, expect, it } from 'vitest'
import { isAutoAcceptMode, isPlainCommand, KNOWN_COMMAND_BODY, MAX_AUTO_COMMAND_LENGTH, RISKY_ARGUMENT_BODY } from '../../src/shared/autoAccept'
import { RISKY_COMMANDS, SAFE_COMMANDS } from './autoAcceptSamples'

describe('isPlainCommand', () => {
  it.each(SAFE_COMMANDS)('묻지 않는다: %s', (command) => {
    expect(isPlainCommand(command)).toBe(true)
  })

  it.each(RISKY_COMMANDS)('묻는다: %s', (command) => {
    expect(isPlainCommand(command)).toBe(false)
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
  })
})

describe('정규식 원문', () => {
  it('JavaScript·.NET·Go가 똑같이 읽는 문법만 쓴다', () => {
    for (const body of [KNOWN_COMMAND_BODY, RISKY_ARGUMENT_BODY]) {
      expect(body).toMatch(/^[\x20-\x7e]+$/)
      expect(body).not.toContain("'")
      expect(body).not.toMatch(/\(\?[=!<]/)
      expect(body).not.toMatch(/\\[1-9]/)
    }
  })

  it('긴 명령도 바로 판단한다 (되짚느라 멈추지 않는다)', () => {
    const start = performance.now()
    for (const part of ['git ', 'npm a ', 'gh -', '..a', 'a"" ', '& ', 'npx a ', 'ls ', 'ls;', 'ls | ', 'git add a ', '>&1', 'ls "a" ', '"', 'npm run a ', '\n', ' ']) {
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
