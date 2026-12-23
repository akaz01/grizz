// 상태 표시줄에 보여 줄 정보의 모양

export interface SystemStats {
  /** 전체 CPU 사용률 (0~100) */
  cpuPercent: number
  usedMemBytes: number
  totalMemBytes: number
}

export type GitStatus =
  | { isRepo: false }
  | {
      isRepo: true
      /** 브랜치 이름. 커밋이 하나도 없거나 브랜치가 없으면 null */
      branch: string | null
      /** 저장(커밋) 안 한 변경 파일 수 */
      changedFiles: number
      /** 원격보다 앞선/뒤처진 커밋 수 */
      ahead: number
      behind: number
    }
