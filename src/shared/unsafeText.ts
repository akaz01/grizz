// 파일 이름에 있으면 위험한 글자: 줄바꿈 같은 제어 글자(입력칸에서 명령 줄이 갈라짐), 글 방향을 바꾸는 글자(이름이 다르게 보임).
// 글자 번호 범위로 적는다. (소스에 보이지 않는 글자나 \u 표기를 넣지 않으려고)
const UNSAFE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x001f], // 제어 글자 (줄바꿈·탭 포함)
  [0x007f, 0x009f], // DEL, C1 제어 글자
  [0x061c, 0x061c], // 아랍 글자 방향 표시
  [0x200e, 0x200f], // 왼→오 / 오→왼 표시
  [0x2028, 0x2029], // 줄·문단 구분
  [0x202a, 0x202e], // 방향 바꾸기
  [0x2066, 0x2069] // 방향 격리
]

/** 탐색기가 아이콘을 그리기만 해도 원격 공유 폴더에 접속할 수 있는 바로가기류 파일 */
const SHORTCUT_EXTENSIONS = ['.lnk', '.url', '.scf', '.library-ms', '.searchconnector-ms', '.desktop', '.ini']

export function isShortcutFile(path: string): boolean {
  const lower = path.toLowerCase()
  return SHORTCUT_EXTENSIONS.some((extension) => lower.endsWith(extension))
}

export function hasUnsafeChar(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (UNSAFE_RANGES.some(([low, high]) => code >= low && code <= high)) return true
  }
  return false
}
