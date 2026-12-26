// hook 프로그램의 표준 입력을 끝까지 읽는다. (너무 크면 오류)
import { MAX_HOOK_INPUT_BYTES } from '../main/orchestration/codexHookRules'

export function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    process.stdin.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_HOOK_INPUT_BYTES) reject(new Error('hook input is too large'))
      else chunks.push(chunk)
    })
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    process.stdin.on('error', reject)
  })
}
