// 폴더에 어떤 이름이 있는지 한 번만 읽어 둔다. 코드 속의 낱말마다 디스크에서 경로를 풀어 보면 Windows에서 1초쯤 멈춘다.
import { readdirSync } from 'node:fs'
import { foldName } from '../hostPath'

export class FolderNames {
  private readonly known = new Map<string, ReadonlySet<string> | null>()

  /** 그 폴더에 분명히 없는 한 낱말짜리 이름인지. 없으면 링크를 거칠 수도 없다. 폴더를 읽을 수 없으면 거짓 */
  lacks(folder: string, text: string): boolean {
    if (/[\\/.~:]/.test(text)) return false
    const names = this.known.has(folder) ? this.known.get(folder) : namesIn(folder)
    this.known.set(folder, names ?? null)
    return !!names && !names.has(foldName(text))
  }
}

function namesIn(folder: string): ReadonlySet<string> | null {
  try {
    return new Set(readdirSync(folder).map(foldName))
  } catch {
    return null
  }
}
