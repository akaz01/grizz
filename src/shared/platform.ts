// 지금 도는 컴퓨터가 맥인지. 운영체제마다 다르게 할 일은 이 값으로만 가른다. (메인·화면·mterm이 함께 쓴다)
// 화면에는 process가 없어서 브라우저가 알려 주는 이름을 본다.

export type HostPlatform = 'darwin' | 'win32'

export const HOST_PLATFORM: HostPlatform =
  typeof process !== 'undefined' && process.platform
    ? process.platform === 'win32'
      ? 'win32'
      : 'darwin'
    : (globalThis.navigator?.platform ?? '').startsWith('Mac')
      ? 'darwin'
      : 'win32'

export const IS_MAC = HOST_PLATFORM === 'darwin'

/**
 * 자동 수락을 쓸 수 있는지. 명령과 경로의 안전 판정이 아직 Windows 셸에 맞춰져 있어서,
 * 맥용 판정이 준비될 때까지 맥에서는 늘 묻는다.
 */
export const IS_AUTO_ACCEPT_READY = !IS_MAC

/** Orchestrator를 (터미널로든 채팅으로든) 띄울 수 있는지. 명령 확인 장치(hook)가 아직 PowerShell·cmd로만 만들어져 있다. */
export const IS_ORCHESTRATOR_READY = !IS_MAC
