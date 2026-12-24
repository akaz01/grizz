import { describe, expect, it } from 'vitest'
import { fileIconOf, splitName } from '../../src/renderer/src/state/fileIcon'

describe('파일 이름으로 아이콘 고르기', () => {
  it.each([
    ['참가 신청서.hwpx', 'hwp'],
    ['옛 문서.HWP', 'hwp'],
    ['예산.xlsx', 'sheet'],
    ['예산.xls', 'sheet'],
    ['명단.csv', 'sheet'],
    ['회의록.docx', 'word'],
    ['회의록.doc', 'word'],
    ['발표.pptx', 'slides'],
    ['발표.ppt', 'slides'],
    ['안내.pdf', 'pdf'],
    ['README.md', 'markdown'],
    ['index.html', 'html'],
    ['포스터.png', 'image'],
    ['사진.heic', 'image'],
    ['영상.mp4', 'video'],
    ['영상.avi', 'video'],
    ['녹음.mp3', 'audio'],
    ['cart.ts', 'code'],
    ['설정.json', 'code'],
    ['제출본.zip', 'archive'],
    ['메모.txt', 'text'],
    ['LICENSE', 'text'],
    ['.gitignore', 'text'],
    ['setup.exe', 'other'],
    ['글꼴.ttf', 'other']
  ])('%s → %s', (name, icon) => expect(fileIconOf(name)).toBe(icon))
})

describe('이름을 줄일 앞부분과 늘 보일 확장자로 나누기', () => {
  it.each([
    ['2027 참가신청서 양식.hwpx', '2027 참가신청서 양식', '.hwpx'],
    ['app.test.ts', 'app.test', '.ts'],
    ['녹음.mp3', '녹음', '.mp3'],
    // 확장자가 없거나, 점으로 시작하거나, 점 뒤가 확장자로 보이지 않으면 나누지 않는다
    ['LICENSE', 'LICENSE', ''],
    ['.gitignore', '.gitignore', ''],
    ['3.1 회의', '3.1 회의', ''],
    ['끝에 점.', '끝에 점.', ''],
    ['a.averyveryverylongending', 'a.averyveryverylongending', '']
  ])('%s', (name, stem, extension) => {
    expect(splitName(name)).toEqual({ stem, extension })
    expect(stem + extension).toBe(name)
  })
})
