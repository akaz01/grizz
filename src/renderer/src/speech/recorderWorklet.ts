// 마이크 소리를 조금씩 모아 화면 쪽(MicRecorder)으로 보낸다.
// 소리 전용 실행 흐름(AudioWorklet)에서 돌아서 화면을 느리게 하지 않는다.

// 이 파일은 AudioWorklet 안에서 돈다. (그곳에만 있는 이름이라 타입을 직접 적는다)
declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void

/** 2048표본(16kHz에서 약 128ms)씩 모아 보낸다. (128표본마다 보내면 너무 잦다) */
const BATCH = 2048

class RecorderProcessor extends AudioWorkletProcessor {
  private buffer = new Float32Array(BATCH)
  private filled = 0

  constructor() {
    super()
    // 녹음을 끝낼 때 모자란 마지막 조각도 보낸다. (마지막 말이 잘리지 않게)
    this.port.onmessage = () => {
      this.port.postMessage({ chunk: this.buffer.slice(0, this.filled), isLast: true })
      this.filled = 0
    }
  }

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0]
    if (!channel) return true
    let offset = 0
    while (offset < channel.length) {
      const take = Math.min(channel.length - offset, BATCH - this.filled)
      this.buffer.set(channel.subarray(offset, offset + take), this.filled)
      this.filled += take
      offset += take
      if (this.filled === BATCH) {
        this.port.postMessage({ chunk: this.buffer, isLast: false }, [this.buffer.buffer])
        this.buffer = new Float32Array(BATCH)
        this.filled = 0
      }
    }
    return true
  }
}

registerProcessor('grizz-recorder', RecorderProcessor)

export {}
