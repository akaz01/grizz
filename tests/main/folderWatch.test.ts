import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FolderWatch, LONGEST_WAIT_MS, QUIET_MS } from '../../src/main/files/folderWatch'

describe('바뀐 파일을 모아서 알리기', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  function setup() {
    const touched = vi.fn()
    const close = vi.fn()
    let change: (path: string | null) => void = () => {}
    let end = (): void => {}
    const start = vi.fn((_root: string, onChange: (path: string | null) => void, onEnd: () => void) => {
      change = onChange
      end = onEnd
      return { close }
    })
    return { watcher: new FolderWatch(touched, start), touched, close, start, change: (path: string | null) => change(path), end: () => end() }
  }

  it('조용해지면 한 번만 알리고, 볼 일이 없는 폴더는 알리지 않는다', () => {
    const { watcher, touched, change } = setup()
    watcher.follow('C:/shop')
    change('src\\a.ts')
    change('src\\a.ts')
    vi.advanceTimersByTime(QUIET_MS - 1)
    change('b.md')
    change('node_modules\\x\\i.js')
    change('.git\\index')
    expect(touched).not.toHaveBeenCalled()
    vi.advanceTimersByTime(QUIET_MS)
    expect(touched).toHaveBeenCalledExactlyOnceWith('C:/shop', ['src/a.ts', 'b.md'])
    change('.git\\index')
    vi.advanceTimersByTime(QUIET_MS * 2)
    expect(touched).toHaveBeenCalledTimes(1)
  })

  it('끊임없이 바뀌어도 가끔은 알린다', () => {
    const { watcher, touched, change } = setup()
    watcher.follow('C:/shop')
    for (let passed = 0; passed <= LONGEST_WAIT_MS; passed += 100) {
      change('server.log')
      vi.advanceTimersByTime(100)
    }
    expect(touched).toHaveBeenCalledTimes(1)
  })

  it('아주 많이 바뀌면 하나하나 적지 않는다', () => {
    const { watcher, touched, change } = setup()
    watcher.follow('C:/shop')
    for (let index = 0; index < 500; index++) change(`f${index}.ts`)
    vi.advanceTimersByTime(QUIET_MS)
    expect(touched).toHaveBeenCalledWith('C:/shop', null)
  })

  it('한 번에 한 폴더만 지켜보고, 그만두면 알리지 않는다', () => {
    const { watcher, touched, close, start, change } = setup()
    watcher.follow('C:/shop')
    watcher.follow('C:/shop')
    expect(start).toHaveBeenCalledTimes(1)
    change('a.ts')
    watcher.follow('C:/blog')
    expect(close).toHaveBeenCalledTimes(1)
    watcher.follow(null)
    vi.advanceTimersByTime(QUIET_MS)
    expect([close.mock.calls.length, touched.mock.calls.length]).toEqual([2, 0])
  })

  it('지켜보기가 끊기면, 다음에 같은 폴더를 다시 지켜본다', () => {
    const { watcher, start, close, end } = setup()
    watcher.follow('C:/shop')
    end()
    expect(close).toHaveBeenCalledTimes(1)
    watcher.follow('C:/shop')
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('지켜볼 수 없는 폴더여도 오류를 내지 않는다', () => {
    const watcher = new FolderWatch(vi.fn(), () => {
      throw new Error('EPERM')
    })
    expect(() => watcher.follow('C:/locked')).not.toThrow()
  })
})

it('폴더를 옮기고 같은 이름으로 새로 만들면 새 폴더를 지켜본다', async () => {
  const base = mkdtempSync(join(tmpdir(), 'grizz-watch-'))
  const root = join(base, 'shop')
  mkdirSync(root)
  const touched = vi.fn()
  const watcher = new FolderWatch(touched)
  try {
    watcher.follow(root)
    renameSync(root, join(base, 'old'))
    mkdirSync(root)
    watcher.follow(root)
    await new Promise((resolve) => setTimeout(resolve, 100))
    writeFileSync(join(root, 'new.md'), 'hi')
    await vi.waitFor(() => expect(touched.mock.calls.flatMap(([, paths]) => paths ?? [])).toContain('new.md'), { timeout: 5000 })
  } finally {
    watcher.stop()
    rmSync(base, { recursive: true, force: true })
  }
})

it('실제 폴더에서 바뀐 파일을 알린다', async () => {
  const root = mkdtempSync(join(tmpdir(), 'grizz-watch-'))
  mkdirSync(join(root, 'src'))
  const touched = vi.fn()
  const watcher = new FolderWatch(touched)
  try {
    watcher.follow(root)
    await new Promise((resolve) => setTimeout(resolve, 100))
    writeFileSync(join(root, 'src', '새 글.md'), 'hi')
    await vi.waitFor(() => expect(touched.mock.calls.flatMap(([, paths]) => paths ?? [])).toContain('src/새 글.md'), { timeout: 5000 })
  } finally {
    watcher.stop()
    rmSync(root, { recursive: true, force: true })
  }
})
