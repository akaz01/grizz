import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // mt.js: 탭 안에서 `mt`라고 치면 앱 실행 파일이 Node처럼 돌리는 작은 명령
        // claudeHook.js: 맥에서 Claude 지휘자·일꾼의 명령을 판정하는 hook
        // codexHook.js: Codex 지휘자의 셸 명령을 판정하는 hook (grizz-codex-hook(.cmd) 가 같은 방식으로 돌린다)
        input: { index: resolve('src/main/index.ts'), mt: resolve('src/cli/mt.ts'), codexHook: resolve('src/cli/codexHook.ts'), claudeHook: resolve('src/cli/claudeHook.ts') }
      }
    }
  },
  preload: {},
  renderer: {
    resolve: {
      alias: { '@renderer': resolve('src/renderer/src') }
    },
    plugins: [react()]
  }
})
