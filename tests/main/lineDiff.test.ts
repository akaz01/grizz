import { describe, expect, it } from 'vitest'
import { unifiedDiff } from '../../src/main/files/lineDiff'
import { parseDiff } from '../../src/renderer/src/state/fileViewModel'

const lines = (count: number, prefix = 'line'): string => Array.from({ length: count }, (_, index) => `${prefix} ${index + 1}`).join('\n') + '\n'

describe('줄 비교', () => {
  it('같으면 빈 글 (줄바꿈 방식 CRLF/LF 차이는 같은 것으로 본다)', () => {
    expect(unifiedDiff('a\nb\n', 'a\nb\n')).toBe('')
    expect(unifiedDiff('a\nb\n', 'a\r\nb\r\n')).toBe('')
  })

  it('한 줄을 바꾸면 앞뒤 3줄과 함께 한 묶음, 줄 번호가 맞다', () => {
    const before = lines(10)
    const after = before.replace('line 5\n', 'LINE FIVE\n')
    const diff = unifiedDiff(before, after)
    expect(diff.split('\n')[0]).toBe('@@ -2,7 +2,7 @@')
    const parsed = parseDiff(diff)
    expect(parsed.added).toBe(1)
    expect(parsed.removed).toBe(1)
    const del = parsed.rows.find((row) => row.kind === 'del')
    const add = parsed.rows.find((row) => row.kind === 'add')
    expect(del).toMatchObject({ oldNo: 5, text: 'line 5' })
    expect(add).toMatchObject({ newNo: 5, text: 'LINE FIVE' })
  })

  it('멀리 떨어진 두 변경은 두 묶음', () => {
    const before = lines(30)
    const after = before.replace('line 2\n', 'two\n').replace('line 28\n', 'twenty-eight\n')
    const hunks = unifiedDiff(before, after)
      .split('\n')
      .filter((line) => line.startsWith('@@'))
    expect(hunks).toEqual(['@@ -1,5 +1,5 @@', '@@ -25,6 +25,6 @@'])
  })

  it('줄을 끼워 넣고 지운 것을 최소로 찾는다 (가운데 같은 줄은 그대로)', () => {
    const diff = unifiedDiff('a\nb\nc\nd\n', 'a\nx\nb\nd\n')
    const body = diff.split('\n').slice(1).filter(Boolean)
    expect(body).toEqual([' a', '+x', ' b', '-c', ' d'])
  })

  it('빈 파일에서 새로 쓰기 / 전부 지우기', () => {
    expect(unifiedDiff('', 'a\nb\n').split('\n')[0]).toBe('@@ -0,0 +1,2 @@')
    expect(unifiedDiff('a\nb\n', '').split('\n')[0]).toBe('@@ -1,2 +0,0 @@')
  })

  it('너무 많이 바뀌면 가운데를 통째로 바꾼 것으로 보여 준다 (그래도 수는 맞다)', () => {
    const parsed = parseDiff(unifiedDiff(lines(50, 'old'), lines(50, 'new'), 5))
    expect(parsed.removed).toBe(50)
    expect(parsed.added).toBe(50)
  })

  it('무작위 편집 뒤에도 diff를 적용하면 새 글이 된다', () => {
    let seed = 7
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    for (let round = 0; round < 30; round++) {
      const before = Array.from({ length: 40 }, () => String(Math.floor(random() * 6)))
      const after = before.flatMap((line) => {
        const roll = random()
        if (roll < 0.15) return []
        if (roll < 0.3) return [line, String(Math.floor(random() * 6))]
        return [line]
      })
      const diff = unifiedDiff(`${before.join('\n')}\n`, `${after.join('\n')}\n`)
      expect(applyPatch(before, diff)).toEqual(after)
    }
  })
})

/** 시험용: diff를 옛 줄에 적용해 새 줄을 만든다 */
function applyPatch(before: string[], diff: string): string[] {
  const result: string[] = []
  let cursor = 0
  for (const line of diff.split('\n')) {
    const hunk = /^@@ -(\d+),(\d+)/.exec(line)
    if (hunk) {
      const start = Number(hunk[2]) === 0 ? Number(hunk[1]) : Number(hunk[1]) - 1
      result.push(...before.slice(cursor, start))
      cursor = start
    } else if (line.startsWith(' ')) {
      result.push(before[cursor++])
    } else if (line.startsWith('-')) {
      cursor++
    } else if (line.startsWith('+')) {
      result.push(line.slice(1))
    }
  }
  return [...result, ...before.slice(cursor)]
}
