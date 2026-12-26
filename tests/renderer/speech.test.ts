import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { levelOf, toInt16 } from '../../src/renderer/src/speech/pcm'
import { isMicBlocked, micErrorText } from '../../src/renderer/src/speech/micErrors'
import { insertDictation, onDictation } from '../../src/renderer/src/state/inputBridge'

describe('녹음 소리를 16비트로 바꾸기', () => {
  test('조각을 이어 붙이고 -1~1을 넘는 값은 잘라 낸다', () => {
    const out = toInt16([Float32Array.from([0, 0.5, -0.5]), Float32Array.from([1.5, -2])], 100)
    // Math.round는 .5를 위로 올린다 (16383.5 → 16384, -16383.5 → -16383)
    expect(Array.from(out)).toEqual([0, 16384, -16383, 32767, -32767])
  })

  test('최대 길이를 넘으면 앞에서부터 그 길이만 남긴다', () => {
    expect(toInt16([new Float32Array(5), new Float32Array(5)], 7)).toHaveLength(7)
  })

  test('소리 크기: 조용하면 0, 클수록 커지고 1을 넘지 않는다', () => {
    expect(levelOf(new Float32Array(100))).toBe(0)
    const quiet = levelOf(new Float32Array(100).fill(0.01))
    const loud = levelOf(new Float32Array(100).fill(0.3))
    expect(quiet).toBeGreaterThan(0)
    expect(loud).toBeGreaterThan(quiet)
    expect(levelOf(new Float32Array(100).fill(1))).toBe(1)
  })
})

describe('마이크 오류 안내', () => {
  test('마이크를 막았으면 켜는 곳을 알려 준다', () => {
    expect(micErrorText(new DOMException('denied', 'NotAllowedError'))).toContain(process.platform === 'darwin' ? '개인정보 보호 및 보안 › 마이크' : '개인 정보 및 보안')
  })

  test('Windows 설정이 막은 경우만 "설정 열기" 대상으로 본다', () => {
    expect(isMicBlocked(new DOMException('denied', 'NotAllowedError'))).toBe(true)
    expect(isMicBlocked(new DOMException('none', 'NotFoundError'))).toBe(false)
    expect(isMicBlocked(new Error('x'))).toBe(false)
  })

  test('마이크가 없거나 다른 프로그램이 쓰는 중이면 그 까닭을 알려 준다', () => {
    expect(micErrorText(new DOMException('none', 'NotFoundError'))).toContain('찾지 못했어요')
    expect(micErrorText(new DOMException('busy', 'NotReadableError'))).toContain('다른 프로그램')
  })
})

describe('받아쓴 글을 입력칸에 넣는 통로', () => {
  const realWindow = (globalThis as { window?: unknown }).window
  beforeEach(() => {
    ;(globalThis as { window?: unknown }).window = new EventTarget()
  })
  afterEach(() => {
    ;(globalThis as { window?: unknown }).window = realWindow
  })

  test('입력칸이 받으면 true, 받을 입력칸이 없으면 false', () => {
    expect(insertDictation('아무도 안 받음')).toBe(false)
    const received: string[] = []
    const stop = onDictation((place) => place.kind === 'terminal', (text) => received.push(text))
    expect(insertDictation('커밋해 줘')).toBe(true)
    expect(received).toEqual(['커밋해 줘'])
    stop()
    expect(insertDictation('다시 아무도 안 받음')).toBe(false)
  })

  test('"받아쓴 뒤 바로 보내기"는 받는 입력칸에 그대로 전해진다', () => {
    const received: [string, boolean][] = []
    const stop = onDictation((place) => place.kind === 'terminal', (text, send) => received.push([text, send]))
    insertDictation('고쳐서 보낼게')
    insertDictation('바로 보내', { kind: 'terminal' }, true)
    expect(received).toEqual([
      ['고쳐서 보낼게', false],
      ['바로 보내', true]
    ])
    stop()
  })

  test('Orchestrator로 보낸 글은 그 지휘 탭의 입력칸만 받는다 (아래 터미널 입력칸은 받지 않음)', () => {
    const terminal: string[] = []
    const orchA: string[] = []
    const orchB: string[] = []
    const stops = [
      onDictation((place) => place.kind === 'terminal', (text) => terminal.push(text)),
      onDictation((place) => place.kind === 'orchestrator' && place.tabId === 'A', (text) => orchA.push(text)),
      onDictation((place) => place.kind === 'orchestrator' && place.tabId === 'B', (text) => orchB.push(text))
    ]
    expect(insertDictation('지휘자에게', { kind: 'orchestrator', tabId: 'A' })).toBe(true)
    expect(insertDictation('없는 지휘 탭', { kind: 'orchestrator', tabId: 'C' })).toBe(false)
    expect(insertDictation('터미널에게')).toBe(true)
    expect(orchA).toEqual(['지휘자에게'])
    expect(orchB).toEqual([])
    expect(terminal).toEqual(['터미널에게'])
    for (const stop of stops) stop()
  })
})
