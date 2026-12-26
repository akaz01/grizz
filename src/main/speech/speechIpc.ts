// 화면의 받아쓰기 요청(F2를 누르고 말한 녹음)을 받아 엔진에 넘긴다.
import { IS_MAC } from '../../shared/platform'
import { BrowserWindow, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import { IPC, type Result } from '../../shared/ipc'
import { SPEECH_MAX_SECONDS, SPEECH_MODEL_FILE, SPEECH_SAMPLE_RATE, type SpeechModelProgress, type SpeechModelStatus } from '../../shared/speech'
import { fromMainFrame } from '../ipcGuards'
import { isNearlySilent } from './audio'
import { t } from '../../shared/i18n'

export interface SpeechEngine {
  warm(): Promise<Result<null>>
  transcribe(samples: Int16Array): Promise<Result<string>>
}

/** 받아쓰기 모델 내려받기 (ModelDownloader) */
export interface SpeechModel {
  isInstalled(): boolean
  currentProgress(): SpeechModelProgress | null
  download(): Promise<Result<null>>
  cancel(): void
}

/** 내려받기 진행률을 모든 창에 알린다. */
export function broadcastModelProgress(progress: SpeechModelProgress | null): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC.speechModelProgress, progress)
  }
}

const notAllowed = (): Result<never> => ({ ok: false, error: t('허용되지 않은 요청이에요.') })
/** Windows 설정 › 개인 정보 및 보안 › 마이크, 맥은 시스템 설정 › 개인정보 보호 및 보안 › 마이크 (이 주소 하나만 연다: 화면이 다른 주소를 고를 수 없다) */
const MIC_SETTINGS_URL = IS_MAC ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone' : 'ms-settings:privacy-microphone'
const ENGINE_FILE = IS_MAC ? 'whisper-server' : 'whisper-server.exe'

/** 화면이 보낸 녹음이 맞는 모양(16비트, 비어 있지 않고 최대 길이 이하)인지 확인한다. */
export function toSamples(audio: unknown): Int16Array | null {
  if (!(audio instanceof Int16Array)) return null
  if (audio.length === 0 || audio.length > SPEECH_MAX_SECONDS * SPEECH_SAMPLE_RATE) return null
  return audio
}

export interface SpeechPathOptions {
  isPackaged: boolean
  /** 설치판의 resources 폴더 */
  resourcesPath: string
  /** 개발판: 빌드된 메인 코드 폴더 (out/main) */
  mainDir: string
  userDataDir: string
  /** 자동 시험에서만: 모델 파일 위치를 따로 정한다 */
  modelOverride?: string
}

/** 엔진은 설치판이면 resources/whisper, 개발판이면 저장소의 vendor/whisper. 모델은 사용자 데이터 폴더. */
export function speechPaths(options: SpeechPathOptions): { exePath: string; modelPath: string } {
  const engineDir = options.isPackaged
    ? join(options.resourcesPath, 'whisper')
    : join(options.mainDir, '..', '..', 'vendor', 'whisper')
  return {
    exePath: join(engineDir, ENGINE_FILE),
    modelPath: options.modelOverride ?? join(options.userDataDir, 'speech', SPEECH_MODEL_FILE)
  }
}

export function registerSpeechIpc(engine: SpeechEngine, model: SpeechModel, modelBytes: number): void {
  ipcMain.handle(IPC.speechModelStatus, (event): SpeechModelStatus | null =>
    fromMainFrame(event) ? { isInstalled: model.isInstalled(), progress: model.currentProgress(), bytes: modelBytes } : null
  )
  ipcMain.handle(IPC.speechModelDownload, (event) => (fromMainFrame(event) ? model.download() : notAllowed()))
  ipcMain.on(IPC.speechModelCancel, (event) => {
    if (fromMainFrame(event)) model.cancel()
  })
  ipcMain.on(IPC.speechOpenMicSettings, (event) => {
    if (fromMainFrame(event)) void shell.openExternal(MIC_SETTINGS_URL).catch(() => undefined)
  })

  ipcMain.handle(IPC.speechWarm, (event) => (fromMainFrame(event) ? engine.warm() : notAllowed()))

  ipcMain.handle(IPC.speechTranscribe, async (event, audio: unknown): Promise<Result<string>> => {
    if (!fromMainFrame(event)) return notAllowed()
    const samples = toSamples(audio)
    if (!samples) return { ok: false, error: t('녹음을 읽지 못했어요.') }
    // 말소리가 없으면 엔진을 돌리지 않는다. (조용할 때 없는 말을 지어내기 쉬움)
    if (isNearlySilent(samples)) return { ok: true, data: '' }
    return engine.transcribe(samples)
  })
}
