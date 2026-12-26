import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  OUTPUT_HIGH_WATER,
  OUTPUT_LOW_WATER,
  PtyManager,
  type PtyLike,
  type SpawnFn
} from '../../src/main/pty/ptyManager'
import type { ShellEnvironment } from '../../src/main/pty/shell'

class FakePty implements PtyLike {
  pid = 4242
  written: string[] = []
  size = { cols: 0, rows: 0 }
  killed = false
  private dataListener: ((data: string) => void) | null = null
  private exitListener: ((e: { exitCode: number }) => void) | null = null

  onData(listener: (data: string) => void) {
    this.dataListener = listener
    return { dispose: () => (this.dataListener = null) }
  }
  onExit(listener: (e: { exitCode: number }) => void) {
    this.exitListener = listener
    return { dispose: () => (this.exitListener = null) }
  }
  write(data: string) {
    this.written.push(data)
  }
  resize(cols: number, rows: number) {
    this.size = { cols, rows }
  }
  kill() {
    this.killed = true
  }
  paused = false
  pause() {
    this.paused = true
  }
  resume() {
    this.paused = false
  }
  emitData(data: string) {
    this.dataListener?.(data)
  }
  emitExit(exitCode: number) {
    this.exitListener?.({ exitCode })
  }
}

const shellEnv: ShellEnvironment = {
  findExecutable: () => null,
  fileExists: (path) => path === 'C:\\Program Files\\Git\\bin\\bash.exe'
}

describe('PtyManager', () => {
  let fake: FakePty
  let spawn: Mock<SpawnFn>
  let onData: Mock<(id: string, data: string) => void>
  let onExit: Mock<(id: string, exitCode: number) => void>
  let manager: PtyManager

  beforeEach(() => {
    vi.useFakeTimers()
    fake = new FakePty()
    spawn = vi.fn<SpawnFn>(() => fake)
    onData = vi.fn()
    onExit = vi.fn()
    manager = new PtyManager({
      spawn,
      shellEnv,
      isDirectory: async (path) => path === 'C:\\projects\\shop',
      onData,
      onExit,
      flushIntervalMs: 10
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const request = { cwd: 'C:\\projects\\shop', cols: 80, rows: 24 }

  it('지정한 폴더에서 셸을 시작하고 번호를 돌려준다', async () => {
    const result = await manager.create({ ...request, shell: 'powershell' })
    expect(result).toEqual({ ok: true, data: { id: 'pty-1', pid: 4242 } })
    expect(spawn).toHaveBeenCalledWith(
      'powershell.exe',
      ['-NoLogo'],
      expect.objectContaining({ cwd: 'C:\\projects\\shop', cols: 80, rows: 24 })
    )
  })

  it('앱 내부용 환경 변수는 셸로 넘기지 않고, 셸에 필요한 값은 더한다', async () => {
    vi.stubEnv('MULTITERM_E2E', '1')
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    await manager.create({ ...request, shell: 'gitbash', command: 'claude' })
    const env = spawn.mock.calls[0][2].env
    expect(env.MULTITERM_E2E).toBeUndefined()
    expect(env.ELECTRON_RENDERER_URL).toBeUndefined()
    expect(env.MULTITERM_COMMAND).toBe('claude')
    expect(env.COLORTERM).toBe('truecolor')
    vi.unstubAllEnvs()
  })

  it('없는 폴더면 셸을 만들지 않고 쉬운 안내를 돌려준다', async () => {
    const result = await manager.create({ ...request, cwd: 'C:\\없는폴더' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('폴더')
    expect(spawn).not.toHaveBeenCalled()
  })

  it('셸 실행이 실패하면 오류를 안내 문장으로 바꾼다', async () => {
    spawn.mockImplementation(() => {
      throw new Error('spawn failed')
    })
    const result = await manager.create(request)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('셸을 시작하지 못했어요')
  })

  it('잘게 나뉜 출력을 모아서 한 번에 보낸다', async () => {
    await manager.create(request)
    fake.emitData('안')
    fake.emitData('녕')
    expect(onData).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10)
    expect(onData).toHaveBeenCalledTimes(1)
    expect(onData).toHaveBeenCalledWith('pty-1', '안녕')
  })

  it('셸이 끝나면 남은 출력을 먼저 보내고 종료를 알린다', async () => {
    await manager.create(request)
    fake.emitData('bye')
    fake.emitExit(0)
    expect(onData).toHaveBeenCalledWith('pty-1', 'bye')
    expect(onExit).toHaveBeenCalledWith('pty-1', 0)
    expect(manager.size).toBe(0)
  })

  it('입력과 크기 변경을 해당 셸에 전달한다', async () => {
    await manager.create(request)
    expect(manager.write('pty-1', 'ls\r')).toBe(true)
    expect(manager.resize('pty-1', 120, 40)).toBe(true)
    expect(fake.written).toEqual(['ls\r'])
    expect(fake.size).toEqual({ cols: 120, rows: 40 })
  })

  it('없는 셸 번호로 보낸 입력은 무시한다', () => {
    expect(manager.write('pty-99', 'x')).toBe(false)
    expect(manager.resize('pty-99', 10, 10)).toBe(false)
  })

  it('직접 종료한 셸은 늦게 온 출력과 종료 알림을 보내지 않는다', async () => {
    await manager.create(request)
    fake.emitData('남은 출력')
    manager.kill('pty-1')
    fake.emitData('늦은 출력')
    fake.emitExit(1)
    vi.advanceTimersByTime(50)
    expect(fake.killed).toBe(true)
    expect(onData).not.toHaveBeenCalled()
    expect(onExit).not.toHaveBeenCalled()
  })

  it('killAll은 모든 셸에 종료를 보내고, 실제로 끝날 때까지 기다린다', async () => {
    await manager.create(request)
    let finished = false
    const done = manager.killAll(2000).then(() => (finished = true))
    expect(fake.killed).toBe(true)
    expect(manager.size).toBe(0)
    await vi.advanceTimersByTimeAsync(100)
    expect(finished).toBe(false)
    fake.emitExit(0)
    await done
    expect(finished).toBe(true)
  })

  it('화면이 출력을 따라가지 못하면 셸을 잠깐 멈추고, 처리했다는 알림이 오면 다시 푼다', async () => {
    await manager.create(request)
    const big = 'x'.repeat(OUTPUT_HIGH_WATER + 1)
    fake.emitData(big) // 한 번에 많이 오면 바로 보낸다
    expect(onData).toHaveBeenCalled()
    expect(fake.paused).toBe(true)

    manager.ack('pty-1', big.length - OUTPUT_LOW_WATER)
    expect(fake.paused).toBe(true) // 아직 기준만큼 밀려 있음
    manager.ack('pty-1', 1)
    expect(fake.paused).toBe(false)
  })

  it('처리 알림이 와도 멈추지 않았던 셸은 그대로 둔다', async () => {
    await manager.create(request)
    fake.emitData('작은 출력')
    vi.advanceTimersByTime(10)
    manager.ack('pty-1', 5)
    expect(fake.paused).toBe(false)
    expect(manager.ack('pty-99', 5)).toBe(false)
  })

  it('killAll은 셸이 끝나지 않아도 시간 제한이 지나면 끝난다', async () => {
    await manager.create(request)
    const done = manager.killAll(2000)
    await vi.advanceTimersByTimeAsync(2000)
    await expect(done).resolves.toBeUndefined()
  })

  it('killAndWait는 그 셸 하나를 끝내고 실제로 끝날 때까지 기다린다 (시간 제한도 있다)', async () => {
    await manager.create(request)
    let finished = false
    const done = manager.killAndWait('pty-1', 2000).then(() => (finished = true))
    expect(fake.killed).toBe(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(finished).toBe(false)
    fake.emitExit(0)
    await done
    expect(finished).toBe(true)
    // 없는 셸이면 바로 끝난다.
    await expect(manager.killAndWait('pty-99')).resolves.toBeUndefined()
  })
})
