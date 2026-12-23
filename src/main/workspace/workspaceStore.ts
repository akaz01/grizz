// 프로젝트·탭 목록을 들고 있고, 바뀌면 파일(workspace.json)에 저장한다.
// 원칙: 사용자의 목록을 실수로 빈 목록으로 덮어쓰는 일이 절대 없게 한다.
import { copyFile, rename } from 'node:fs/promises'
import type { Result } from '../../shared/ipc'
import { EMPTY_WORKSPACE, type WorkspaceState } from '../../shared/workspace'
import { readWithRetry, writeWithRetry } from '../safeFile'
import { parseWorkspaceReport } from './workspaceModel'
import { t } from '../../shared/i18n'

export interface WorkspaceStoreOptions {
  /** 연달아 바뀔 때 묶어서 저장하기 위한 대기 시간 */
  saveDelayMs?: number
  /** 읽기에 실패했을 때 다시 시도하기 전 대기 시간 */
  readRetryDelayMs?: number
}

interface LoadResult {
  state: WorkspaceState
  /** true면 이번 실행에서는 파일에 쓰지 않는다. (원래 파일을 지키기 위해) */
  readOnly: boolean
  warning: string | null
}

const DEFAULT_SAVE_DELAY_MS = 300
const DEFAULT_READ_RETRY_MS = 300

async function load(filePath: string, retryDelayMs: number): Promise<LoadResult> {
  let text: string | null
  try {
    text = await readWithRetry(filePath, retryDelayMs)
  } catch {
    return {
      state: EMPTY_WORKSPACE,
      readOnly: true,
      warning: t('저장된 프로젝트 목록을 읽지 못했어요. 목록을 지키기 위해 이번에는 변경 내용을 저장하지 않아요. 앱을 다시 켜 주세요.')
    }
  }
  if (text === null) return { state: EMPTY_WORKSPACE, readOnly: false, warning: null } // 처음 실행

  const stamp = Date.now()
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    await rename(filePath, `${filePath}.broken-${stamp}`).catch(() => undefined)
    return {
      state: EMPTY_WORKSPACE,
      readOnly: false,
      warning: t('프로젝트 목록 파일이 망가져서 새로 시작해요. 이전 파일은 따로 보관해 두었어요.')
    }
  }

  const report = parseWorkspaceReport(raw)
  if (!report.isLossy) return { state: report.state, readOnly: false, warning: null }
  // 버리거나 고친 항목이 있으면, 덮어쓰기 전에 원본을 백업해 둔다.
  await copyFile(filePath, `${filePath}.bak-${stamp}`).catch(() => undefined)
  const isEmpty = report.state.projects.length === 0
  return {
    state: report.state,
    readOnly: false,
    warning: isEmpty ? t('프로젝트 목록 파일을 읽을 수 없어 새로 시작해요. 이전 파일은 백업해 두었어요.') : null
  }
}

export class WorkspaceStore {
  private timer: ReturnType<typeof setTimeout> | null = null
  private writing: Promise<void> = Promise.resolve()
  /** 아직 파일에 쓰지 못한 변경이 있음 */
  private dirty = false
  /** 종료가 시작되면 변경을 기다리지 않고 바로 쓴다. */
  private closing = false

  private constructor(
    private readonly filePath: string,
    private state: WorkspaceState,
    private readonly saveDelayMs: number,
    readonly isReadOnly: boolean,
    readonly loadWarning: string | null
  ) {}

  static async open(filePath: string, options: WorkspaceStoreOptions = {}): Promise<WorkspaceStore> {
    const loaded = await load(filePath, options.readRetryDelayMs ?? DEFAULT_READ_RETRY_MS)
    return new WorkspaceStore(
      filePath,
      loaded.state,
      options.saveDelayMs ?? DEFAULT_SAVE_DELAY_MS,
      loaded.readOnly,
      loaded.warning
    )
  }

  get(): WorkspaceState {
    return this.state
  }

  /** 규칙 함수로 상태를 바꾼다. 성공하면 저장을 예약한다. */
  update(change: (state: WorkspaceState) => Result<WorkspaceState>): Result<WorkspaceState> {
    const result = change(this.state)
    if (result.ok) {
      this.state = result.data
      this.dirty = true
      if (this.closing) this.queueWrite()
      else this.scheduleSave()
    }
    return result
  }

  /** 남은 변경을 바로 저장하고 끝날 때까지 기다린다. (앱 종료 때 사용) */
  async flush(): Promise<void> {
    this.closing = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.dirty) this.queueWrite()
    await this.writing
  }

  private scheduleSave(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.queueWrite()
    }, this.saveDelayMs)
  }

  private queueWrite(): void {
    this.writing = this.writing.then(() => this.writeIfDirty())
  }

  private async writeIfDirty(): Promise<void> {
    if (this.isReadOnly || !this.dirty) return
    const snapshot = this.state
    try {
      await writeWithRetry(this.filePath, JSON.stringify(snapshot, null, 2))
      // 쓰는 사이에 또 바뀌었으면 dirty를 남겨 다음에 다시 쓴다.
      if (this.state === snapshot) this.dirty = false
    } catch (error) {
      console.error('[Grizz] 작업 공간 저장 실패 (다음 변경이나 종료 때 다시 시도):', error)
    }
  }
}
