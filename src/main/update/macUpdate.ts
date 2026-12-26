// 맥은 서명한 앱만 스스로 새 버전으로 바꿀 수 있다. 그래서 서명해 만든 앱에만 업데이트를 받을 곳(app-update.yml)이 들어 있다. (electron-builder.mac.cjs)
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** 맥이 새 버전을 풀고 서명을 확인해 바꾸는 데 기다리는 한도. 이보다 일찍 끄면 바뀌지 않은 채 꺼진다. */
export const MAC_INSTALL_LIMIT_MS = 5 * 60_000

/** 읽기만 되는 곳에서 켰는지: 설치하지 않고 dmg에서 바로 켰거나, 맥이 임시 자리로 옮겨 켰다(AppTranslocation). 이때는 새 버전으로 바꿀 수 없다. */
const isReadOnlyPlace = (path: string): boolean => path.startsWith('/Volumes/') || path.includes('/AppTranslocation/')

/** 이 앱이 스스로 업데이트할 수 있는지. Windows 설치판은 늘 된다. */
export const canSelfUpdate = (isMac: boolean, resourcesPath: string): boolean =>
  !isMac || (!isReadOnlyPlace(resourcesPath) && existsSync(join(resourcesPath, 'app-update.yml')))
