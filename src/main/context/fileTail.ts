// 파일의 끝부분만 읽는다. (AI 대화 기록은 수십 MB일 수 있다)
import { open, stat } from 'node:fs/promises'

const TAIL_BYTES = 256 * 1024

export interface FoundFile {
  file: string
  size: number
  changedAt: number
}

export async function statOf(file: string): Promise<FoundFile | null> {
  const info = await stat(file).catch(() => null)
  return info?.isFile() ? { file, size: info.size, changedAt: info.mtimeMs } : null
}

export async function readTail({ file, size }: FoundFile, maxBytes = TAIL_BYTES): Promise<string> {
  const handle = await open(file, 'r').catch(() => null)
  if (!handle) return ''
  try {
    const length = Math.min(maxBytes, size)
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, size - length)
    return buffer.toString('utf8', 0, bytesRead)
  } catch {
    return ''
  } finally {
    await handle.close()
  }
}

export const isSameFile = (left: FoundFile | null, right: FoundFile | null): boolean =>
  left?.file === right?.file && left?.size === right?.size && left?.changedAt === right?.changedAt
