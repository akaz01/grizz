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
 * Gemini(agy)에게 Orchestrator·일꾼을 맡길 수 있는지. (보통 agy 탭은 어디서나 쓸 수 있다)
 * agy는 hook이 아니라 권한 규칙으로 묻게 하는데, 그 규칙이 맥에서도 그대로 지켜지는지 아직 실제로 확인하지 못했다.
 */
export const IS_AGY_ROLE_READY = !IS_MAC
