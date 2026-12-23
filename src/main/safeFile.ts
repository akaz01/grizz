// 사용자의 글이 담긴 작은 파일을 잃지 않게 읽고 쓴다. (백신 등이 잠깐 잡고 있어도 다시 시도한다)
import { open, readFile, rename } from 'node:fs/promises'

const WRITE_ATTEMPTS = 3
const WRITE_RETRY_MS = 150

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const errorCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : undefined

/** 파일이 없으면 null. 있는데 두 번 다 못 읽으면 오류를 던진다. (없는 것과 헷갈려 덮어쓰지 않게) */
export async function readWithRetry(filePath: string, retryDelayMs: number): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    await wait(retryDelayMs)
    return readFile(filePath, 'utf8')
  }
}

/** 세 번까지 써 본다. 그래도 안 되면 마지막 오류를 던진다. */
export async function writeWithRetry(filePath: string, text: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await writeAtomically(filePath, text)
    } catch (error) {
      if (attempt === WRITE_ATTEMPTS) throw error
      await wait(WRITE_RETRY_MS)
    }
  }
}

/** 임시 파일에 다 쓰고 디스크에 확실히 기록한 뒤 바꿔치기한다. (도중에 꺼져도 원래 파일이 남음) */
async function writeAtomically(filePath: string, text: string): Promise<void> {
  const temp = `${filePath}.tmp`
  const handle = await open(temp, 'w')
  try {
    await handle.writeFile(text, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
  await rename(temp, filePath)
}
