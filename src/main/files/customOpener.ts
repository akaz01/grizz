// 맥은 파일마다 여는 앱을 따로 정해 둘 수 있다. 이름은 .txt인데 터미널로 열려 실행되는 문서를 가려낸다.
import { execFile } from 'node:child_process'

const TIMEOUT_MS = 3_000
const OPEN_WITH = 'com.apple.LaunchServices.OpenWith'

/** 여는 앱을 따로 정해 둔 파일인지. 알 수 없으면 그렇다고 본다. (열지 않고 Finder에서 보게) */
export function hasCustomOpener(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('/usr/bin/xattr', [path], { timeout: TIMEOUT_MS }, (error, stdout) => resolve(error !== null || stdout.split('\n').includes(OPEN_WITH)))
  })
}
