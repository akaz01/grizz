// 시험용 가짜 Claude 프로세스: 받은 줄을 모아 두고, 원하는 줄을 내보낸다.
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChatChild } from '../../src/main/chat/claudeChat'

export class FakeChatChild extends EventEmitter implements ChatChild {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly received: Record<string, unknown>[] = []
  isKilled = false
  private buffer = ''

  constructor() {
    super()
    this.stdin.on('data', (chunk: Buffer) => {
      this.buffer += String(chunk)
      const lines = this.buffer.split('\n')
      this.buffer = lines.pop() ?? ''
      for (const line of lines) if (line) this.received.push(JSON.parse(line) as Record<string, unknown>)
    })
  }

  emitLine(value: unknown): void {
    this.stdout.write(`${JSON.stringify(value)}\n`)
  }

  kill(): void {
    this.isKilled = true
    this.emit('exit', null)
  }

  /** 받은 설정 요청 중 마지막 것 */
  lastControl(subtype: string): { request_id: string; request: Record<string, unknown> } | undefined {
    return this.received
      .filter((item) => item.type === 'control_request' && (item.request as { subtype?: string }).subtype === subtype)
      .at(-1) as { request_id: string; request: Record<string, unknown> } | undefined
  }

  answerControl(subtype: string, response: unknown = {}): void {
    const request = this.lastControl(subtype)
    if (!request) throw new Error(`no ${subtype} request`)
    this.emitLine({ type: 'control_response', response: { subtype: 'success', request_id: request.request_id, response } })
  }
}

/** 줄 읽기(readline)·스트림이 한 바퀴 돌 때까지 기다린다. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5))
}
