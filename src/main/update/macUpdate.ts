// 맥은 서명한 앱만 스스로 새 버전으로 바꿀 수 있다. 그래서 서명해 만든 앱에만 업데이트를 받을 곳(app-update.yml)이 들어 있다. (electron-builder.mac.cjs)
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** 이 앱이 스스로 업데이트할 수 있는지. Windows 설치판은 늘 된다. */
export const canSelfUpdate = (isMac: boolean, resourcesPath: string): boolean => !isMac || existsSync(join(resourcesPath, 'app-update.yml'))
