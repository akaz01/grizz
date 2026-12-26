// 맥(Apple 칩) 설치 파일(dmg) 만들기 (npm run dist:mac). 공통 설정은 electron-builder.yml에서 가져온다.
// 서명: Apple의 "Developer ID Application" 인증서가 키체인에 있으면 그것으로 서명한다. 없으면 이 컴퓨터에서 시험할 수 있는 임시 서명만 한다.
// 공증(notarize): APPLE_KEYCHAIN_PROFILE 등 인증 값이 환경 변수에 있을 때만 한다. (docs/release.md)
// 주의: Electron의 runAsNode 기능(fuse)을 끄면 안 된다. 명령 확인 장치와 mterm이 앱 실행 파일을 Node처럼 돌린다.
const { execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { load } = require('js-yaml')

const { win: _win, nsis: _nsis, ...base } = load(readFileSync(join(__dirname, 'electron-builder.yml'), 'utf8'))

const hasCertificate =
  Boolean(process.env.CSC_LINK) || execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' }).includes('Developer ID Application')
const canNotarize = hasCertificate && Boolean(process.env.APPLE_KEYCHAIN_PROFILE || process.env.APPLE_API_KEY || process.env.APPLE_ID)
// 배포용으로 만들 때: 서명이나 공증이 빠진 파일이 조용히 만들어지지 않게 멈춘다
if (process.env.GRIZZ_MAC_RELEASE && !canNotarize) throw new Error('배포용 맥 파일에는 Developer ID 인증서와 공증 값이 모두 있어야 해요. (docs/release.md)')
console.log(`맥 설치 파일: ${hasCertificate ? 'Developer ID로 서명' : '임시 서명 (다른 사람에게 줄 수 없음)'} · ${canNotarize ? '공증함' : '공증 안 함'}`)

/** 처음 쓸 때 맥이 띄우는 허락 창의 설명. 터미널 속 프로그램이 쓰는 것도 맥은 Grizz가 쓰는 것으로 본다. */
const FOLDER_REASON = '이 폴더에 있는 프로젝트를 열거나, 터미널에서 실행한 프로그램이 이 폴더를 쓰려고 해요. (To open projects here, or for a program running in the terminal.)'
const FOLDER_KEYS = ['NSDesktopFolder', 'NSDocumentsFolder', 'NSDownloadsFolder', 'NSRemovableVolumes', 'NSNetworkVolumes']

module.exports = {
  ...base,
  // 맥은 서명한 앱만 스스로 바꿀 수 있다. 받을 곳을 적지 않으면 앱이 업데이트를 켜지 않는다. (src/main/update/macUpdate.ts)
  publish: canNotarize ? base.publish : null,
  forceCodeSigning: canNotarize,
  files: [...base.files, '!node_modules/node-pty/{prebuilds/win32-*,prebuilds/darwin-x64,deps,third_party,src}/**'],
  extraResources: base.extraResources.map((entry) => (entry.to === 'whisper' ? { ...entry, filter: ['whisper-server'] } : entry)),
  mac: {
    // 가장자리에 맥의 여백을 둔 그림 (scripts/render-icons.cjs)
    icon: 'build/icon-mac.png',
    // Finder에 보이는 이름 (Windows는 소문자 그대로)
    executableName: 'Grizz',
    // 받아쓰기 엔진이 쓰는 계산 기능(Accelerate의 새 LAPACK)이 13.3부터 있다
    minimumSystemVersion: '13.3',
    category: 'public.app-category.developer-tools',
    // zip은 업데이트용이다 (앱이 스스로 바꿀 때 dmg가 아니라 zip을 받는다)
    target: (canNotarize ? ['dmg', 'zip'] : ['dmg']).map((target) => ({ target, arch: ['arm64'] })),
    artifactName: 'Grizz-${version}-${arch}.${ext}',
    ...(hasCertificate ? {} : { identity: '-' }),
    hardenedRuntime: hasCertificate,
    // 문서 보기 부품은 실행 파일이 아닌 자료 수백 개다. 하나씩 서명하지 않아도 앱 전체의 봉인에 들어간다 (하나씩 하면 몇 분이 더 걸린다)
    signIgnore: ['/Contents/Resources/(?:pdf|rhwp)/'],
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    notarize: canNotarize,
    extendInfo: {
      NSLocalNetworkUsageDescription: '터미널에서 실행한 프로그램이 같은 네트워크의 기기에 연결하려고 해요. (A program running in the terminal wants to reach devices on your network.)',
      ...Object.fromEntries(FOLDER_KEYS.map((key) => [`${key}UsageDescription`, FOLDER_REASON])),
      NSAppleEventsUsageDescription: '터미널에서 실행한 프로그램이 다른 앱을 쓰려고 해요. (A program running in the terminal wants to use another app.)',
      NSMicrophoneUsageDescription: '말로 입력할 때만 마이크를 써요. 소리는 이 맥 안에서만 글로 바꿔요. (Used only while you dictate. Audio stays on this Mac.)'
    }
  },
  dmg: { title: 'Grizz ${version}' }
}
