// 받아쓰기 엔진(whisper.cpp 공식 Windows 배포본, OpenBLAS 포함)을 받아 vendor/whisper에 둔다: npm run fetch:whisper
// 정해 둔 배포본의 지문(sha256)과 다르면 쓰지 않는다. 버전을 올릴 때는 아래 세 값과 licenses를 함께 고친다.
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const TAG = 'b5907'
const URL = `https://github.com/ggml-org/whisper.cpp/releases/download/${TAG}/whisper-blas-bin-x64.zip`
const SHA256 = '98a4691eb23a3a2afe91b0773bea5b2b4bcd5e7432a49e588724e84268711f11'
/** 앱이 쓰는 것만 둔다 (배포본에는 쓰지 않는 다른 프로그램도 들어 있다) */
const WANTED = /^(whisper-server\.exe|whisper\.dll|ggml(-[a-z0-9-]+)?\.dll|libopenblas\.dll)$/
const TARGET = join(__dirname, '..', 'vendor', 'whisper')

function filesIn(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && WANTED.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
}

async function main() {
  const response = await fetch(URL)
  if (!response.ok) throw new Error(`could not download ${URL}: HTTP ${response.status}`)
  const zip = Buffer.from(await response.arrayBuffer())
  const actual = createHash('sha256').update(zip).digest('hex')
  if (actual !== SHA256) throw new Error(`checksum mismatch for ${URL}: expected ${SHA256}, got ${actual}`)
  const temp = mkdtempSync(join(tmpdir(), 'grizz-whisper-'))
  try {
    const archive = join(temp, 'whisper.zip')
    writeFileSync(archive, zip)
    execFileSync(join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe'), ['-xf', archive, '-C', temp])
    const files = filesIn(temp)
    if (!files.some((file) => file.endsWith('whisper-server.exe'))) throw new Error('whisper-server.exe is not in the archive')
    mkdirSync(TARGET, { recursive: true })
    for (const file of files) copyFileSync(file, join(TARGET, file.split(/[\\/]/).at(-1)))
    process.stdout.write(`whisper.cpp ${TAG}: ${files.length} files in vendor/whisper\n`)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

if (process.platform === 'darwin') require('./build-whisper-mac.cjs')
else {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  })
}
