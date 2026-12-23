// 받아쓰기용 소리 다루기: WAV로 감싸기, 긴 녹음을 조용한 곳에서 나누기, 받아쓴 글 다듬기.
// 화면은 16kHz 한 채널 16비트 소리(Int16Array)를 보낸다.
import { SPEECH_SAMPLE_RATE } from '../../shared/speech'

export const SAMPLE_RATE = SPEECH_SAMPLE_RATE
/** 한 번에 받아쓰는 최대 길이. 엔진이 한 번에 볼 수 있는 30초보다 조금 짧게 (중간에 끊으면 끊긴 곳이 자주 틀린다) */
export const MAX_PIECE_SECONDS = 28
/** 엔진이 한 번에 보는 소리 길이(계산 창): 30초 = 1500. 1초에 50 */
const FULL_AUDIO_CONTEXT = 1500
const AUDIO_CONTEXT_PER_SECOND = FULL_AUDIO_CONTEXT / 30
/** 짧은 말도 이만큼은 본다 (약 15초: 이보다 줄이면 정확도가 떨어진다) */
const MIN_AUDIO_CONTEXT = 768
/** 끝이 잘리지 않게 두는 여유 (약 1.3초) */
const AUDIO_CONTEXT_MARGIN = 64
/** 나눌 곳을 찾는 범위: 조각 끝에서 이만큼 앞까지 가장 조용한 곳 */
const SEARCH_SECONDS = 4
/** 소리 크기를 재는 단위 (50ms) */
const WINDOW = SAMPLE_RATE / 20
/** 이보다 짧은 녹음은 받아쓰지 않는다 (잘못 누른 것) */
export const MIN_SECONDS = 0.3
/** 가장 큰 50ms 구간의 세기(RMS)가 이보다 작으면 말소리가 없다고 본다. (16비트 최대 32767) */
const SILENCE_RMS = 300

/** 16kHz 한 채널 16비트 소리를 WAV 파일 내용으로 감싼다. */
export function encodeWav(samples: Int16Array, sampleRate = SAMPLE_RATE): Buffer {
  const dataBytes = samples.length * 2
  const out = Buffer.alloc(44 + dataBytes)
  out.write('RIFF', 0, 'ascii')
  out.writeUInt32LE(36 + dataBytes, 4)
  out.write('WAVE', 8, 'ascii')
  out.write('fmt ', 12, 'ascii')
  out.writeUInt32LE(16, 16) // fmt 덩어리 크기
  out.writeUInt16LE(1, 20) // PCM
  out.writeUInt16LE(1, 22) // 한 채널
  out.writeUInt32LE(sampleRate, 24)
  out.writeUInt32LE(sampleRate * 2, 28) // 초당 바이트
  out.writeUInt16LE(2, 32) // 한 표본의 바이트
  out.writeUInt16LE(16, 34) // 16비트
  out.write('data', 36, 'ascii')
  out.writeUInt32LE(dataBytes, 40)
  for (let i = 0; i < samples.length; i++) out.writeInt16LE(samples[i], 44 + i * 2)
  return out
}

function rms(samples: Int16Array, from: number, to: number): number {
  let sum = 0
  for (let i = from; i < to; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / Math.max(1, to - from))
}

/** 너무 짧거나 말소리가 없는 녹음인지 (받아쓰기를 돌리지 않는다: 엔진이 없는 말을 지어내기 쉬움) */
export function isNearlySilent(samples: Int16Array): boolean {
  if (samples.length < MIN_SECONDS * SAMPLE_RATE) return true
  let loudest = 0
  for (let at = 0; at < samples.length; at += WINDOW) {
    loudest = Math.max(loudest, rms(samples, at, Math.min(samples.length, at + WINDOW)))
  }
  return loudest < SILENCE_RMS
}

/**
 * 녹음 조각에 맞는 계산 창. 짧은 말은 768로 빠르게, 긴 말은 길이만큼 늘린다(최대 1500).
 * (측정 2026-12-03: 늘 768이면 긴 말 끝부분이 자주 틀리고, 늘 1500이면 짧은 말이 1초 넘게 느려졌다)
 */
export function audioContextFor(sampleCount: number): number {
  const wanted = Math.ceil((sampleCount / SAMPLE_RATE) * AUDIO_CONTEXT_PER_SECOND) + AUDIO_CONTEXT_MARGIN
  return Math.min(FULL_AUDIO_CONTEXT, Math.max(MIN_AUDIO_CONTEXT, wanted))
}

/**
 * 긴 녹음을 MAX_PIECE_SECONDS 이하 조각으로 나눈다.
 * 각 조각의 끝 4초 안에서 가장 조용한 50ms 구간의 가운데를 자른다. (말 중간이 잘리지 않게)
 */
export function splitAtQuiet(samples: Int16Array, maxSeconds = MAX_PIECE_SECONDS): Int16Array[] {
  const max = Math.floor(maxSeconds * SAMPLE_RATE)
  const search = Math.min(Math.floor(SEARCH_SECONDS * SAMPLE_RATE), max - WINDOW)
  const pieces: Int16Array[] = []
  let start = 0
  while (samples.length - start > max) {
    const end = start + max
    let cut = end
    let quietest = Infinity
    for (let at = end - search; at + WINDOW <= end; at += WINDOW) {
      const level = rms(samples, at, at + WINDOW)
      if (level < quietest) {
        quietest = level
        cut = at + WINDOW / 2
      }
    }
    pieces.push(samples.subarray(start, cut))
    start = cut
  }
  pieces.push(samples.subarray(start))
  return pieces
}

/** 조용할 때 엔진이 지어내기 쉬운 문장 (방송 자막에서 배운 말). 한 줄 전체가 이것뿐이면 버린다. */
const MADE_UP_LINES = ['시청해주셔서감사합니다', '구독과좋아요부탁드립니다', '구독과좋아요알림설정부탁드립니다', 'thankyouforwatching', 'thanksforwatching']

/** 용어 힌트의 이만큼(글자 수 기준) 이상을 그대로 옮긴 줄은 엔진이 힌트를 베껴 쓴 것으로 본다 */
const HINT_ECHO_MIN_SHARE = 0.4

/** 비교용: 띄어쓰기·문장부호를 빼고 소문자로 */
function compact(line: string): string {
  return line.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

/**
 * 조각마다 받아쓴 글을 하나로 합치고 다듬는다.
 * - 바로 앞 줄과 같은 줄이 되풀이되면 하나만 남긴다. (엔진이 같은 문장을 여러 번 쓰는 버릇)
 * - [음악]·(박수)처럼 괄호뿐인 줄과, 조용할 때 지어내는 흔한 문장만 있는 줄은 버린다.
 * - 용어 힌트(hint)를 거의 그대로 옮긴 줄도 버린다. (조용한 소리에 힌트를 베껴 써서, 하지 않은 말이 들어가지 않게)
 */
export function cleanTranscript(pieces: readonly string[], hint = ''): string {
  const hintKey = compact(hint)
  const kept: string[] = []
  for (const raw of pieces.join('\n').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || /^[[(（][^\])）]*[\])）]$/.test(line)) continue
    const key = compact(line)
    if (!key || MADE_UP_LINES.includes(key)) continue
    if (hintKey && hintKey.includes(key) && key.length >= hintKey.length * HINT_ECHO_MIN_SHARE) continue
    if (kept.length > 0 && compact(kept[kept.length - 1]) === key) continue
    kept.push(line)
  }
  return kept.join(' ')
}
