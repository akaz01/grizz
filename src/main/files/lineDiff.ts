// 두 글을 줄 단위로 비교해 git diff와 같은 모양(@@ 묶음)의 글을 만든다.
// git diff는 저장소 설정의 명령(filter·textconv)을 실행할 수 있어서, 비교는 앱이 직접 한다. (Myers 방식)

/** 앞뒤 같은 줄 3개를 함께 보여 준다 */
const CONTEXT = 3
/** 이보다 많이 바뀌면 정밀 비교를 멈추고 "가운데를 통째로 바꿈"으로 보여 준다 (렉 없게) */
const MAX_EDITS = 600

interface Op {
  kind: ' ' | '-' | '+'
  text: string
}

function toLines(text: string): string[] {
  if (text === '') return []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** 가운데(앞뒤 같은 줄을 뺀 부분)의 최소 편집. 너무 많이 바뀌면 null */
function myers(a: readonly string[], b: readonly string[], maxEdits: number): Op[] | null {
  const n = a.length
  const m = b.length
  const offset = n + m + 1
  const v = new Int32Array(2 * offset + 1)
  const trace: Int32Array[] = []
  for (let d = 0; d <= Math.min(n + m, maxEdits); d++) {
    trace.push(v.slice(offset - d, offset + d + 1))
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }
      v[offset + k] = x
      if (x >= n && y >= m) return backtrack(a, b, trace, d)
    }
  }
  return null
}

function backtrack(a: readonly string[], b: readonly string[], trace: Int32Array[], depth: number): Op[] {
  const ops: Op[] = []
  let x = a.length
  let y = b.length
  const takeSame = (stopX: number, stopY: number): void => {
    while (x > stopX && y > stopY) {
      x--
      y--
      ops.push({ kind: ' ', text: a[x] })
    }
  }
  for (let d = depth; d > 0; d--) {
    const prev = trace[d] // d단계를 시작할 때의 상태, 범위 [-d, d]
    const at = (k: number): number => prev[k + d]
    const k = x - y
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1
    const prevX = at(prevK)
    const prevY = prevX - prevK
    takeSame(prevX, prevY)
    if (prevK === k + 1) ops.push({ kind: '+', text: b[prevY] })
    else ops.push({ kind: '-', text: a[prevX] })
    x = prevX
    y = prevY
  }
  takeSame(0, 0)
  return ops.reverse()
}

function diffOps(before: readonly string[], after: readonly string[], maxEdits: number): Op[] {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let endA = before.length
  let endB = after.length
  while (endA > start && endB > start && before[endA - 1] === after[endB - 1]) {
    endA--
    endB--
  }
  const midA = before.slice(start, endA)
  const midB = after.slice(start, endB)
  const middle = myers(midA, midB, maxEdits) ?? [
    ...midA.map((text): Op => ({ kind: '-', text })),
    ...midB.map((text): Op => ({ kind: '+', text }))
  ]
  return [
    ...before.slice(0, start).map((text): Op => ({ kind: ' ', text })),
    ...middle,
    ...before.slice(endA).map((text): Op => ({ kind: ' ', text }))
  ]
}

/** 바뀐 곳이 없으면 빈 글. 있으면 "@@ -a,b +c,d @@" 묶음들 */
export function unifiedDiff(before: string, after: string, maxEdits = MAX_EDITS): string {
  const ops = diffOps(toLines(before), toLines(after), maxEdits)
  const changed = ops.flatMap((op, index) => (op.kind === ' ' ? [] : [index]))
  if (changed.length === 0) return ''

  // 가까운 변경(사이의 같은 줄이 2×CONTEXT 이하)은 한 묶음으로
  const groups: Array<{ first: number; last: number }> = []
  for (const index of changed) {
    const current = groups[groups.length - 1]
    if (current && index - current.last <= 2 * CONTEXT) groups[groups.length - 1] = { first: current.first, last: index }
    else groups.push({ first: index, last: index })
  }

  // 각 위치 앞까지의 옛/새 줄 수
  const oldBefore: number[] = []
  const newBefore: number[] = []
  let oldCount = 0
  let newCount = 0
  for (const op of ops) {
    oldBefore.push(oldCount)
    newBefore.push(newCount)
    if (op.kind !== '+') oldCount++
    if (op.kind !== '-') newCount++
  }

  const out: string[] = []
  for (const { first, last } of groups) {
    const from = Math.max(0, first - CONTEXT)
    const to = Math.min(ops.length, last + CONTEXT + 1)
    const slice = ops.slice(from, to)
    const oldLen = slice.filter((op) => op.kind !== '+').length
    const newLen = slice.filter((op) => op.kind !== '-').length
    const oldStart = oldLen ? oldBefore[from] + 1 : oldBefore[from]
    const newStart = newLen ? newBefore[from] + 1 : newBefore[from]
    out.push(`@@ -${oldStart},${oldLen} +${newStart},${newLen} @@`)
    for (const op of slice) out.push(`${op.kind}${op.text}`)
  }
  return `${out.join('\n')}\n`
}
