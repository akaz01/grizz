import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { IS_WINDOWS } from './host'

/**
 * 맥: 가짜 마이크도 맥의 소리 장치를 거쳐서, 시험을 켠 터미널 앱에 마이크 허락이 없으면 응답 없이 멈춘다.
 * 그래서 마이크를 여는 부분만 녹음 파일로 바꾼다. (진짜로 마이크를 여는 부분은 이 시험이 확인하지 않는다)
 */
export async function playWavAsMic(target: Page): Promise<void> {
  if (IS_WINDOWS) return
  const wav = readFileSync(join(__dirname, 'fixtures', 'speech-commit.wav')).toString('base64')
  await target.evaluate((base64) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext({ sampleRate: 16_000 })
      const source = context.createBufferSource()
      source.buffer = await context.decodeAudioData(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)).buffer)
      const output = context.createMediaStreamDestination()
      source.connect(output)
      source.start()
      return output.stream
    }
  }, wav)
}
