// 맥(Apple 칩)의 받아쓰기 엔진을 만들어 vendor/whisper에 둔다: npm run fetch:whisper
// whisper.cpp는 맥용 완성 파일을 주지 않는다. Windows용(fetch-whisper.cjs)과 같은 버전의 소스를 받아 만든다.
// 정해 둔 소스의 지문(sha256)과 다르면 쓰지 않는다. Xcode 명령줄 도구와 cmake가 필요하다. (cmake 위치는 CMAKE로 줄 수 있다)
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

/** 배포본 b5907의 커밋 */
const COMMIT = '5eaee0cc9024eb9e9a99469199920c8b7f5cb9ec'
const URL = `https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/${COMMIT}`
const SHA256 = '2779bca626cadd18674fdd41ffa73e4fbf2dd90df5977d96fd36c97c1c9b68c9'
const TARGET = join(__dirname, '..', 'vendor', 'whisper')
const OPTIONS = [
  '-DCMAKE_BUILD_TYPE=Release',
  // 파일 하나로: 함께 둘 라이브러리가 없게 한다
  '-DBUILD_SHARED_LIBS=OFF',
  '-DGGML_METAL_EMBED_LIBRARY=ON',
  // 만드는 맥의 칩에 맞추지 않는다: M1에서도 돌아야 한다
  '-DGGML_NATIVE=OFF',
  '-DGGML_CPU_ARM_ARCH=armv8.2-a+dotprod+fp16',
  '-DCMAKE_OSX_ARCHITECTURES=arm64',
  '-DCMAKE_OSX_DEPLOYMENT_TARGET=13.0',
  '-DWHISPER_BUILD_TESTS=OFF'
]

async function main() {
  const response = await fetch(URL)
  if (!response.ok) throw new Error(`could not download ${URL}: HTTP ${response.status}`)
  const archive = Buffer.from(await response.arrayBuffer())
  const actual = createHash('sha256').update(archive).digest('hex')
  if (actual !== SHA256) throw new Error(`checksum mismatch for ${URL}: expected ${SHA256}, got ${actual}`)
  const temp = mkdtempSync(join(tmpdir(), 'grizz-whisper-'))
  try {
    writeFileSync(join(temp, 'whisper.tgz'), archive)
    execFileSync('/usr/bin/tar', ['-xzf', 'whisper.tgz'], { cwd: temp })
    const source = join(temp, `whisper.cpp-${COMMIT}`)
    const cmake = process.env.CMAKE || 'cmake'
    execFileSync(cmake, ['-B', 'build', ...OPTIONS], { cwd: source, stdio: 'inherit' })
    execFileSync(cmake, ['--build', 'build', '--target', 'whisper-server', '-j', '6'], { cwd: source, stdio: 'inherit' })
    mkdirSync(TARGET, { recursive: true })
    const engine = join(TARGET, 'whisper-server')
    copyFileSync(join(source, 'build', 'bin', 'whisper-server'), engine)
    chmodSync(engine, 0o755)
    process.stdout.write(`whisper.cpp (${COMMIT.slice(0, 7)}) is ready in ${TARGET}\n`)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
})
