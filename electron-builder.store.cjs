// Microsoft Store에 올릴 꾸러미(appx) 만들기 (npm run dist:store). 설치판과 같은 내용이고 포장만 다르다.
// 서명은 하지 않는다: Store가 심사한 뒤 서명한다.
// 꾸러미 번호: Store는 0으로 시작하는 번호를 받지 않는다(넷째 자리는 늘 0). 앱에 보이는 번호는 그대로 두고 꾸러미만 첫 자리를 하나 올린다.
// (0.1.0 → 1.1.0.0, 나중의 1.0.0 → 2.0.0.0 이라 늘 커진다)
// 아래 세 값은 Partner Center에서 앱 이름을 예약하면 나온다(제품 ID 페이지). 하나도 주지 않으면 시험용 값으로 만든다. (Store에는 올릴 수 없다)
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { load } = require('js-yaml')

const base = load(readFileSync(join(__dirname, 'electron-builder.yml'), 'utf8'))

const [major, minor, patch] = require('./package.json').version.split('.').map(Number)
const storeVersion = `${major + 1}.${minor}.${patch}.0`

const IDENTITY = ['GRIZZ_STORE_IDENTITY', 'GRIZZ_STORE_PUBLISHER', 'GRIZZ_STORE_PUBLISHER_NAME']
const given = IDENTITY.map((name) => process.env[name]?.trim()).filter(Boolean)
if (given.length > 0 && given.length < IDENTITY.length) throw new Error(`Store 꾸러미에는 ${IDENTITY.join(', ')} 세 값이 모두 있어야 해요.`)
const [identityName, publisher, publisherDisplayName] = given.length > 0 ? given : ['GrizzStoreTest', 'CN=GrizzStoreTest', 'Grizz Store Test']
console.log(`Store 꾸러미: ${identityName} · ${publisherDisplayName} · ${storeVersion}${given.length > 0 ? '' : ' (시험용)'}`)

/** 다 만들어진 포장 설명서의 번호만 바꾼다 */
function useStoreVersion(manifestPath) {
  const text = readFileSync(manifestPath, 'utf8')
  const changed = text.replace(/(<Identity\b[^>]*?\bVersion=")[^"]*(")/, `$1${storeVersion}$2`)
  if (changed === text) throw new Error('Store 꾸러미의 번호를 적을 자리를 찾지 못했어요.')
  writeFileSync(manifestPath, changed)
}

module.exports = {
  ...base,
  appxManifestCreated: useStoreVersion,
  // Store판은 스스로 업데이트하지 않는다
  publish: null,
  win: { ...base.win, target: [{ target: 'appx', arch: ['x64'] }] },
  appx: {
    identityName,
    publisher,
    publisherDisplayName,
    applicationId: 'Grizz',
    displayName: 'Grizz',
    backgroundColor: 'transparent',
    languages: ['ko-KR', 'en-US'],
    // runFullTrust: 셸을 띄우는 데 필요하다. AppData 가두기를 푸는 권한(unvirtualizedResources)은 쓰지 않는다
    capabilities: ['runFullTrust', 'internetClient', 'microphone'],
    minVersion: '10.0.22000.0',
    maxVersionTested: '10.0.26100.0',
    artifactName: 'Grizz-Store-${version}.${ext}'
  }
}
