// F2를 누르는 동안만 마이크 소리를 16kHz로 모은다. 끝내면 16비트 소리를 돌려주고 마이크를 바로 놓는다.
// (마이크를 계속 쥐고 있지 않아야 Windows의 "마이크 사용 중" 표시도 꺼진다)
import workletUrl from './recorderWorklet.ts?worker&url'
import { SPEECH_MAX_SECONDS, SPEECH_SAMPLE_RATE } from '../../../shared/speech'
import { levelOf, toInt16 } from './pcm'

interface WorkletMessage {
  chunk: Float32Array
  isLast: boolean
}

const MAX_SAMPLES = SPEECH_MAX_SECONDS * SPEECH_SAMPLE_RATE
/** 마지막 조각을 기다리는 최대 시간 */
const FLUSH_TIMEOUT_MS = 500

export interface MicRecorderEvents {
  /** 소리 크기 0~1 (1초에 약 8번) */
  onLevel(level: number): void
  /** 최대 녹음 길이에 닿았다 */
  onLimit(): void
}

export class MicRecorder {
  private stream: MediaStream | null = null
  private context: AudioContext | null = null
  private node: AudioWorkletNode | null = null
  private chunks: Float32Array[] = []
  private length = 0
  private isReleased = false
  private isLimitReported = false
  private onLastChunk: (() => void) | null = null

  /** deviceId: 설정에서 고른 마이크 (빈 글이면 Windows 기본 마이크) */
  constructor(
    private readonly events: MicRecorderEvents,
    private readonly deviceId = ''
  ) {}

  /** 고른 마이크를 연다. 그 마이크가 빠져 있으면 Windows 기본 마이크로 다시 연다. */
  private async openMic(): Promise<MediaStream> {
    const audio = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    if (!this.deviceId) return navigator.mediaDevices.getUserMedia({ audio })
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: this.deviceId } } })
    } catch (error) {
      const name = error instanceof DOMException ? error.name : ''
      if (name !== 'OverconstrainedError' && name !== 'NotFoundError') throw error
      return navigator.mediaDevices.getUserMedia({ audio })
    }
  }

  /** 마이크를 열고 녹음을 시작한다. (권한이 없거나 마이크가 없으면 오류) */
  async start(): Promise<void> {
    const stream = await this.openMic()
    this.stream = stream
    // 마이크를 여는 사이에 이미 그만두었으면 바로 놓는다.
    if (this.isReleased) return this.release()
    const context = new AudioContext({ sampleRate: SPEECH_SAMPLE_RATE })
    this.context = context
    await context.audioWorklet.addModule(workletUrl)
    if (this.isReleased) return this.release()
    const node = new AudioWorkletNode(context, 'grizz-recorder')
    node.port.onmessage = (event: MessageEvent<WorkletMessage>) => this.collect(event.data)
    context.createMediaStreamSource(stream).connect(node)
    // 처리기가 돌려면 끝까지 연결되어야 한다. 처리기는 출력을 쓰지 않으므로 스피커로 소리가 나지 않는다.
    node.connect(context.destination)
    this.node = node
  }

  /** 녹음을 끝내고 모은 소리를 돌려준다. */
  async stop(): Promise<Int16Array> {
    const node = this.node
    if (node && !this.isReleased) {
      const flushed = new Promise<void>((resolve) => {
        this.onLastChunk = resolve
        setTimeout(resolve, FLUSH_TIMEOUT_MS)
      })
      node.port.postMessage('flush')
      await flushed
    }
    this.release()
    return toInt16(this.chunks, MAX_SAMPLES)
  }

  /** 녹음을 버리고 마이크를 놓는다. */
  cancel(): void {
    this.release()
    this.chunks = []
    this.length = 0
  }

  private collect(message: WorkletMessage): void {
    if (message.chunk.length > 0) {
      this.chunks.push(message.chunk)
      this.length += message.chunk.length
      this.events.onLevel(levelOf(message.chunk))
    }
    if (this.length >= MAX_SAMPLES && !this.isLimitReported) {
      this.isLimitReported = true
      this.events.onLimit()
    }
    if (message.isLast) this.onLastChunk?.()
  }

  private release(): void {
    this.isReleased = true
    this.node?.port.close()
    this.node = null
    for (const track of this.stream?.getTracks() ?? []) track.stop()
    this.stream = null
    void this.context?.close().catch(() => undefined)
    this.context = null
  }
}
