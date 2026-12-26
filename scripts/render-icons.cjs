// build/icon.svg 로 앱 아이콘 파일들을 만든다. 실행: npx electron scripts/render-icons.cjs
// 만드는 파일: build/icon.png (1024), build/icon.ico (16~256, Windows 설치 파일·실행 파일용), docs/brand/icon-*.png
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const SVG_FILE = path.join(root, 'build', 'icon.svg')
const MASTER_SIZE = 1024
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
/** 맥 아이콘: 그림을 이 비율로 줄여 가장자리에 여백을 둔다 (Apple의 틀은 1024 가운데 824, 우리 그림은 960) */
const MAC_SCALE = 824 / 960
const BRAND_SIZES = [16, 32, 64, 256]

/** PNG 여러 장을 Windows 아이콘(.ico) 하나로 묶는다. (PNG를 그대로 담는 형식) */
function packIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // 1 = 아이콘
  header.writeUInt16LE(images.length, 4)
  let offset = 6 + 16 * images.length
  const entries = images.map(({ size, png }) => {
    const entry = Buffer.alloc(16)
    entry.writeUInt8(size >= 256 ? 0 : size, 0) // 0은 256을 뜻한다
    entry.writeUInt8(size >= 256 ? 0 : size, 1)
    entry.writeUInt16LE(1, 4) // 색 평면
    entry.writeUInt16LE(32, 6) // 픽셀당 비트
    entry.writeUInt32LE(png.length, 8)
    entry.writeUInt32LE(offset, 12)
    offset += png.length
    return entry
  })
  return Buffer.concat([header, ...entries, ...images.map(({ png }) => png)])
}

async function renderMaster(scale = 1) {
  const svg = fs.readFileSync(SVG_FILE).toString('base64')
  const win = new BrowserWindow({
    show: false,
    width: MASTER_SIZE,
    height: MASTER_SIZE,
    frame: false,
    transparent: true,
    useContentSize: true,
    webPreferences: { offscreen: true }
  })
  const html = `<html><body style="margin:0;background:transparent;overflow:hidden">
    <img id="icon" src="data:image/svg+xml;base64,${svg}" width="${MASTER_SIZE}" height="${MASTER_SIZE}" style="display:block;transform:scale(${scale})">
  </body></html>`
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  // 그림을 다 읽고 화면에 두 번 그릴 때까지 기다린다. (바로 찍으면 빈 화면이 찍힌다)
  await win.webContents.executeJavaScript(
    'document.getElementById("icon").decode().then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))'
  )
  // 새로 그려진 화면을 받는다. (capturePage는 이 방식의 창에서 실패할 때가 있다)
  const painted = new Promise((resolve) => win.webContents.once('paint', (_event, _dirty, frame) => resolve(frame)))
  win.webContents.invalidate()
  const image = await painted
  win.destroy()
  // 둥근 사각형 밖(왼쪽 위 모서리)은 투명하고 가운데는 칠해져 있어야 한다. 아니면 빈 화면을 찍은 것이다.
  const { width, height } = image.getSize()
  const pixels = image.toBitmap()
  if (pixels[3] !== 0 || pixels[(Math.floor(height / 2) * width + Math.floor(width / 2)) * 4 + 3] !== 255) throw new Error('the icon was not painted')
  // 화면 배율(DPI) 때문에 크게 찍혔을 수 있어 정확한 크기로 맞춘다.
  return image.resize({ width: MASTER_SIZE, height: MASTER_SIZE, quality: 'best' })
}

app.disableHardwareAcceleration()
// 화면 배율(DPI)과 상관없이 1배로 그린다. (배율이 섞이면 아이콘 가장자리가 잘린다)
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.whenReady().then(async () => {
  try {
    if (process.platform === 'darwin') {
      fs.writeFileSync(path.join(root, 'build', 'icon-mac.png'), (await renderMaster(MAC_SCALE)).toPNG())
      return app.exit(0) // 다른 파일은 Windows에서 만든 것을 그대로 둔다
    }
    const master = await renderMaster()
    const pngOf = (size) => master.resize({ width: size, height: size, quality: 'best' }).toPNG()
    fs.writeFileSync(path.join(root, 'build', 'icon.png'), master.toPNG())
    fs.writeFileSync(path.join(root, 'build', 'icon.ico'), packIco(ICO_SIZES.map((size) => ({ size, png: pngOf(size) }))))
    fs.mkdirSync(path.join(root, 'docs', 'brand'), { recursive: true })
    for (const size of BRAND_SIZES) fs.writeFileSync(path.join(root, 'docs', 'brand', `icon-${size}.png`), pngOf(size))
    process.stdout.write('icons written\n')
    app.exit(0)
  } catch (error) {
    process.stderr.write(`${error.stack ?? error}\n`)
    app.exit(1)
  }
})
