// 같은 줄의 앞에서 일어난 일. sh -c 속의 명령과 반복의 다음 바퀴도 같은 기록을 이어서 쓴다.
import { foldName, hostPath, nameForm } from '../hostPath'

/** 폴더를 견주는 모양. 받은 곳이 많을 때 짝마다 경로를 새로 풀면 느리다 */
export const formOf = (path: string): string => nameForm(path).toLowerCase()
export const isFormUnder = (form: string, base: string): boolean => form === base || form.startsWith(base.endsWith(hostPath.sep) ? base : base + hostPath.sep)

/** 새로 생긴 곳. leaves: 그 속에 밖을 가리키는 링크가 있을 수 있는지 */
export interface Arrival {
  form: string
  leaves: () => boolean
}

export class LineHistory {
  arrivals: readonly Arrival[] = []
  /** git이 새 폴더나 링크를 만들었을 수 있는지 */
  hasNewTree = false
  /** 어떤 파일을 바꿨는지 알 수 없는 명령이 있었는지 */
  private hasChangedFiles = false
  /** 적용한 패치의 글: 뒤에 쓸 패치 파일을 고칠 수도 있다 */
  private applied = ''
  /** 쓴 파일과 그 글 (모르면 null) */
  private readonly written = new Map<string, string | null>()

  get isEmpty(): boolean {
    return this.arrivals.length === 0 && !this.hasNewTree && !this.hasChangedFiles && !this.applied && this.written.size === 0
  }

  addArrivals(paths: readonly string[], leaves: () => boolean): void {
    this.arrivals = [...this.arrivals, ...paths.map((path) => ({ form: formOf(path), leaves }))]
  }

  changeFiles(): void {
    this.hasChangedFiles = true
    for (const key of this.written.keys()) this.written.set(key, null)
  }

  /** text가 null이면 무엇을 썼는지 모른다. 덧붙이면 앞의 글도 남는다 */
  write(path: string, text: string | null, isAppended = false): void {
    const key = foldName(path)
    const before = this.written.has(key) ? (this.written.get(key) ?? null) : this.hasChangedFiles ? null : ''
    this.written.set(key, !isAppended || text === null ? text : before === null ? null : before + text)
  }

  apply(text: string): void {
    this.applied += `${foldName(text)}\n`
  }

  /** 앞에서 그 파일에 쓴 글. 쓰지 않았으면 undefined, 무엇이 들었는지 모르면 null */
  textAt(path: string): string | null | undefined {
    const key = foldName(path)
    if (this.written.has(key)) return this.written.get(key) ?? null
    return this.hasChangedFiles || this.applied.includes(foldName(hostPath.basename(path))) ? null : undefined
  }
}
