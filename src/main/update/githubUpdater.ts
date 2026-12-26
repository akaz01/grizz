// 새 버전을 찾아 받고 설치하는 실제 도구 (electron-updater). 받을 곳은 electron-builder.yml의 publish가 정한다.
// 켤 때 메모리를 쓰지 않도록 처음 확인할 때만 불러온다.
import { existsSync } from 'node:fs'
import { app } from 'electron'
import type { AppUpdater } from 'electron-updater'
import { IS_MAC } from '../../shared/platform'
import { stallGuard } from './stallGuard'
import type { Updater } from './updateManager'

/** 연결은 살아 있는데 이만큼 아무 소식이 없으면 끊는다. (라이브러리의 시간 제한은 Electron 통신에서 작동하지 않는다) */
const STALL_LIMIT_MS = 60_000

type UpdaterModule = typeof import('electron-updater')

interface Loaded {
  autoUpdater: AppUpdater
  CancellationToken: UpdaterModule['CancellationToken']
}

async function loadUpdater(): Promise<Loaded> {
  const module = (await import('electron-updater')) as UpdaterModule & { default?: UpdaterModule }
  const { autoUpdater, CancellationToken } = module.default ?? module
  autoUpdater.logger = null
  // 받는 때와 바꾸는 때는 UpdateManager가 정한다. (끌 때 몰래 설치하면 Windows 종료와 겹쳐 앱이 반쯤 지워질 수 있다)
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false
  // 오류는 아래 약속이 돌려준다. 듣는 곳이 없으면 앱이 멈추므로 받아만 둔다.
  autoUpdater.on('error', () => {})
  return { autoUpdater, CancellationToken }
}

export function createGithubUpdater(): Updater {
  let loading: Promise<Loaded> | null = null
  let loaded: AppUpdater | null = null
  let installer: string | null = null
  const load = async (): Promise<Loaded> => {
    loading ??= loadUpdater()
    const result = await loading
    loaded = result.autoUpdater
    return result
  }
  return {
    async check() {
      const { autoUpdater } = await load()
      const guard = stallGuard(STALL_LIMIT_MS, () => void autoUpdater.netSession.closeAllConnections())
      const found = await guard.watch(autoUpdater.checkForUpdates())
      return found?.isUpdateAvailable ? found.updateInfo.version : null
    },
    async download() {
      const { autoUpdater, CancellationToken } = await load()
      const token = new CancellationToken()
      const guard = stallGuard(STALL_LIMIT_MS, () => token.cancel())
      autoUpdater.on('download-progress', guard.alive)
      try {
        const [file] = await guard.watch(autoUpdater.downloadUpdate(token))
        installer = file ?? null
      } finally {
        autoUpdater.off('download-progress', guard.alive)
      }
    },
    isDownloaded: () => installer !== null && existsSync(installer),
    // 창 없이 설치하고, 끝나면 다시 켠다
    install: () => {
      // 맥은 이때부터 새 버전을 풀고 서명을 확인한다. 실패하면 꺼진 채 남지 않게 지금 버전을 다시 켠다.
      if (IS_MAC) {
        loaded?.once('error', () => {
          app.relaunch()
          app.exit(0)
        })
      }
      loaded?.quitAndInstall(true, true)
    }
  }
}
