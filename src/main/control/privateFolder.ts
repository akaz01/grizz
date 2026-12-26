// 앱이 프로젝트 안에 만드는 폴더(.multiterm)를 본인만 볼 수 있게 한다. (맥. Windows는 폴더의 권한을 이어받는다)
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { IS_MAC } from '../../shared/platform'

const PRIVATE_MODE = 0o700
const OTHERS = 0o077

/** 전에 넓은 권한으로 만든 폴더를 좁힌다. 링크거나 남의 폴더거나 없으면 그대로 둔다. */
export async function keepPrivate(folder: string): Promise<void> {
  if (!IS_MAC) return
  try {
    const handle = await open(folder, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY)
    try {
      const info = await handle.stat()
      if (info.uid === process.getuid?.() && (info.mode & OTHERS) !== 0) await handle.chmod(PRIVATE_MODE)
    } finally {
      await handle.close()
    }
  } catch {
    // 아직 없거나 링크다
  }
}
