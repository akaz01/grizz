// 맥: node-pty 꾸러미의 spawn-helper에는 실행 권한이 빠져 있어 터미널이 뜨지 않는다. (posix_spawnp failed) npm 설치 뒤에 권한을 준다.
const { chmodSync, existsSync } = require('node:fs')
const { join } = require('node:path')

if (process.platform === 'darwin') {
  for (const arch of ['arm64', 'x64']) {
    const helper = join(__dirname, '..', 'node_modules', 'node-pty', 'prebuilds', `darwin-${arch}`, 'spawn-helper')
    if (existsSync(helper)) chmodSync(helper, 0o755)
  }
}
