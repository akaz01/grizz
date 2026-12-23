import type { MultitermApi } from '../../shared/ipc'

declare global {
  interface Window {
    multiterm: MultitermApi
  }
}

export {}
