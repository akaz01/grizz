// 녹음한 소리 조각(-1~1 실수)을 받아쓰기 엔진이 받는 16비트 정수로 바꾸고, 소리 크기를 잰다.

/** 조각들을 이어 붙여 최대 maxSamples개의 16비트 소리로 만든다. */
export function toInt16(chunks: readonly Float32Array[], maxSamples: number): Int16Array {
  const total = Math.min(maxSamples, chunks.reduce((sum, chunk) => sum + chunk.length, 0))
  const out = new Int16Array(total)
  let at = 0
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length && at < total; i++, at++) {
      const value = Math.max(-1, Math.min(1, chunk[i]))
      out[at] = Math.round(value * 32767)
    }
    if (at >= total) break
  }
  return out
}

/** 입력칸 테두리가 빛나는 정도 (0~1). 작은 말소리도 보이게 제곱근으로 키운다. */
export function levelOf(chunk: Float32Array): number {
  if (chunk.length === 0) return 0
  let sum = 0
  for (const value of chunk) sum += value * value
  return Math.min(1, Math.sqrt(Math.sqrt(sum / chunk.length)) * 2)
}
