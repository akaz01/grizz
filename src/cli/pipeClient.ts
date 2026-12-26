// 앱의 통로에 요청 한 줄을 보내고 응답 한 줄을 받는다. (mterm과 맥의 Claude hook이 함께 쓴다)
import { connect } from 'node:net'
import type { ControlResponse } from '../shared/control'

export function sendToPipe(pipe: string, line: string, timeoutMs: number): Promise<ControlResponse> {
  return new Promise((resolve, reject) => {
    const socket = connect(pipe)
    let received = ''
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error('timed out waiting for Grizz'))
    }, timeoutMs)
    socket.setEncoding('utf8')
    socket.on('connect', () => socket.write(`${line}\n`))
    socket.on('data', (chunk: string) => (received += chunk))
    socket.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    socket.on('close', () => {
      clearTimeout(timer)
      try {
        resolve(JSON.parse(received.trim()) as ControlResponse)
      } catch {
        reject(new Error('Grizz closed the connection without a valid answer'))
      }
    })
  })
}
