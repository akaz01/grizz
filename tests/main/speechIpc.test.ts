import { IS_MAC } from '../../src/shared/platform'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { speechPaths, toSamples } from '../../src/main/speech/speechIpc'
import { SPEECH_MAX_SECONDS, SPEECH_MODEL_FILE, SPEECH_SAMPLE_RATE } from '../../src/shared/speech'

const ENGINE = process.platform === 'darwin' ? 'whisper-server' : 'whisper-server.exe'

describe('화면에서 온 녹음 검사', () => {
  test('16비트 녹음만 받는다', () => {
    const samples = new Int16Array(16_000)
    expect(toSamples(samples)).toBe(samples)
    expect(toSamples(new Uint8Array(32_000))).toBeNull()
    expect(toSamples(new Float32Array(16_000))).toBeNull()
    expect(toSamples('녹음')).toBeNull()
    expect(toSamples(null)).toBeNull()
  })

  test('비어 있거나 최대 길이(120초)를 넘으면 받지 않는다', () => {
    const max = SPEECH_MAX_SECONDS * SPEECH_SAMPLE_RATE
    expect(toSamples(new Int16Array(0))).toBeNull()
    expect(toSamples(new Int16Array(max))).not.toBeNull()
    expect(toSamples(new Int16Array(max + 1))).toBeNull()
  })
})

describe('엔진과 모델 위치', () => {
  const REPO = IS_MAC ? '/repo' : 'C:\\repo'
  const base = { resourcesPath: 'C:\\App\\resources', mainDir: join(REPO, 'out', 'main'), userDataDir: 'C:\\Users\\홍길동\\AppData\\Roaming\\Grizz' }

  test('설치판은 resources/whisper, 개발판은 저장소의 vendor/whisper', () => {
    expect(speechPaths({ ...base, isPackaged: true }).exePath).toBe(join('C:\\App\\resources', 'whisper', ENGINE))
    expect(speechPaths({ ...base, isPackaged: false }).exePath).toBe(join(REPO, 'vendor', 'whisper', ENGINE))
  })

  test('모델은 사용자 데이터 폴더의 speech 아래 (자동 시험에서만 위치를 바꿀 수 있다)', () => {
    expect(speechPaths({ ...base, isPackaged: true }).modelPath).toBe(join(base.userDataDir, 'speech', SPEECH_MODEL_FILE))
    expect(speechPaths({ ...base, isPackaged: true, modelOverride: 'D:\\m.bin' }).modelPath).toBe('D:\\m.bin')
  })
})
