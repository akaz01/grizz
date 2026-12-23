import { describe, expect, test } from 'vitest'
import { audioContextFor, cleanTranscript, encodeWav, isNearlySilent, MAX_PIECE_SECONDS, SAMPLE_RATE, splitAtQuiet } from '../../src/main/speech/audio'

/** 일정한 세기의 "말소리" (사인파) */
function tone(seconds: number, amplitude = 8000): Int16Array {
  const out = new Int16Array(Math.round(seconds * SAMPLE_RATE))
  for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.sin(i / 8) * amplitude)
  return out
}

function join(...parts: Int16Array[]): Int16Array {
  const out = new Int16Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

describe('WAV로 감싸기', () => {
  test('16kHz 한 채널 16비트 WAV 머리말과 소리가 그대로 들어간다', () => {
    const samples = Int16Array.from([0, 1000, -1000, 32767])
    const wav = encodeWav(samples)
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE')
    expect(wav.readUInt16LE(22)).toBe(1) // 한 채널
    expect(wav.readUInt32LE(24)).toBe(16_000)
    expect(wav.readUInt16LE(34)).toBe(16) // 16비트
    expect(wav.readUInt32LE(40)).toBe(8) // 소리 바이트 수
    expect(wav.readInt16LE(46)).toBe(1000)
    expect(wav.readInt16LE(48)).toBe(-1000)
    expect(wav.length).toBe(44 + 8)
  })
})

describe('말소리가 없는 녹음 알아보기', () => {
  test('0.3초보다 짧으면 받아쓰지 않는다', () => {
    expect(isNearlySilent(tone(0.2))).toBe(true)
  })

  test('조용한 녹음(작은 잡음뿐)은 받아쓰지 않는다', () => {
    expect(isNearlySilent(tone(2, 100))).toBe(true)
  })

  test('조용하다가 잠깐이라도 말하면 받아쓴다', () => {
    expect(isNearlySilent(join(new Int16Array(SAMPLE_RATE * 2), tone(0.3)))).toBe(false)
  })
})

describe('긴 녹음을 조용한 곳에서 나누기', () => {
  test('28초 이하면 나누지 않는다', () => {
    expect(splitAtQuiet(tone(25))).toHaveLength(1)
  })

  test('긴 녹음은 조각마다 28초 이하로, 쉬는 곳에서 자른다 (이어 붙이면 원래와 같다)', () => {
    // 25초 말 · 0.5초 쉼 · 25초 말 → 쉬는 곳(25~25.5초)에서 잘려야 한다
    const samples = join(tone(25), new Int16Array(SAMPLE_RATE / 2), tone(25))
    const pieces = splitAtQuiet(samples)
    expect(pieces).toHaveLength(2)
    for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(MAX_PIECE_SECONDS * SAMPLE_RATE)
    const cutSeconds = pieces[0].length / SAMPLE_RATE
    expect(cutSeconds).toBeGreaterThanOrEqual(25)
    expect(cutSeconds).toBeLessThanOrEqual(25.5)
    expect(join(...pieces)).toEqual(samples)
  })

  test('쉬는 곳이 없어도 끝까지 빠짐없이 나눈다 (2분 녹음)', () => {
    const samples = tone(120)
    const pieces = splitAtQuiet(samples)
    expect(pieces.length).toBeGreaterThanOrEqual(5)
    for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(MAX_PIECE_SECONDS * SAMPLE_RATE)
    expect(pieces.reduce((sum, piece) => sum + piece.length, 0)).toBe(samples.length)
  })
})

describe('받아쓴 글 다듬기', () => {
  test('같은 문장이 되풀이되면 하나만 남긴다 (띄어쓰기·문장부호가 달라도)', () => {
    expect(cleanTranscript(['로그인 버튼을 추가해 줘.\n로그인 버튼을 추가해 줘\n 로그인  버튼을 추가해 줘.'])).toBe('로그인 버튼을 추가해 줘.')
  })

  test('조각들은 띄어 써서 한 줄로 잇는다', () => {
    expect(cleanTranscript(['첫 번째 문장이야.', '두 번째 문장이야.'])).toBe('첫 번째 문장이야. 두 번째 문장이야.')
  })

  test('괄호뿐인 줄과 조용할 때 지어내는 방송 문장은 버린다', () => {
    expect(cleanTranscript(['[음악]', '(박수)', '시청해 주셔서 감사합니다.'])).toBe('')
    expect(cleanTranscript(['커밋해 줘', '구독과 좋아요 부탁드립니다'])).toBe('커밋해 줘')
  })

  test('용어 힌트를 그대로(또는 그 대부분을) 받아쓴 줄은 버리고, 짧은 진짜 명령은 남긴다', () => {
    const hint = 'Claude, Codex, npm, git, 깃허브, 커밋, 푸시, 리액트, 컴포넌트, 테스트, 에러, 버튼, 페이지, 화면, 파일을 고쳐 줘.'
    expect(cleanTranscript([hint], hint)).toBe('')
    expect(cleanTranscript(['깃허브 커밋 푸시 리액트 컴포넌트 테스트 에러 버튼 페이지 화면 파일을 고쳐 줘'], hint)).toBe('')
    expect(cleanTranscript(['파일을 고쳐 줘.'], hint)).toBe('파일을 고쳐 줘.')
    expect(cleanTranscript(['로그인 화면 버튼을 고쳐 줘.', hint], hint)).toBe('로그인 화면 버튼을 고쳐 줘.')
  })

  test('실제로 말한 "감사합니다"는 남긴다', () => {
    expect(cleanTranscript(['감사합니다.'])).toBe('감사합니다.')
  })

  test('떨어져 있는 같은 문장은 남긴다 (바로 앞 줄과 같을 때만 지운다)', () => {
    expect(cleanTranscript(['저장해 줘\n테스트 돌려 줘\n저장해 줘'])).toBe('저장해 줘 테스트 돌려 줘 저장해 줘')
  })
})

describe('엔진이 볼 소리 길이 (계산 창)', () => {
  test('짧은 말은 768로 빠르게 (약 15초 분량)', () => {
    expect(audioContextFor(3 * SAMPLE_RATE)).toBe(768)
  })

  test('긴 말은 1초에 50씩 늘리되 여유를 두고, 30초 분량(1500)을 넘지 않는다', () => {
    expect(audioContextFor(20 * SAMPLE_RATE)).toBe(1064)
    expect(audioContextFor(MAX_PIECE_SECONDS * SAMPLE_RATE)).toBeLessThanOrEqual(1500)
    expect(audioContextFor(MAX_PIECE_SECONDS * SAMPLE_RATE)).toBeGreaterThanOrEqual(MAX_PIECE_SECONDS * 50)
    expect(audioContextFor(60 * SAMPLE_RATE)).toBe(1500)
  })
})
